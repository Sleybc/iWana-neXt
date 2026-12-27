import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AccessPermissionKey as K } from '@iwana/shared';
import { ApiError, auditApi } from '@/lib/api-client';
import { triggerBlobDownload } from '@/lib/blob-download';
import { DashboardActivityHistory } from './DashboardActivityHistory';

jest.mock('@/lib/api-client', () => {
  class ApiError extends Error {
    constructor(
      public status: number,
      public code: string,
      message: string,
    ) {
      super(message);
    }
  }
  return { ApiError, auditApi: { listPage: jest.fn(), exportCsv: jest.fn() } };
});
jest.mock('@/lib/blob-download', () => ({ triggerBlobDownload: jest.fn() }));
const mockAuth = { user: { id: 'u-1' }, isLoading: false };
jest.mock('@/components/auth/AuthProvider', () => ({ useAuth: () => mockAuth }));

let mockGranted: K[] = [];
const mockPermissions = {
  status: 'ready',
  effectivePermissions: new Set<K>(),
  hasPermission: (key: K) => mockGranted.includes(key),
};
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => mockPermissions,
}));

const exportCsv = jest.mocked(auditApi.exportCsv);
const file = (truncated: boolean) => ({
  blob: new Blob(['csv']),
  filename: 'historial-2027-01-01.csv',
  truncated,
});

async function openDialog() {
  render(<DashboardActivityHistory />);
  await userEvent.click(screen.getByRole('button', { name: 'Exportar' }));
  return screen.getByRole('dialog', { name: 'Exportar el historial' });
}
const confirm = (dialog: HTMLElement) => within(dialog).getByRole('button', { name: 'Exportar' });

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(auditApi.listPage).mockResolvedValue({ data: [], nextCursor: null } as never);
  mockGranted = [K.AUDIT_LOGS_READ, K.AUDIT_LOGS_EXPORT];
  // En Colombia todavía es 31 de diciembre.
  jest.useFakeTimers({ advanceTimers: true, now: new Date('2027-01-01T03:00:00.000Z') });
});

afterEach(() => {
  jest.useRealTimers();
});

describe('exportar el historial (spec §14.5)', () => {
  it('CA-24: sin permiso no hay botón ni petición', () => {
    mockGranted = [K.AUDIT_LOGS_READ];
    render(<DashboardActivityHistory />);

    expect(screen.queryByRole('button', { name: 'Exportar' })).not.toBeInTheDocument();
    expect(exportCsv).not.toHaveBeenCalled();
  });

  it('descarga el mes en curso de Colombia y lo anuncia', async () => {
    exportCsv.mockResolvedValue(file(false));
    const dialog = await openDialog();

    expect(dialog).toHaveTextContent(
      'Incluye el nombre de quien hizo cada acción y el identificador de cada registro.',
    );
    await userEvent.click(confirm(dialog));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(exportCsv).toHaveBeenCalledWith({ fromDate: '2026-12-01', toDate: '2026-12-31' });
    expect(triggerBlobDownload).toHaveBeenCalledWith(expect.any(Blob), 'historial-2027-01-01.csv');
    expect(screen.getByText('Descargamos el archivo')).toBeInTheDocument();
  });

  it('CA-25: avisa que el archivo quedó incompleto', async () => {
    exportCsv.mockResolvedValue(file(true));
    await userEvent.click(confirm(await openDialog()));

    expect(await screen.findByText('El archivo quedó incompleto')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Trae solo los 5.000 registros más recientes del periodo. Elige un periodo más corto.',
      ),
    ).toBeInTheDocument();
  });

  it('un doble envío descarga una sola vez', async () => {
    exportCsv.mockReturnValue(new Promise(() => undefined));
    const dialog = await openDialog();
    const form = dialog.querySelector('form')!;

    fireEvent.submit(form);
    fireEvent.submit(form);

    expect(exportCsv).toHaveBeenCalledTimes(1);
  });

  it('CA-24: con las fechas invertidas no descarga', async () => {
    const dialog = await openDialog();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Hasta' }));
    const calendar = screen.getByRole('dialog', { name: 'Calendario de hasta' });
    await userEvent.click(within(calendar).getByRole('button', { name: /anterior/i }));
    await userEvent.click(within(calendar).getByRole('button', { name: /10 de noviembre/i }));

    expect(dialog).toHaveTextContent('La fecha inicial no puede ser posterior a la final.');
    expect(confirm(dialog)).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(confirm(dialog));
    expect(exportCsv).not.toHaveBeenCalled();
  });

  it.each([
    [429, 'Demasiados intentos. Espera 1 minuto.'],
    [400, 'No pudimos exportar. Intenta de nuevo.'],
  ])('ante un %i conserva el diálogo y lo dice', async (status, message) => {
    exportCsv.mockRejectedValue(new ApiError(status, 'X', 'técnico'));
    const dialog = await openDialog();
    await userEvent.click(confirm(dialog));

    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent(message);
    await waitFor(() => expect(alert).toHaveFocus());
    expect(triggerBlobDownload).not.toHaveBeenCalled();
  });
});
