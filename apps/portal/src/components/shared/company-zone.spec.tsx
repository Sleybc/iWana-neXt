// Zona de la empresa compartida (ola 1 de adopción de flujos): una sola lectura por pantalla,
// error con «Reintentar» donde se guarda y nunca la hora del navegador.
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AccessPermissionKey } from '@iwana/shared';
import { ApiError, wfmApi } from '@/lib/api-client';
import {
  COMPANY_ZONE_ERROR_MESSAGE,
  COMPANY_ZONE_INVALID_MESSAGE,
  CompanyZoneGate,
  CompanyZoneScope,
  useCompanyTimeZone,
  useOptionalCompanyTimeZone,
  useOptionalCompanyZone,
} from './company-zone';

jest.mock('@/lib/api-client', () => {
  class ApiError extends Error {
    constructor(
      readonly status: number,
      readonly code: string,
      message: string,
    ) {
      super(message);
    }
  }
  return { ApiError, wfmApi: { agendaSettings: jest.fn() } };
});

let granted: AccessPermissionKey[] = [];
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: (() => {
    const permissions = { hasPermission: (key: AccessPermissionKey) => granted.includes(key) };
    return () => permissions;
  })(),
}));

const agendaSettings = wfmApi.agendaSettings as jest.Mock;

function Required() {
  return <p>zona: {useCompanyTimeZone()}</p>;
}

function Optional({ label }: { label: string }) {
  return (
    <p>
      {label}: {useOptionalCompanyTimeZone() ?? 'sin zona'}
    </p>
  );
}

describe('CompanyZoneGate', () => {
  beforeEach(() => {
    agendaSettings.mockReset();
    granted = [];
  });

  it('mientras carga no monta lo que guarda', () => {
    agendaSettings.mockReturnValue(new Promise(() => undefined));
    render(
      <CompanyZoneGate>
        <Required />
      </CompanyZoneGate>,
    );
    expect(screen.queryByText(/zona:/)).not.toBeInTheDocument();
  });

  it('con la zona lista monta el contenido', async () => {
    agendaSettings.mockResolvedValue({ timezone: 'America/Bogota' });
    render(
      <CompanyZoneGate>
        <Required />
      </CompanyZoneGate>,
    );
    expect(await screen.findByText('zona: America/Bogota')).toBeInTheDocument();
  });

  it('si falla muestra el error sin hablar de agendar visitas, con «Reintentar» y sin contenido', async () => {
    agendaSettings.mockRejectedValue(new Error('red'));
    render(
      <CompanyZoneGate title="Nueva tarea">
        <Required />
      </CompanyZoneGate>,
    );
    expect(await screen.findByText(COMPANY_ZONE_ERROR_MESSAGE)).toBeInTheDocument();
    expect(COMPANY_ZONE_ERROR_MESSAGE).not.toMatch(/agendar|visita/i);
    expect(screen.getByRole('heading', { name: 'Nueva tarea' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
    expect(screen.queryByText(/zona:/)).not.toBeInTheDocument();
  });

  it('una zona inválida es un error y no cae a la del navegador', async () => {
    agendaSettings.mockResolvedValue({ timezone: 'No/Existe' });
    render(
      <CompanyZoneGate>
        <Required />
      </CompanyZoneGate>,
    );
    expect(await screen.findByText(COMPANY_ZONE_INVALID_MESSAGE)).toBeInTheDocument();
    agendaSettings.mockRejectedValue(
      new ApiError(500, 'TENANT_TIMEZONE_INVALID', 'La zona horaria de la empresa no es válida.'),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText(COMPANY_ZONE_INVALID_MESSAGE)).toBeInTheDocument();
  });

  it('«Reintentar» vuelve a pedir la zona y monta el contenido', async () => {
    agendaSettings
      .mockRejectedValueOnce(new Error('red'))
      .mockResolvedValueOnce({ timezone: 'America/Mexico_City' });
    render(
      <CompanyZoneGate>
        <Required />
      </CompanyZoneGate>,
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Reintentar' }));
    await waitFor(() => expect(screen.getByText('zona: America/Mexico_City')).toBeInTheDocument());
    expect(agendaSettings).toHaveBeenCalledTimes(2);
  });
});

describe('CompanyZoneScope y useOptionalCompanyTimeZone', () => {
  beforeEach(() => {
    agendaSettings.mockReset();
    granted = [];
  });

  it('pide la zona una sola vez para todos los consumidores de la pantalla (CA-5: sin permisos de Agenda)', async () => {
    agendaSettings.mockResolvedValue({ timezone: 'America/Bogota' });
    render(
      <CompanyZoneScope>
        <Optional label="uno" />
        <Optional label="dos" />
      </CompanyZoneScope>,
    );
    expect(await screen.findByText('uno: America/Bogota')).toBeInTheDocument();
    expect(screen.getByText('dos: America/Bogota')).toBeInTheDocument();
    expect(agendaSettings).toHaveBeenCalledTimes(1);
  });

  it('si la zona falla los consumidores de solo lectura no pintan hora', async () => {
    agendaSettings.mockRejectedValue(new Error('red'));
    render(
      <CompanyZoneScope>
        <Optional label="uno" />
      </CompanyZoneScope>,
    );
    await waitFor(() => expect(agendaSettings).toHaveBeenCalledTimes(1));
    expect(screen.getByText('uno: sin zona')).toBeInTheDocument();
  });

  it.each([
    AccessPermissionKey.OPERATIONS_TASKS_READ_OWN,
    AccessPermissionKey.COMMERCIAL_OFFERS_READ,
    AccessPermissionKey.INVENTORY_STOCK_READ,
    AccessPermissionKey.CRM_EXPEDIENTES_LIST,
    AccessPermissionKey.CRM_EXPEDIENTES_READ,
  ])('sin proveedor la pide con %s, un permiso que no es de Agenda', async (permission) => {
    granted = [permission];
    agendaSettings.mockResolvedValue({ timezone: 'America/Lima' });
    render(<Optional label="uno" />);
    expect(await screen.findByText('uno: America/Lima')).toBeInTheDocument();
  });

  it('sin proveedor ni ninguno de los permisos no pide nada', () => {
    granted = [AccessPermissionKey.BILLING_INVOICES_READ];
    render(<Optional label="uno" />);
    expect(screen.getByText('uno: sin zona')).toBeInTheDocument();
    expect(agendaSettings).not.toHaveBeenCalled();
  });
});

function Status() {
  const { timeZone, loading } = useOptionalCompanyZone();
  return <p>{loading ? 'cargando' : (timeZone ?? 'sin zona')}</p>;
}

describe('useOptionalCompanyZone: distingue cargando de no disponible', () => {
  beforeEach(() => {
    agendaSettings.mockReset();
    granted = [AccessPermissionKey.CRM_EXPEDIENTES_LIST];
  });

  it('cargando, luego con zona', async () => {
    agendaSettings.mockResolvedValue({ timezone: 'America/Bogota' });
    render(<Status />);
    expect(screen.getByText('cargando')).toBeInTheDocument();
    expect(await screen.findByText('America/Bogota')).toBeInTheDocument();
  });

  it('con error deja de cargar y no hay zona', async () => {
    agendaSettings.mockRejectedValue(new Error('red'));
    render(<Status />);
    expect(await screen.findByText('sin zona')).toBeInTheDocument();
  });

  it('sin permiso no carga nunca y no pide nada', () => {
    granted = [AccessPermissionKey.BILLING_INVOICES_READ];
    render(<Status />);
    expect(screen.getByText('sin zona')).toBeInTheDocument();
    expect(agendaSettings).not.toHaveBeenCalled();
  });
});
