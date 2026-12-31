import { isBatchInProgress } from './migration-labels';
/**
 * Ajustes → Importaciones: subida y lista de lotes (ADR-110; plan 2026-11-12 bloque F).
 */
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  AccessPermissionKey,
  MIGRATION_IMPORT_LIMITS,
  UserRole,
  type MigrationBatchSummary,
} from '@iwana/shared';
import { ApiError, migrationApi } from '@/lib/api-client';
import { MigrationImportsClient } from './MigrationImportsClient';

const mockPush = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: (() => {
    const router = { push: (...args: unknown[]) => mockPush(...args) };
    return () => router;
  })(),
}));
const mockRole = { current: UserRole.ADMIN as UserRole };
const mockGranted = { current: new Set<AccessPermissionKey>() };
jest.mock('@/components/auth/AuthProvider', () => ({
  useAuth: (() => {
    const byRole = new Map<UserRole, { user: { role: UserRole }; isLoading: boolean }>();
    return () => {
      const role = mockRole.current;
      let ctx = byRole.get(role);
      if (!ctx) byRole.set(role, (ctx = { user: { role }, isLoading: false }));
      return ctx;
    };
  })(),
}));
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: (() => {
    const ctx = {
      hasPermission: (key: AccessPermissionKey) => mockGranted.current.has(key),
    };
    return () => ctx;
  })(),
}));

function batch(n: number, overrides: Partial<MigrationBatchSummary> = {}): MigrationBatchSummary {
  return {
    id: `00000000-0000-4000-8000-00000000000${n}`,
    source: 'UISP_ZIP',
    status: 'SIMULADO',
    processing: 'COMPLETADO',
    promotionProcessing: null,
    filesReceived: 3,
    createdBy: '00000000-0000-4000-8000-0000000000aa',
    createdAt: '2026-11-12T10:00:00.000Z',
    purgeAfter: '2026-12-12T10:00:00.000Z',
    purgedAt: null,
    ...overrides,
  };
}

function listResponse(data: MigrationBatchSummary[]) {
  return {
    data,
    meta: { total: data.length, page: 1, limit: 50, totalPages: 1 },
  } as unknown as Awaited<ReturnType<typeof migrationApi.listBatches>>;
}

