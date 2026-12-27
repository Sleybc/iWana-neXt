import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  AccessPermissionKey as K,
  TicketPriority,
  TicketType,
  type SlaPolicy,
} from '@iwana/shared';
import { ApiError, assuranceApi } from '@/lib/api-client';
import { ServiceTimesSettingsClient } from './ServiceTimesSettingsClient';

jest.mock('@/lib/api-client', () => {
  class ApiError extends Error {
    constructor(
      public status: number,
      public code: string,
      message: string,
      public details?: unknown,
    ) {
      super(message);
    }
  }
  return {
    ApiError,
    assuranceApi: { slaPolicies: { list: jest.fn(), create: jest.fn(), update: jest.fn() } },
  };
});

let mockGranted: K[] = [];
const mockPermissions = { status: 'ready', hasPermission: (key: K) => mockGranted.includes(key) };
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => mockPermissions,
}));

const api = jest.mocked(assuranceApi.slaPolicies);

function policy(id: string, overrides: Partial<SlaPolicy> = {}): SlaPolicy {
  return {
    id,
    tenantId: 't-1',
    name: 'Regla',
    appliesToType: null,
    appliesToPriority: TicketPriority.HIGH,
    firstResponseMinutes: 90,
    resolutionMinutes: 1440,
    isActive: true,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

async function renderWith(policies: SlaPolicy[]) {
  api.list.mockResolvedValue(policies);
  render(<ServiceTimesSettingsClient />);
  await screen.findByText('Peticiones, quejas y reclamos (PQR)');
}

const problemAlert = (title: string) => within(dialog()).getByText(title).closest('[role=alert]');
const table = () => screen.getByRole('table', { name: 'Reglas activas' });
const dialog = () => screen.getByRole('dialog');
const amount = (label: string) => within(dialog()).getByRole('spinbutton', { name: label });
const openRule = (scope = 'Prioridad alta') =>
  userEvent.click(within(table()).getByRole('button', { name: `Cambiar la regla: ${scope}` }));

beforeEach(() => {
  jest.resetAllMocks();
  mockPermissions.status = 'ready';
  mockGranted = [K.ASSURANCE_SLA_POLICIES_READ, K.ASSURANCE_SLA_POLICIES_MANAGE];
});

describe('Tiempos de atención (spec §14.2)', () => {
  it('lista las reglas en el orden del servidor, con plazos exactos y la PQR fija', async () => {
    await renderWith([
      policy('a', { appliesToType: TicketType.QUESTION, appliesToPriority: null }),
      policy('b'),
    ]);

    const rows = within(table()).getAllByRole('rowheader');
    expect(rows.map((row) => row.textContent)).toEqual([
      'Consulta, cualquier prioridad',
      'Prioridad alta',
    ]);
    expect(within(table()).getAllByRole('cell', { name: '90 minutos' })).toHaveLength(2);
    expect(screen.getByText('Fijado por norma')).toBeInTheDocument();
    expect(screen.getByText('15 días hábiles')).toBeInTheDocument();
    expect(screen.getByText('Hay casos sin plazo')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/QUESTION|HIGH/);
  });

  it('sin reglas ofrece crear la primera y no repite el botón en la cabecera', async () => {
    await renderWith([]);

    expect(screen.getByText('Aún no hay tiempos de atención')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Crear la primera regla' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Agregar regla' })).not.toBeInTheDocument();
    expect(screen.queryByText('Hay casos sin plazo')).not.toBeInTheDocument();
  });

  it('CA-14: solo lectura avisa y no deja ningún botón de cambio', async () => {
    mockGranted = [K.ASSURANCE_SLA_POLICIES_READ];
    await renderWith([policy('a')]);

    expect(screen.getByText('Solo puedes consultar esta configuración')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('CA-14: sin permiso de lectura no pide nada', () => {
    mockGranted = [];
    render(<ServiceTimesSettingsClient />);

    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(screen.queryByText('Tiempos de atención')).not.toBeInTheDocument();
    expect(api.list).not.toHaveBeenCalled();
  });

  it('mientras llegan los permisos muestra carga sin pedir nada', () => {
    mockGranted = [];
    mockPermissions.status = 'loading';
    render(<ServiceTimesSettingsClient />);

    expect(screen.getByText('Cargando')).toBeInTheDocument();
    expect(api.list).not.toHaveBeenCalled();
  });

  it('ofrece reintentar cuando no carga', async () => {
    api.list.mockRejectedValueOnce(new Error('red')).mockResolvedValue([]);
    render(<ServiceTimesSettingsClient />);

    expect(await screen.findByText('No pudimos cargar las reglas')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText('Aún no hay tiempos de atención')).toBeInTheDocument();
  });

  it('crea una regla en horas, sin enviar nombre, anuncia y devuelve el foco', async () => {
    await renderWith([policy('a')]);
    api.create.mockResolvedValue(policy('new', { appliesToPriority: null }));
    api.list.mockResolvedValue([policy('a'), policy('new', { appliesToPriority: null })]);

    const add = screen.getByRole('button', { name: 'Agregar regla' });
    await userEvent.click(add);
    await userEvent.type(amount('Primera respuesta'), '4');
    await userEvent.type(amount('Solución'), '72');
    expect(within(dialog()).getByText('Antes → Después')).toBeInTheDocument();
    expect(dialog()).toHaveTextContent('Sin regla');
    expect(dialog()).toHaveTextContent('Se aplica a los casos que se registren desde ahora.');
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Crear regla' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.create).toHaveBeenCalledWith({
      appliesToType: null,
      appliesToPriority: null,
      firstResponseMinutes: 240,
      resolutionMinutes: 4320,
    });
    expect(screen.getByText('Regla creada')).toBeInTheDocument();
    await waitFor(() => expect(add).toHaveFocus());
  });

  it('el tipo PQR no se ofrece', async () => {
    await renderWith([policy('a')]);
    await userEvent.click(screen.getByRole('button', { name: 'Agregar regla' }));
    await userEvent.click(within(dialog()).getByRole('combobox', { name: 'Tipo de caso' }));

    const options = screen.getAllByRole('option').map((option) => option.textContent);
    expect(options).toContain('Consulta');
    expect(options.join()).not.toContain('PQR');
  });

  it('CA-17: no guarda en cero, con la solución menor ni con una regla repetida', async () => {
    await renderWith([policy('a', { appliesToPriority: null })]);
    await userEvent.click(screen.getByRole('button', { name: 'Agregar regla' }));
    const create = () => within(dialog()).getByRole('button', { name: 'Crear regla' });

    await userEvent.click(create());
    expect(within(dialog()).getByRole('alert')).toHaveTextContent(
      'Escribe un número mayor que cero.',
    );

    await userEvent.type(amount('Primera respuesta'), '4');
    await userEvent.type(amount('Solución'), '2');
    expect(dialog()).toHaveTextContent('La solución no puede ser menor que la primera respuesta.');

    await userEvent.clear(amount('Solución'));
    await userEvent.type(amount('Solución'), '9000');
    expect(dialog()).toHaveTextContent('El plazo no puede pasar de un año (8.760 horas).');

    await userEvent.clear(amount('Solución'));
    await userEvent.type(amount('Solución'), '8');
    expect(dialog()).toHaveTextContent(
      'Ya hay una regla activa para esos casos. Cambia esa regla.',
    );
    expect(create()).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(create());
    expect(api.create).not.toHaveBeenCalled();
  });

  it('cambiar: 90 minutos sigue siendo 90 y solo se envía lo que cambió', async () => {
    await renderWith([policy('a')]);
    api.update.mockResolvedValue(policy('a', { resolutionMinutes: 360 }));
    await openRule();

    expect(amount('Primera respuesta')).toHaveValue(90);
    expect(
      within(dialog()).getByRole('combobox', { name: 'Unidad de primera respuesta' }),
    ).toHaveTextContent('minutos');
    expect(within(dialog()).getByRole('textbox', { name: 'Prioridad' })).toHaveAttribute(
      'readonly',
    );
    const save = within(dialog()).getByRole('button', { name: 'Guardar cambios' });
    expect(save).toHaveAttribute('aria-disabled', 'true');
    expect(save).toHaveAccessibleDescription('No hay cambios por guardar');

    await userEvent.clear(amount('Solución'));
    await userEvent.type(amount('Solución'), '6');
    await userEvent.click(save);

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.update).toHaveBeenCalledWith('a', {
      expectedUpdatedAt: '2026-12-01T00:00:00.000Z',
      resolutionMinutes: 360,
    });
    expect(screen.getByText('Cambios guardados')).toBeInTheDocument();
  });

  it('409: conserva lo escrito, muestra la regla vigente y guarda contra ella', async () => {
    await renderWith([policy('a')]);
    const current = policy('a', {
      firstResponseMinutes: 30,
      updatedAt: '2026-12-02T00:00:00.000Z',
    });
    api.update.mockRejectedValueOnce(new ApiError(409, 'SLA_POLICY_CHANGED', 'cambió'));
    api.update.mockResolvedValue(current);
    api.list.mockResolvedValue([current]);
    await openRule();
    await userEvent.clear(amount('Solución'));
    await userEvent.type(amount('Solución'), '6');
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Guardar cambios' }));

    expect(await within(dialog()).findByText('Otra persona cambió esta regla')).toBeInTheDocument();
    expect(dialog()).toHaveTextContent(
      'No guardamos nada. Revisa la regla vigente. Primera respuesta: 30 minutos. Solución: 24 horas.',
    );
    expect(amount('Solución')).toHaveValue(6);
    expect(amount('Primera respuesta')).toHaveValue(30);
    await waitFor(() => expect(problemAlert('Otra persona cambió esta regla')).toHaveFocus());

    await userEvent.click(within(dialog()).getByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.update).toHaveBeenLastCalledWith('a', {
      expectedUpdatedAt: '2026-12-02T00:00:00.000Z',
      resolutionMinutes: 360,
    });
  });

  it('404: avisa que la regla ya no está activa y no deja guardar', async () => {
    await renderWith([policy('a')]);
    api.update.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'no está'));
    api.list.mockResolvedValue([]);
    await openRule();
    await userEvent.clear(amount('Solución'));
    await userEvent.type(amount('Solución'), '6');
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Guardar cambios' }));

    expect(await within(dialog()).findByText('Esta regla ya no está activa')).toBeInTheDocument();
    expect(within(dialog()).getByRole('button', { name: 'Guardar cambios' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  it('muestra los errores del servidor sin códigos', async () => {
    await renderWith([policy('a')]);
    api.update.mockRejectedValueOnce(
      new ApiError(400, 'VALIDATION_ERROR', 'x', {
        fieldErrors: { resolutionMinutes: ['Escribe un número entero de minutos.'] },
      }),
    );
    api.update.mockRejectedValueOnce(new ApiError(500, 'UNKNOWN', 'Internal server error'));
    await openRule();
    await userEvent.clear(amount('Solución'));
    await userEvent.type(amount('Solución'), '6');
    const save = within(dialog()).getByRole('button', { name: 'Guardar cambios' });

    await userEvent.click(save);
    expect(
      await within(dialog()).findByText('Escribe un número entero de minutos.'),
    ).toBeInTheDocument();
    await userEvent.click(save);
    expect(await within(dialog()).findByText('No se pudo guardar la regla')).toBeInTheDocument();
    expect(dialog()).not.toHaveTextContent('Internal server error');
  });

  it('un fallo al desactivar lleva el foco al aviso del diálogo', async () => {
    await renderWith([policy('a')]);
    api.update.mockRejectedValue(new TypeError('red'));
    await openRule();
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Desactivar regla' }));
    const confirm = screen.getByRole('alertdialog');
    await userEvent.click(within(confirm).getByRole('button', { name: 'Desactivar regla' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    await waitFor(() => expect(problemAlert('No se pudo guardar la regla')).toHaveFocus());
  });

  it('desactivar pide confirmación y deja el foco en «Reglas activas»', async () => {
    await renderWith([policy('a'), policy('b', { appliesToPriority: TicketPriority.LOW })]);
    api.update.mockResolvedValue(policy('a', { isActive: false }));
    api.list.mockResolvedValue([policy('b', { appliesToPriority: TicketPriority.LOW })]);
    await openRule();
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Desactivar regla' }));

    const confirm = screen.getByRole('alertdialog', { name: '¿Desactivar esta regla?' });
    expect(confirm).toHaveTextContent(
      'Los casos nuevos usarán la siguiente regla que les sirva; si no hay, quedarán sin plazo.',
    );
    await userEvent.click(within(confirm).getByRole('button', { name: 'Desactivar regla' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.update).toHaveBeenCalledWith('a', {
      expectedUpdatedAt: '2026-12-01T00:00:00.000Z',
      isActive: false,
    });
    expect(screen.getByText('Regla desactivada')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Reglas activas' })).toHaveFocus(),
    );
  });

  it('salir del diálogo con cambios pide confirmación', async () => {
    await renderWith([policy('a')]);
    await openRule();
    await userEvent.clear(amount('Solución'));
    await userEvent.type(amount('Solución'), '6');
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Cancelar' }));

    expect(screen.getByText('¿Salir sin guardar?')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Salir sin guardar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.update).not.toHaveBeenCalled();
  });
});
