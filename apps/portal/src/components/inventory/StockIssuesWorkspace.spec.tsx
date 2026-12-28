import { randomUUID } from 'node:crypto';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StockIssueStatus, StockIssueType, StockLocationType } from '@iwana/shared';
import { inventoryApi, type CreateStockIssueDto } from '@/lib/api-client';
import { StockIssuesWorkspace } from './StockIssuesWorkspace';

const pushMock = jest.fn();
const replaceMock = jest.fn();
let searchParamsMock = new URLSearchParams();

jest.mock('next/navigation', () => ({
  useRouter: (() => {
    let router: Record<string, unknown> | undefined;
    return () => (router ??= { push: pushMock, replace: replaceMock });
  })(),
  usePathname: () => '/dashboard/inventory',
  useSearchParams: () => searchParamsMock,
}));

jest.mock('@/lib/api-client', () => {
  const actual = jest.requireActual('@/lib/api-client');
  return {
    ...actual,
    inventoryApi: {
      ...actual.inventoryApi,
      listIssues: jest.fn(),
      getIssueSummary: jest.fn(),
    },
  };
});

jest.mock('./StockIssueComposer', () => ({
  StockIssueComposer: ({
    error,
    isSubmitting,
    onSubmit,
  }: {
    error?: string | null;
    isSubmitting?: boolean;
    onSubmit: (dto: object) => Promise<void>;
  }) => (
    <div>
      Composer salidas
      {error ? <p>{error}</p> : null}
      <button
        type="button"
        disabled={isSubmitting}
        onClick={() => void onSubmit({ lines: [] }).catch(() => undefined)}
      >
        Enviar salida
      </button>
    </div>
  ),
}));

jest.mock('./StockIssueDetailDrawer', () => ({
  StockIssueDetailDrawer: () => null,
}));

const listIssuesMock = inventoryApi.listIssues as jest.Mock;
const getIssueSummaryMock = inventoryApi.getIssueSummary as jest.Mock;

const emptyMeta = {
  nextCursor: null,
  total: 0,
  totalIsEstimate: false,
  page: 1,
  limit: 20,
  totalPages: 0,
  hasMore: false,
  mode: 'page' as const,
  capabilities: { randomAccess: true, sortableFields: [] as string[] },
  sort: null,
};

