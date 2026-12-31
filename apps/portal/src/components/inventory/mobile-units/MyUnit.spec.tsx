import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AccessPermissionKey } from '@iwana/shared';
import { ApiError, inventoryApi } from '@/lib/api-client';
import { myUnit } from './mobile-unit.fixture';
import { MyUnit } from './MyUnit';

jest.mock('@/lib/api-client', () => {
  const actual = jest.requireActual('@/lib/api-client');
  return {
    ...actual,
    inventoryApi: {
      myUnit: { get: jest.fn(), confirm: jest.fn(), reportDifference: jest.fn() },
    },
  };
});

const mockGranted = new Set<AccessPermissionKey>();
const mockPermissions = {
  hasPermission: (permission: AccessPermissionKey) => mockGranted.has(permission),
};
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => mockPermissions,
}));

const api = inventoryApi.myUnit as jest.Mocked<typeof inventoryApi.myUnit>;

describe('MyUnit', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGranted.clear();
  });

  it('pone lo pendiente primero y no ofrece acciones de gestión', async () => {
    api.get.mockResolvedValue(myUnit);
    render(<MyUnit />);

    expect(await screen.findByRole('radio', { name: 'Pendientes (1)' })).toBeChecked();
    expect(screen.getByRole('article', { name: 'Relevo de Unidad 01' })).toBeInTheDocument();
    for (const name of ['Entregar material', 'Cambiar integrantes', 'Pedir apoyo', 'Editar']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('muestra contenido, lo sin entrega confirmada y el equipo', async () => {
    const user = userEvent.setup();
    api.get.mockResolvedValue(myUnit);
    render(<MyUnit />);

    await user.click(await screen.findByRole('radio', { name: 'Lo que hay' }));
    expect(screen.getByRole('region', { name: 'Sin entrega confirmada' })).toHaveTextContent(
      'Conector de ejemplo',
    );
    await user.click(screen.getByRole('radio', { name: 'Equipo' }));
    expect(screen.getByText('Persona Auxiliar')).toBeInTheDocument();
  });

  it('confirma con la versión de la lista que se vio', async () => {
    const user = userEvent.setup();
    api.get.mockResolvedValue(myUnit);
    api.confirm.mockResolvedValue(myUnit.confirmations[0]!);
    render(<MyUnit />);

    await user.click(await screen.findByRole('button', { name: 'Confirmar la revisión' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Sí, confirmar' }));

    expect(api.confirm).toHaveBeenCalledWith('confirmation-9', 'list-1');
    const notice = await screen.findByText('Confirmación registrada.');
    expect(notice.closest('[role="status"]')).toBeInTheDocument();
    await waitFor(() => expect(notice.closest('[tabindex]')).toHaveFocus());
  });

  it('con 409 muestra la lista nueva y pide revisarla', async () => {
    const user = userEvent.setup();
    api.get.mockResolvedValue(myUnit);
    api.confirm.mockRejectedValue(
      new ApiError(409, 'CONFLICT', 'La lista cambió desde que la viste. Revísala de nuevo.'),
    );
    render(<MyUnit />);

    await user.click(await screen.findByRole('button', { name: 'Confirmar la revisión' }));
    await user.click(await screen.findByRole('button', { name: 'Sí, confirmar' }));

    expect(
      await screen.findByText('La lista cambió desde que la viste. Revísala de nuevo.'),
    ).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it('reporta una diferencia con nota y aviso de datos', async () => {
    const user = userEvent.setup();
    api.get.mockResolvedValue(myUnit);
    api.reportDifference.mockResolvedValue(myUnit.confirmations[0]!);
    render(<MyUnit />);

    await user.click(await screen.findByRole('button', { name: 'Reportar una diferencia' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/datos de salud ni de clientes/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('combobox', { name: /¿Qué no coincide\?/ }));
    await user.click(screen.getByRole('option', { name: 'ONT de ejemplo (serial EJ-ONT-0141)' }));
    await user.click(within(dialog).getByRole('combobox', { name: /¿Qué pasó\?/ }));
    await user.click(screen.getByRole('option', { name: 'Llegó dañado' }));
    await user.click(within(dialog).getByRole('button', { name: 'Enviar reporte' }));

    expect(api.reportDifference).toHaveBeenCalledWith('confirmation-9', {
      note: 'ONT de ejemplo (serial EJ-ONT-0141): Llegó dañado',
      version: 'list-1',
    });
  });

  it('muestra el 403 de la API', async () => {
    api.get.mockResolvedValue(myUnit);
    api.confirm.mockRejectedValue(new ApiError(403, 'FORBIDDEN', 'No puedes confirmar esto.'));
    const user = userEvent.setup();
    render(<MyUnit />);

    await user.click(await screen.findByRole('button', { name: 'Confirmar la revisión' }));
    await user.click(await screen.findByRole('button', { name: 'Sí, confirmar' }));

    expect(await screen.findByText('No puedes confirmar esto.')).toBeInTheDocument();
  });

  it('sin unidad ni pendientes explica el vacío', async () => {
    api.get.mockResolvedValue({ places: [], confirmations: [] });
    render(<MyUnit />);

    expect(await screen.findByText('Aún no estás en una unidad')).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
  });

  const grantManagement = () => {
    mockGranted.add(AccessPermissionKey.INVENTORY_MOBILE_UNITS_MANAGE);
    mockGranted.add(AccessPermissionKey.INVENTORY_STOCK_READ);
  };

  it('a quien gestiona unidades y no integra ninguna le enlaza la gestión', async () => {
    grantManagement();
    api.get.mockResolvedValue({ places: [], confirmations: [] });
    render(<MyUnit />);

    expect(await screen.findByRole('link', { name: 'Ir a Unidades móviles' })).toHaveAttribute(
      'href',
      '/dashboard/inventory?tab=mobile-units',
    );
    expect(screen.getByText('Aún no estás en una unidad')).toBeInTheDocument();
    expect(screen.getByText(/Esta pantalla es para quienes integran/)).toBeInTheDocument();
  });

  it.each([
    ['sin gestión', AccessPermissionKey.INVENTORY_STOCK_READ],
    ['sin lectura de inventario', AccessPermissionKey.INVENTORY_MOBILE_UNITS_MANAGE],
  ])('%s conserva el mensaje actual sin enlace', async (_case, permission) => {
    mockGranted.add(permission);
    api.get.mockResolvedValue({ places: [], confirmations: [] });
    render(<MyUnit />);

    expect(await screen.findByText(/Cuando Compras y almacén te agregue/)).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('a quien gestiona e integra una unidad no le añade el enlace', async () => {
    grantManagement();
    api.get.mockResolvedValue(myUnit);
    render(<MyUnit />);

    expect(await screen.findByRole('radio', { name: 'Pendientes (1)' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Ir a Unidades móviles' })).not.toBeInTheDocument();
  });
});
