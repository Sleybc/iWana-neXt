import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AccessPermissionKey, UserRole } from '@iwana/shared';
import { AssuranceDashboard } from './AssuranceDashboard';
import { assuranceApi } from '@/lib/api-client';

const mockHasPermission = jest.fn().mockReturnValue(true);
const mockAuth = {
  user: { id: 'user-1', role: UserRole.ADMIN, tenantId: 'tenant-1' },
  isLoading: false,
};
const mockPermissions = { hasPermission: mockHasPermission };

jest.mock('@/components/auth/AuthProvider', () => ({ useAuth: () => mockAuth }));
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => mockPermissions,
}));
jest.mock('@/lib/api-client', () => {
  class MockApiError extends Error {
    status = 500;
  }
  return { ApiError: MockApiError, assuranceApi: { dashboard: { getSummary: jest.fn() } } };
});

const getSummary = assuranceApi.dashboard.getSummary as jest.Mock;

const SUMMARY = {
  openCount: 10,
  assignedCount: 20,
  inProgressCount: 12,
  atRiskCount: 3,
  breachedCount: 4,
  resolvedTodayCount: 7,
  fieldServicePendingCount: 2,
  byPriority: { CRITICAL: 1, URGENT: 2, HIGH: 5, NORMAL: 30, LOW: 4 },
  byType: {},
  byQueue: {},
  byWorkQueue: {
    mine: 5,
    dueSoon: 3,
    waitingCustomer: 0,
    fieldService: 2,
    unassigned: 6,
    breached: 4,
    all: 42,
  },
};

beforeEach(() => {
  jest.clearAllMocks();
  mockHasPermission.mockReturnValue(true);
  getSummary.mockResolvedValue(SUMMARY);
});

