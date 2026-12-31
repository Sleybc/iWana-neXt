/**
 * Aviso de Inicio de los lotes cuyos archivos se borran pronto (spec 2026-11-10 §3.4, CA-7).
 */
import { render, screen, waitFor } from '@testing-library/react';
import { AccessPermissionKey, type MigrationBatchSummary } from '@iwana/shared';
import { ApiError, migrationApi } from '@/lib/api-client';
import { MigrationPurgeNotice } from './MigrationPurgeNotice';

const mockAllowed = { current: true };
const mockPermissions = {
  hasPermission: (key: AccessPermissionKey) =>
    mockAllowed.current && key === AccessPermissionKey.MIGRATION_CLIENTS_IMPORT_MANAGE,
};
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => mockPermissions,
}));

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

function mockList(total: number, first?: Partial<MigrationBatchSummary>) {
  const data = first
    ? [{ id: 'b-1', status: 'SIMULADO', purgeAfter: inDays(3), purgedAt: null, ...first }]
    : [];
  return jest.spyOn(migrationApi, 'listBatches').mockResolvedValue({
    data,
    meta: { total, page: 1, limit: 1, totalPages: total },
  } as unknown as Awaited<ReturnType<typeof migrationApi.listBatches>>);
}

beforeEach(() => {
  mockAllowed.current = true;
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('MigrationPurgeNotice', () => {
  it('sin el permiso no hace la petición ni muestra nada', () => {
    mockAllowed.current = false;
    const spy = mockList(1, {});
    const { container } = render(<MigrationPurgeNotice />);
    expect(spy).not.toHaveBeenCalled();
    expect(container).toBeEmptyDOMElement();
  });

  it('pide los lotes a 7 días y, sin ninguno, no muestra nada', async () => {
    const spy = mockList(0);
    const { container } = render(<MigrationPurgeNotice />);
    await waitFor(() =>
      expect(spy).toHaveBeenCalledWith({ page: 1, limit: 1, purgeWithinDays: 7 }),
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('con un lote dice la fecha y qué se pierde, y enlaza al lote', async () => {
    mockList(1, {});
    render(<MigrationPurgeNotice />);
    expect(
      await screen.findByText('Los archivos de un lote de importación se eliminan pronto'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /^Los archivos se eliminan a partir del .* Después no podrás promover el lote ni usar «Actualizar autores»\.$/,
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ver el lote' })).toHaveAttribute(
      'href',
      '/dashboard/settings/imports/b-1',
    );
  });

  it('con varios dice cuántos y la primera fecha, y enlaza a la lista', async () => {
    mockList(3, {});
    render(<MigrationPurgeNotice />);
    expect(
      await screen.findByText('Los archivos de 3 lotes de importación se eliminan pronto'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/^Los primeros archivos se eliminan a partir del /),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ver los lotes' })).toHaveAttribute(
      'href',
      '/dashboard/settings/imports',
    );
  });

  it('con la fecha ya pasada dice que el plazo venció', async () => {
    mockList(2, { purgeAfter: inDays(-1) });
    render(<MigrationPurgeNotice />);
    expect(await screen.findByText(/^El plazo más antiguo venció el /)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/-1 d/);
  });

  it('si la lectura falla no muestra nada', async () => {
    const spy = jest
      .spyOn(migrationApi, 'listBatches')
      .mockRejectedValue(new ApiError(500, 'INTERNAL', 'x'));
    const { container } = render(<MigrationPurgeNotice />);
    await waitFor(() => expect(spy).toHaveBeenCalled());
    await Promise.resolve();
    expect(container).toBeEmptyDOMElement();
  });
});