describe('StockIssuesWorkspace', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    searchParamsMock = new URLSearchParams();
    pushMock.mockImplementation((href: string) => {
      searchParamsMock = new URLSearchParams(String(href).split('?')[1] ?? '');
    });
    replaceMock.mockImplementation((href: string) => {
      searchParamsMock = new URLSearchParams(String(href).split('?')[1] ?? '');
    });
    Element.prototype.scrollIntoView = jest.fn();
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: jest.fn().mockImplementation(() => ({
        matches: true,
        media: '',
        onchange: null,
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
      })),
    });
    listIssuesMock.mockResolvedValue({ data: [], meta: emptyMeta });
    getIssueSummaryMock.mockResolvedValue({
      REQUESTED: 57,
      APPROVED: 0,
      PICKING: 0,
      READY_TO_DISPATCH: 0,
    });
  });

  const renderWorkspace = (listRevision = 0) => (
    <StockIssuesWorkspace
      listRevision={listRevision}
      onCreate={jest.fn()}
      onUpdate={jest.fn()}
      onCancel={jest.fn()}
      onDispatch={jest.fn()}
      onOpenDetail={jest.fn()}
      onRefresh={jest.fn()}
    />
  );

  it('los indicadores salen del resumen del servidor y se refrescan al recargar el listado', async () => {
    const { rerender } = render(renderWorkspace());

    expect(await screen.findByRole('button', { name: /Solicitadas\s*57/ })).toBeInTheDocument();

    getIssueSummaryMock.mockResolvedValue({
      REQUESTED: 58,
      APPROVED: 0,
      PICKING: 0,
      READY_TO_DISPATCH: 0,
    });
    rerender(renderWorkspace(1));

    expect(await screen.findByRole('button', { name: /Solicitadas\s*58/ })).toBeInTheDocument();
  });

  it('si el resumen falla, el listado sigue y los indicadores dicen «Sin dato»', async () => {
    getIssueSummaryMock.mockRejectedValue(new Error('fallo'));
    render(renderWorkspace());

    expect(await screen.findAllByText('Sin dato')).toHaveLength(4);
    expect(screen.getByText('Sin salidas registradas')).toBeInTheDocument();
  });

  it('si falla la relectura conserva las cifras y avisa', async () => {
    const { rerender } = render(renderWorkspace());
    await screen.findByRole('button', { name: /Solicitadas\s*57/ });

    getIssueSummaryMock.mockRejectedValue(new Error('fallo'));
    rerender(renderWorkspace(1));

    expect(await screen.findByRole('button', { name: 'Volver a cargar' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Solicitadas\s*57/ })).toBeInTheDocument();
    expect(screen.queryByText('Sin dato')).not.toBeInTheDocument();
  });

  it('la tarjeta filtra, nombra la lista y su vacío; pulsarla otra vez quita el filtro', async () => {
    const user = userEvent.setup();
    pushMock.mockImplementation((href: string) => {
      searchParamsMock = new URLSearchParams(String(href).split('?')[1] ?? '');
    });
    const { rerender } = render(renderWorkspace());

    await user.click(await screen.findByRole('button', { name: /Solicitadas\s*57/ }));
    rerender(renderWorkspace());

    expect(await screen.findByRole('region', { name: 'Salidas: Solicitadas' })).toBeInTheDocument();
    expect(await screen.findByText('No hay salidas en este grupo')).toBeInTheDocument();
    expect(listIssuesMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: StockIssueStatus.REQUESTED }),
    );

    await user.click(screen.getByRole('button', { name: /Solicitadas\s*57/ }));
    rerender(renderWorkspace());
    await waitFor(() => expect(listIssuesMock.mock.calls.at(-1)![0]).not.toHaveProperty('status'));
    expect(screen.getByRole('button', { name: /Solicitadas\s*57/ })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  it('al abrir «Crear salida» enfoca el título y «Volver al listado» devuelve el foco', async () => {
    const user = userEvent.setup();
    render(renderWorkspace());

    const opener = async () => (await screen.findAllByRole('button', { name: 'Crear salida' }))[0]!;
    await waitFor(async () => expect(await opener()).toBeEnabled());
    await user.click(await opener());

    const title = await screen.findByRole('heading', { name: 'Nueva salida' });
    await waitFor(() => expect(title).toHaveFocus());

    await user.click(screen.getByRole('button', { name: 'Volver al listado' }));
    await waitFor(() =>
      expect(screen.getAllByRole('button', { name: 'Crear salida' })).toContain(
        document.activeElement,
      ),
    );
  });

  it('ADR-065: self-fetch page+limit, empty state y create mode', async () => {
    const user = userEvent.setup();
    const onCreate = jest.fn().mockResolvedValue(undefined);

    render(
      <StockIssuesWorkspace
        locations={[
          {
            id: 'loc-1',
            tenantId: 'tenant-1',
            code: 'BOD-01',
            name: 'Bodega principal',
            type: StockLocationType.MAIN_WAREHOUSE,
            status: 'ACTIVE',
            responsibleRefId: null,
            maxCapacity: null,
            createdAt: '2026-07-01T00:00:00.000Z',
            updatedAt: '2026-07-01T00:00:00.000Z',
          } as never,
        ]}
        onCreate={onCreate}
        onUpdate={jest.fn().mockResolvedValue(undefined)}
        onCancel={jest.fn().mockResolvedValue(undefined)}
        onDispatch={jest.fn().mockResolvedValue(undefined)}
        onOpenDetail={jest.fn().mockResolvedValue({ id: 'issue-1', lines: [] } as never)}
        onRefresh={jest.fn()}
      />,
    );

    await waitFor(() => {
      expect(listIssuesMock).toHaveBeenCalledWith(expect.objectContaining({ page: 1, limit: 20 }));
    });

    expect(await screen.findByText('Sin salidas registradas')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cargar más' })).not.toBeInTheDocument();

    await user.click(screen.getAllByRole('button', { name: 'Crear salida' })[0]!);
    expect(await screen.findByText('Composer salidas')).toBeInTheDocument();
  });

  it('lista salidas de la página servidor', async () => {
    listIssuesMock.mockResolvedValue({
      data: [
        {
          id: 'issue-1',
          tenantId: 'tenant-1',
          type: StockIssueType.INTERNAL_CONSUMPTION,
          status: StockIssueStatus.REQUESTED,
          sourceLocationId: 'loc-1',
          destinationLocationId: null,
          createdAt: '2026-07-01T00:00:00.000Z',
          updatedAt: '2026-07-01T00:00:00.000Z',
        },
      ],
      meta: { ...emptyMeta, total: 1, totalPages: 1 },
    });

    render(
      <StockIssuesWorkspace
        onCreate={jest.fn()}
        onUpdate={jest.fn()}
        onCancel={jest.fn()}
        onDispatch={jest.fn()}
        onOpenDetail={jest.fn()}
        onRefresh={jest.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('1–1 de 1 salida')).toBeInTheDocument();
    });
    expect(listIssuesMock).toHaveBeenCalledWith(expect.objectContaining({ page: 1, limit: 20 }));
  });

  it('sin acceso aleatorio, «Cargar más» suma las salidas y las cuenta desde la primera', async () => {
    const user = userEvent.setup();
    listIssuesMock.mockImplementation(async ({ page }: { page: number }) => ({
      data: [
        {
          id: `issue-${page}`,
          tenantId: 'tenant-1',
          type: StockIssueType.INTERNAL_CONSUMPTION,
          status: StockIssueStatus.REQUESTED,
          sourceLocationId: 'loc-1',
          destinationLocationId: null,
          createdAt: '2026-07-01T00:00:00.000Z',
          updatedAt: '2026-07-01T00:00:00.000Z',
        },
      ],
      meta: {
        ...emptyMeta,
        total: 3,
        page,
        limit: 1,
        totalPages: 3,
        hasMore: page < 3,
        capabilities: { randomAccess: false, sortableFields: [] },
      },
    }));
    const { rerender } = render(renderWorkspace());

    await user.click(await screen.findByRole('button', { name: 'Cargar más' }));
    rerender(renderWorkspace());

    expect(await screen.findByText('Mostrando 2 de 3 salidas')).toBeInTheDocument();
  });

  describe('reintento de creación', () => {
    const originalUuid = Object.getOwnPropertyDescriptor(globalThis.crypto, 'randomUUID');

    beforeAll(() => {
      // jsdom no trae `crypto.randomUUID`.
      Object.defineProperty(globalThis.crypto, 'randomUUID', {
        configurable: true,
        value: randomUUID,
      });
    });

    afterAll(() => {
      if (originalUuid) Object.defineProperty(globalThis.crypto, 'randomUUID', originalUuid);
      else delete (globalThis.crypto as { randomUUID?: unknown }).randomUUID;
    });

    const renderWithCreate = (onCreate: jest.Mock) => (
      <StockIssuesWorkspace
        onCreate={onCreate}
        onUpdate={jest.fn()}
        onCancel={jest.fn()}
        onDispatch={jest.fn()}
        onOpenDetail={jest.fn()}
        onRefresh={jest.fn()}
      />
    );

    const sentKeys = (onCreate: jest.Mock) =>
      onCreate.mock.calls.map(([dto]) => (dto as CreateStockIssueDto).idempotencyKey);

    async function openForm(user: ReturnType<typeof userEvent.setup>) {
      const opener = () => screen.getAllByRole('button', { name: 'Crear salida' })[0]!;
      await waitFor(() => expect(opener()).toBeEnabled());
      await user.click(opener());
      return screen.findByRole('button', { name: 'Enviar salida' });
    }

    it('bloquea el envío mientras crea y repite la clave tras un error', async () => {
      const user = userEvent.setup();
      let fail: (error: Error) => void = () => undefined;
      const onCreate = jest
        .fn()
        .mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)))
        .mockResolvedValueOnce(undefined);
      render(renderWithCreate(onCreate));

      const send = await openForm(user);
      await user.click(send);
      expect(send).toBeDisabled();
      await user.click(send);
      expect(onCreate).toHaveBeenCalledTimes(1);

      fail(new Error('Sin respuesta'));
      expect(await screen.findByText('Sin respuesta')).toBeInTheDocument();
      await waitFor(() => expect(send).toBeEnabled());

      await user.click(send);
      await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(2));
      const [first, second] = sentKeys(onCreate);
      expect(first).toEqual(expect.any(String));
      expect(second).toBe(first);
    });

    it('cambia la clave tras crear y al abrir otro formulario, y recarga al cerrar un fallo', async () => {
      const user = userEvent.setup();
      const onCreate = jest
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('Ya registrada'))
        .mockResolvedValueOnce(undefined);
      render(renderWithCreate(onCreate));

      await user.click(await openForm(user));
      await waitFor(() => expect(screen.queryByText('Composer salidas')).not.toBeInTheDocument());

      await user.click(await openForm(user));
      expect(await screen.findByText('Ya registrada')).toBeInTheDocument();
      const listCalls = listIssuesMock.mock.calls.length;
      await user.click(screen.getByRole('button', { name: 'Volver al listado' }));
      await waitFor(() => expect(listIssuesMock.mock.calls.length).toBeGreaterThan(listCalls));
      expect(screen.queryByText('Ya registrada')).not.toBeInTheDocument();

      await user.click(await openForm(user));
      await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(3));
      expect(new Set(sentKeys(onCreate)).size).toBe(3);
    });

    it('un fallo al recargar después de crear no se presenta como fallo de creación', async () => {
      const user = userEvent.setup();
      const onCreate = jest.fn().mockResolvedValue(undefined);
      render(renderWithCreate(onCreate));

      const send = await openForm(user);
      listIssuesMock.mockRejectedValue(new Error('fallo'));
      await user.click(send);

      expect(await screen.findByText('No fue posible cargar salidas')).toBeInTheDocument();
      expect(screen.queryByText('Composer salidas')).not.toBeInTheDocument();
      expect(screen.queryByText('No fue posible completar la acción')).not.toBeInTheDocument();
    });

    it.each(['bien', 'mal'])(
      'una petición de un formulario anterior que termina %s no toca el nuevo',
      async (outcome) => {
        const user = userEvent.setup();
        let settle: () => void = () => undefined;
        const onCreate = jest.fn().mockImplementationOnce(
          () =>
            new Promise<void>((resolve, reject) => {
              settle = () => (outcome === 'bien' ? resolve() : reject(new Error('Sin respuesta')));
            }),
        );
        render(renderWithCreate(onCreate));

        await user.click(await openForm(user));
        await user.click(screen.getByRole('button', { name: 'Volver al listado' }));
        const send = await openForm(user);
        expect(send).toBeEnabled();

        const listCalls = listIssuesMock.mock.calls.length;
        await act(async () => settle());

        await waitFor(() => expect(listIssuesMock.mock.calls.length).toBeGreaterThan(listCalls));
        expect(screen.getByText('Composer salidas')).toBeInTheDocument();
        expect(screen.queryByText('Sin respuesta')).not.toBeInTheDocument();
      },
    );
  });
});