describe('AssuranceDashboard · tablero de Mesa de ayuda (contrato §3.36)', () => {
  it('muestra los cuatro indicadores con las cifras del resumen', async () => {
    render(<AssuranceDashboard />);
    const group = await screen.findByRole('group', { name: 'Indicadores de Mesa de ayuda' });
    await waitFor(() => expect(within(group).getByText('42')).toBeInTheDocument());
    expect(within(group).getByText('Abiertos')).toBeInTheDocument();
    expect(within(group).getByText('Vencidos')).toBeInTheDocument();
    expect(within(group).getByText('Por vencer')).toBeInTheDocument();
    expect(within(group).getByText('Resueltos hoy')).toBeInTheDocument();
    expect(within(group).getByText('7')).toBeInTheDocument();
  });

  it('lista las prioridades de la más alta a la más baja, sin enums crudos', async () => {
    render(<AssuranceDashboard />);
    const bar = await screen.findByRole('img', { name: /^Casos abiertos por prioridad:/ });
    const legend = bar.parentElement as HTMLElement;
    const labels = Array.from(legend.querySelectorAll('dt')).map((item) => item.textContent ?? '');
    expect(labels[0]).toContain('Crítica');
    expect(labels[labels.length - 1]).toContain('Baja');
    expect(legend).not.toHaveTextContent(/CRITICAL|URGENT|NORMAL/);
  });

  it('prioridades: 5 segmentos con su serie y 5 filas de leyenda con su valor', async () => {
    render(<AssuranceDashboard />);
    const bar = await screen.findByRole('img', { name: /^Casos abiertos por prioridad:/ });
    const series = Array.from(bar.querySelectorAll('[data-series]')).map((segment) =>
      segment.getAttribute('data-series'),
    );
    // Los pares del mismo color se separan por la forma (gap) y por la leyenda, no por el color.
    expect(series).toEqual(['chart-1', 'chart-1', 'chart-3', 'chart-3', 'chart-4']);
    const rows = Array.from((bar.parentElement as HTMLElement).querySelectorAll('dl > div')).map(
      (row) => [row.querySelector('dt')?.textContent, row.querySelector('dd')?.textContent],
    );
    expect(rows).toEqual([
      ['Crítica', '1'],
      ['Urgente', '2'],
      ['Alta', '5'],
      ['Normal', '30'],
      ['Baja', '4'],
    ]);
  });

  describe('guarda de prioridades en 0 (§3.36)', () => {
    const barOf = async (byPriority: Record<string, number>) => {
      getSummary.mockResolvedValue({ ...SUMMARY, byPriority });
      render(<AssuranceDashboard />);
      return screen.findByRole('img', { name: /^Casos abiertos por prioridad:/ });
    };
    const legendRows = (bar: HTMLElement) =>
      Array.from((bar.parentElement as HTMLElement).querySelectorAll('dl > div')).map((row) => [
        row.querySelector('dt')?.textContent,
        row.querySelector('dd')?.textContent,
      ]);

    it('Alta y Normal en 0: Urgente y Baja no quedan contiguos, un espaciador los separa', async () => {
      const bar = await barOf({ CRITICAL: 1, URGENT: 2, HIGH: 0, NORMAL: 0, LOW: 4 });
      const kinds = Array.from(bar.children).map(
        (child) => child.getAttribute('data-series') ?? 'spacer',
      );
      expect(kinds).toEqual(['chart-1', 'chart-1', 'spacer', 'spacer', 'chart-4']);
      expect(bar.querySelector('[data-spacer]')).toHaveAttribute('aria-hidden', 'true');
      expect(bar).toHaveAccessibleName(
        'Casos abiertos por prioridad: Crítica 1, Urgente 2, Baja 4',
      );
      expect(legendRows(bar)).toEqual([
        ['Crítica', '1'],
        ['Urgente', '2'],
        ['Alta', '0'],
        ['Normal', '0'],
        ['Baja', '4'],
      ]);
    });

    it('un solo tramo con valor: los otros cuatro son espaciadores y la leyenda lista las cinco', async () => {
      const bar = await barOf({ CRITICAL: 0, URGENT: 0, HIGH: 7, NORMAL: 0, LOW: 0 });
      expect(bar.querySelectorAll('[data-spacer]')).toHaveLength(4);
      expect(legendRows(bar)).toEqual([
        ['Crítica', '0'],
        ['Urgente', '0'],
        ['Alta', '7'],
        ['Normal', '0'],
        ['Baja', '0'],
      ]);
    });

    it('todo en 0: muestra el estado vacío y no pinta la franja', async () => {
      getSummary.mockResolvedValue({
        ...SUMMARY,
        byPriority: { CRITICAL: 0, URGENT: 0, HIGH: 0, NORMAL: 0, LOW: 0 },
      });
      render(<AssuranceDashboard />);
      expect(await screen.findByText('No hay casos abiertos')).toBeInTheDocument();
      expect(screen.queryByRole('img', { name: /^Casos abiertos por prioridad:/ })).toBeNull();
    });
  });

  it('sin byWorkQueue en el resumen no falla: «Requiere atención» queda en su estado vacío', async () => {
    const { byWorkQueue: _omitido, ...sinColas } = SUMMARY;
    getSummary.mockResolvedValue(sinColas);
    render(<AssuranceDashboard />);
    expect(await screen.findByText('Todo al día')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /casos sin asignar/ })).toBeNull();
  });

  it('v2.41 §3.41.12: «Ver todos los casos» va en las acciones del encabezado y no dentro de la descripción', async () => {
    render(<AssuranceDashboard />);
    const link = await screen.findByRole('link', { name: 'Ver todos los casos' });
    const header = link.closest('header');
    expect(header).not.toBeNull();
    expect(header?.querySelector('p')?.contains(link)).toBe(false);
    expect(header?.querySelector('p')).toHaveTextContent('Casos del equipo · Situación de hoy');
    expect(link).toHaveAttribute('href', '/dashboard/assurance?queue=all');
  });

  it('«Requiere atención» lleva cada asunto a la bandeja ya filtrada y omite los de cero', async () => {
    render(<AssuranceDashboard />);
    const overdue = await screen.findByRole('link', {
      name: 'Ver casos: 4 casos con el plazo vencido',
    });
    expect(overdue).toHaveAttribute('href', '/dashboard/assurance?queue=breached');
    expect(screen.getByRole('link', { name: 'Asignar: 6 casos sin asignar' })).toHaveAttribute(
      'href',
      '/dashboard/assurance?queue=unassigned',
    );
    expect(screen.queryByRole('link', { name: /espera del cliente/i })).toBeNull();
    expect(screen.getByRole('link', { name: 'Ver todos los casos' })).toHaveAttribute(
      'href',
      '/dashboard/assurance?queue=all',
    );
  });

  it('error: ofrece volver a cargar y recupera el tablero', async () => {
    getSummary.mockRejectedValueOnce(new Error('falla'));
    const user = userEvent.setup();
    render(<AssuranceDashboard />);
    const retry = await screen.findAllByRole('button', { name: /Volver a cargar/ });
    expect(retry.length).toBeGreaterThan(0);
    await user.click(retry[0] as HTMLElement);
    expect(await screen.findByText('Abiertos por prioridad')).toBeInTheDocument();
    await waitFor(() => expect(getSummary).toHaveBeenCalledTimes(2));
  });

  it('sin el permiso del tablero no pide el resumen y explica el acceso', () => {
    mockHasPermission.mockImplementation(
      (key: string) => key !== AccessPermissionKey.ASSURANCE_DASHBOARD_READ,
    );
    render(<AssuranceDashboard />);
    expect(screen.getByText('No tienes acceso a esta vista')).toBeInTheDocument();
    expect(getSummary).not.toHaveBeenCalled();
  });
});
