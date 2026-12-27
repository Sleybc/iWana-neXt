import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AccessPermissionKey as K, type RetentionPolicy } from '@iwana/shared';
import { privacyApi } from '@/lib/api-client';
import { RetentionSettingsClient } from './RetentionSettingsClient';

jest.mock('@/lib/api-client', () => ({ privacyApi: { listRetentionPolicies: jest.fn() } }));

let mockGranted: K[] = [];
const mockPermissions = { status: 'ready', hasPermission: (key: K) => mockGranted.includes(key) };
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => mockPermissions,
}));

const list = jest.mocked(privacyApi.listRetentionPolicies);

const policy = (category: string, years: number): RetentionPolicy => ({
  category,
  years,
  startEvent: 'EVENTO_INTERNO',
  legalBasis: 'Ley 0 de prueba',
  isLegalMinimum: true,
});

const table = () => screen.findByRole('table', { name: 'Plazos de conservación' });

beforeEach(() => {
  jest.resetAllMocks();
  mockGranted = [K.PRIVACY_READ, K.PRIVACY_MANAGE];
});

describe('Conservación de datos (spec §14.4)', () => {
  it('CA-22 y CA-23: nombres en el orden de la spec, sin códigos ni citas, y «Sin definir»', async () => {
    list.mockResolvedValue([
      policy('AUTORIZACIONES_EVIDENCIA', 5),
      policy('LOGS_IP_CONEXION', 0),
      policy('IDENTIFICACION_DIRECCION_CONTRATO_SUSCRIPTOR', 1),
    ]);
    render(<RetentionSettingsClient />);

    const rows = within(await table())
      .getAllByRole('row')
      .slice(1);
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringMatching(/^Identificación, dirección y contrato del suscriptor.*1 año$/),
      expect.stringMatching(
        /^Autorizaciones de datos y su prueba.*Hoy ningún proceso automático usa este plazo\.5 años$/,
      ),
      expect.stringMatching(/^Registros de conexión a internet.*Sin definir$/),
    ]);
    expect(
      screen.getByText(
        'Esta lista no cubre el expediente de vinculación ni el historial de actividad.',
      ),
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/[A-Z]+_[A-Z]+|Ley 0|EVENTO/);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('una categoría desconocida no muestra su código ni rompe la lista', async () => {
    list.mockResolvedValue([
      policy('CATEGORIA_NUEVA', 4),
      policy('constructor', 2),
      policy('PQR_SOPORTES', 3),
    ]);
    render(<RetentionSettingsClient />);

    const rows = within(await table())
      .getAllByRole('row')
      .slice(1);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('Peticiones, quejas y reclamos (PQR)');
    expect(rows[1]).toHaveTextContent('Otro tipo de dato');
    expect(rows[2]).toHaveTextContent('Otro tipo de dato');
    expect(document.body.textContent).not.toMatch(/CATEGORIA_NUEVA|constructor/);
  });

  it('muestra el vacío', async () => {
    list.mockResolvedValue([]);
    render(<RetentionSettingsClient />);

    expect(await screen.findByText('No hay plazos de conservación')).toBeInTheDocument();
  });

  it('ofrece reintentar cuando no carga', async () => {
    list.mockRejectedValueOnce(new Error('red')).mockResolvedValue([]);
    render(<RetentionSettingsClient />);

    expect(await screen.findByText('No pudimos cargar los plazos')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText('No hay plazos de conservación')).toBeInTheDocument();
  });

  it('CA-14: sin permiso no pide nada', () => {
    mockGranted = [];
    render(<RetentionSettingsClient />);

    expect(screen.queryByText('Conservación de datos')).not.toBeInTheDocument();
    expect(list).not.toHaveBeenCalled();
  });
});