beforeEach(() => {
  // «Usuarios de UISP» vive en la misma página; su comportamiento se prueba en su propio spec.
  jest.spyOn(migrationApi, 'getUispConnection').mockResolvedValue(null);
  jest
    .spyOn(migrationApi, 'listUispUsers')
    .mockResolvedValue({ data: [], meta: { total: 0, lastFetchedAt: null } });
  mockRole.current = UserRole.ADMIN;
  mockGranted.current = new Set([AccessPermissionKey.MIGRATION_CLIENTS_IMPORT_MANAGE]);
  mockPush.mockReset();
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('MigrationImportsClient', () => {
  it('sin ninguna clave de importación, o solo con la retirada, no consulta el API y lo explica', () => {
    const listSpy = jest.spyOn(migrationApi, 'listBatches');
    mockGranted.current = new Set();
    const { unmount } = render(<MigrationImportsClient />);
    expect(screen.getByText('No tienes acceso a las importaciones')).toBeInTheDocument();
    unmount();
    mockGranted.current = new Set([AccessPermissionKey.MIGRATION_IMPORT_MANAGE]);
    render(<MigrationImportsClient />);
    expect(screen.getByText('No tienes acceso a las importaciones')).toBeInTheDocument();
    expect(listSpy).not.toHaveBeenCalled();
  });

  it('un usuario que no es ADMIN con la clave de clientes importa y no ve usuarios de UISP', async () => {
    mockRole.current = UserRole.SUPPORT;
    const listSpy = jest.spyOn(migrationApi, 'listBatches').mockResolvedValue(listResponse([]));
    render(<MigrationImportsClient />);
    expect(await screen.findByText('Aún no hay lotes')).toBeInTheDocument();
    expect(screen.getByText('Nuevo lote')).toBeInTheDocument();
    expect(listSpy).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Usuarios de UISP')).not.toBeInTheDocument();
    expect(screen.queryByText('Aún no hay conexión con UISP')).not.toBeInTheDocument();
    expect(migrationApi.getUispConnection).not.toHaveBeenCalled();
    expect(migrationApi.listUispUsers).not.toHaveBeenCalled();
  });

  it('con solo la clave de usuarios no ve lotes ni la credencial y no la consulta', async () => {
    mockGranted.current = new Set([AccessPermissionKey.MIGRATION_USERS_IMPORT_MANAGE]);
    const listSpy = jest.spyOn(migrationApi, 'listBatches');
    render(<MigrationImportsClient />);
    expect(await screen.findByText('Aún no has traído usuarios de UISP')).toBeInTheDocument();
    expect(screen.queryByText('Nuevo lote')).not.toBeInTheDocument();
    expect(screen.queryByText('Conexión con UISP')).not.toBeInTheDocument();
    expect(listSpy).not.toHaveBeenCalled();
    expect(migrationApi.getUispConnection).not.toHaveBeenCalled();
    expect(migrationApi.listUispUsers).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: /Traer usuarios de UISP/ })).toBeEnabled();
  });

  it('con solo la clave de la credencial ve la conexión y no la lista de usuarios', async () => {
    mockGranted.current = new Set([AccessPermissionKey.MIGRATION_UISP_CONNECTION_MANAGE]);
    render(<MigrationImportsClient />);
    expect(await screen.findByText('Aún no hay conexión con UISP')).toBeInTheDocument();
    expect(screen.queryByText('Usuarios de UISP')).not.toBeInTheDocument();
    expect(migrationApi.listUispUsers).not.toHaveBeenCalled();
  });

  it('lista los lotes con su estado en español, sin códigos', async () => {
    jest
      .spyOn(migrationApi, 'listBatches')
      .mockResolvedValue(
        listResponse([
          batch(1, { status: 'CONCILIADO' }),
          batch(2, { status: 'REVERTIDO', filesReceived: 1 }),
          batch(3, { processing: 'FALLIDO' }),
        ]),
      );
    render(<MigrationImportsClient />);
    const list = await screen.findByRole('list', { name: 'Lotes de importación' });
    const items = within(list).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Conciliado');
    expect(items[1]).toHaveTextContent('Revertido');
    expect(items[1]).toHaveTextContent('1 archivo');
    expect(items[2]).toHaveTextContent('Procesamiento fallido');
    expect(list.textContent).not.toMatch(/CONCILIADO|REVERTIDO|FALLIDO/);
    expect(within(items[0]!).getByRole('link', { name: /Ver informe del lote/ })).toHaveAttribute(
      'href',
      '/dashboard/settings/imports/00000000-0000-4000-8000-000000000001',
    );
  });

  it('estado vacío y error con reintento', async () => {
    const spy = jest
      .spyOn(migrationApi, 'listBatches')
      .mockRejectedValueOnce(new ApiError(500, 'X', 'x'))
      .mockResolvedValueOnce(listResponse([]));
    const user = userEvent.setup();
    render(<MigrationImportsClient />);
    await user.click(await screen.findByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText('Aún no hay lotes')).toBeInTheDocument();
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('refresca la lista mientras un lote procesa y lo anuncia', async () => {
    jest.useFakeTimers();
    const spy = jest
      .spyOn(migrationApi, 'listBatches')
      .mockResolvedValueOnce(listResponse([batch(1, { processing: 'PENDIENTE' })]))
      .mockResolvedValue(listResponse([batch(1)]));
    render(<MigrationImportsClient />);
    expect(await screen.findByText('Procesando')).toBeInTheDocument();
    expect(screen.getByText(/la lista se actualiza sola/)).toBeInTheDocument();
    await act(async () => {
      jest.advanceTimersByTime(4_000);
    });
    expect(await screen.findByText('Simulado')).toBeInTheDocument();
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('valida los archivos antes de subir y navega al informe al crear el lote', async () => {
    jest.spyOn(migrationApi, 'listBatches').mockResolvedValue(listResponse([]));
    const createSpy = jest.spyOn(migrationApi, 'createBatch').mockResolvedValue(batch(7));
    const user = userEvent.setup({ applyAccept: false });
    render(<MigrationImportsClient />);
    const input = await screen.findByLabelText('Archivos ZIP de clientes de UISP');
    // Un archivo que no es ZIP lo rechaza la propia zona (§3.41.10) y no llega a la lista.
    await user.upload(input, new File(['x'], 'clientes.csv', { type: 'text/csv' }));
    expect(screen.getByRole('button', { name: 'Subir y simular' })).toHaveClass('h-11');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '«clientes.csv» no es un formato admitido.',
    );
    expect(screen.getByRole('button', { name: 'Subir y simular' })).toBeDisabled();
    expect(createSpy).not.toHaveBeenCalled();

    // El tope por archivo lo valida el envío, con el mensaje de siempre.
    const grande = new File(['x'], 'grande.zip', { type: 'application/zip' });
    Object.defineProperty(grande, 'size', { value: MIGRATION_IMPORT_LIMITS.maxZipBytes + 1 });
    await user.upload(input, grande);
    await user.click(screen.getByRole('button', { name: 'Subir y simular' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('«grande.zip» supera');
    expect(createSpy).not.toHaveBeenCalled();

    const zip = new File(['x'], 'cliente.zip', { type: 'application/zip' });
    await user.upload(input, zip);
    await user.click(screen.getByRole('button', { name: 'Subir y simular' }));
    await waitFor(() => expect(createSpy).toHaveBeenCalledWith([zip]));
    expect(mockPush).toHaveBeenCalledWith(
      '/dashboard/settings/imports/00000000-0000-4000-8000-000000000007',
    );
  });

  it('traduce el rechazo del API al subir', async () => {
    jest.spyOn(migrationApi, 'listBatches').mockResolvedValue(listResponse([]));
    jest
      .spyOn(migrationApi, 'createBatch')
      .mockRejectedValue(new ApiError(400, 'MIGRATION_ZIP_REJECTED', 'x'));
    const user = userEvent.setup();
    render(<MigrationImportsClient />);
    await user.upload(
      await screen.findByLabelText('Archivos ZIP de clientes de UISP'),
      new File(['x'], 'c.zip', { type: 'application/zip' }),
    );
    await user.click(screen.getByRole('button', { name: 'Subir y simular' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Uno de los archivos no se pudo leer como ZIP de UISP.',
    );
  });
  it('no sigue consultando un lote con la promoción fallida y lo marca', async () => {
    expect(isBatchInProgress(batch(1, { status: 'CARGADO', promotionProcessing: 'FALLIDO' }))).toBe(
      false,
    );
    expect(
      isBatchInProgress(batch(1, { status: 'CARGADO', promotionProcessing: 'PENDIENTE' })),
    ).toBe(true);
  });

  it('ofrece eliminar solo los lotes simulados o revertidos', async () => {
    jest
      .spyOn(migrationApi, 'listBatches')
      .mockResolvedValue(
        listResponse([
          batch(1),
          batch(2, { status: 'REVERTIDO' }),
          batch(3, { status: 'CONCILIADO' }),
          batch(4, { processing: 'PENDIENTE' }),
        ]),
      );
    render(<MigrationImportsClient />);
    const items = within(
      await screen.findByRole('list', { name: 'Lotes de importación' }),
    ).getAllByRole('listitem');
    const deletable = items.map(
      (item) => within(item).queryByRole('button', { name: /Eliminar el lote/ }) !== null,
    );
    expect(deletable).toEqual([true, true, false, false]);
  });

  it('elimina el lote tras confirmar y recarga la lista', async () => {
    const list = jest
      .spyOn(migrationApi, 'listBatches')
      .mockResolvedValueOnce(listResponse([batch(1)]))
      .mockResolvedValueOnce(listResponse([]));
    const remove = jest.spyOn(migrationApi, 'removeBatch').mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<MigrationImportsClient />);
    expect(await screen.findByRole('button', { name: /Eliminar el lote/ })).toHaveClass('h-11');
    await user.click(await screen.findByRole('button', { name: /Eliminar el lote/ }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('No se puede deshacer');
    await user.click(within(dialog).getByRole('button', { name: 'Eliminar lote' }));
    await waitFor(() =>
      expect(remove).toHaveBeenCalledWith('00000000-0000-4000-8000-000000000001'),
    );
    expect(await screen.findByText(/Se eliminó el lote del/)).toBeInTheDocument();
    expect(list).toHaveBeenCalledTimes(2);
    // El botón «Eliminar» desapareció con el lote: el foco vuelve al título de «Lotes» (§3.16, req. 4).
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Lotes' })).toHaveFocus());
  });

  it('muestra en el diálogo el motivo si el API rechaza la eliminación', async () => {
    jest.spyOn(migrationApi, 'listBatches').mockResolvedValue(listResponse([batch(1)]));
    jest
      .spyOn(migrationApi, 'removeBatch')
      .mockRejectedValue(new ApiError(409, 'MIGRATION_BATCH_NOT_DELETABLE', 'x'));
    const user = userEvent.setup();
    render(<MigrationImportsClient />);
    await user.click(await screen.findByRole('button', { name: /Eliminar el lote/ }));
    await user.click(await screen.findByRole('button', { name: 'Eliminar lote' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Revierte el lote antes de eliminarlo.',
    );
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
  });
});

describe('MigrationImportsClient · retención de los archivos', () => {
  const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

  it('solo la fila del lote por vencer muestra la fecha de borrado y qué se pierde', async () => {
    jest
      .spyOn(migrationApi, 'listBatches')
      .mockResolvedValue(
        listResponse([
          batch(1, { status: 'PROMOVIDO', purgeAfter: inDays(5) }),
          batch(2, { purgeAfter: inDays(20) }),
          batch(3, { purgeAfter: inDays(-2), purgedAt: inDays(-1) }),
        ]),
      );
    render(<MigrationImportsClient />);
    const rows = within(
      await screen.findByRole('list', { name: 'Lotes de importación' }),
    ).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent(
      /Los archivos se eliminan a partir del .*«Actualizar autores»/,
    );
    expect(rows[1]).not.toHaveTextContent('se eliminan');
    expect(rows[2]).not.toHaveTextContent('se eliminan');
    expect(rows[2]).toHaveTextContent('3 archivos · archivos eliminados');
    expect(rows[2]).not.toHaveTextContent('retención');
  });
});
