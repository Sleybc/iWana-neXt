import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BundlesManager } from './BundlesManager';
import { EMPTY_LIST_META } from '@/lib/list-meta';
import { pressVeil } from '@/test-utils/layer-veil';
import { setTestCompanyTimeZone } from '@/components/shared/company-zone.test-double';

jest.mock('@/components/shared/company-zone', () =>
  require('@/components/shared/company-zone.test-double').companyZoneDouble(),
);

const mockGetBundles = jest.fn();
const mockCreateBundle = jest.fn();
const mockUpdateBundle = jest.fn();
const mockSetBundleActive = jest.fn();
const mockGetPlans = jest.fn();
const mockGetAdditionalProducts = jest.fn();
const mockGetAdditionalServices = jest.fn();
const mockReplace = jest.fn();

let mockSearchParams = new URLSearchParams('tab=bundles');

jest.mock('next/navigation', () => ({
  useRouter: (() => {
    let router: Record<string, unknown> | undefined;
    return () => (router ??= { replace: mockReplace });
  })(),
  usePathname: () => '/dashboard/commercial',
  useSearchParams: () => mockSearchParams,
}));

jest.mock('@/lib/api-client', () => ({
  ApiError: class ApiError extends Error {
    status: number;
    constructor(message: string, status = 400) {
      super(message);
      this.status = status;
    }
  },
  COMMERCIAL_LIST_PAGE_SIZE: 20,
  COMMERCIAL_PICKER_LIMIT: 100,
  commercialApi: {
    getBundles: (...args: unknown[]) => mockGetBundles(...args),
    createBundle: (...args: unknown[]) => mockCreateBundle(...args),
    updateBundle: (...args: unknown[]) => mockUpdateBundle(...args),
    setBundleActive: (...args: unknown[]) => mockSetBundleActive(...args),
    getPlans: (...args: unknown[]) => mockGetPlans(...args),
    getAdditionalProducts: (...args: unknown[]) => mockGetAdditionalProducts(...args),
    getAdditionalServices: (...args: unknown[]) => mockGetAdditionalServices(...args),
  },
}));

const sampleBundle = {
  id: 'bundle-1',
  name: 'Combo hogar',
  description: 'Internet + TV',
  discountType: 'PERCENTAGE',
  discountValue: '10.00',
  validFrom: '2026-01-01T00:00:00.000Z',
  validTo: null,
  isActive: true,
  itemCount: 2,
};

/** `DataList` duplica el listado bajo `md` (en jsdom las dos vistas están en el árbol): se consulta la tabla. */
const bundleTable = async () =>
  within(await screen.findByRole('table', { name: 'Combos del catálogo' }));

describe('BundlesManager', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSearchParams = new URLSearchParams('tab=bundles');
    mockGetBundles.mockResolvedValue({
      data: [sampleBundle],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });
    mockGetPlans.mockResolvedValue({
      data: [],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 0 },
    });
    mockGetAdditionalProducts.mockResolvedValue({
      data: [],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 0 },
    });
    mockGetAdditionalServices.mockResolvedValue({
      data: [],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 0 },
    });
    mockCreateBundle.mockResolvedValue(sampleBundle);
    mockUpdateBundle.mockResolvedValue({ ...sampleBundle, name: 'Combo hogar actualizado' });
    mockSetBundleActive.mockResolvedValue(undefined);
  });

  afterEach(() => setTestCompanyTimeZone(null));

  it('el listado pinta la vigencia en los días de la empresa, no en los del navegador', async () => {
    // Fin del 30 de abril en Bogotá; en Madrid ya es el 1 de mayo. Ya venció: la insignia lo dice.
    mockGetBundles.mockResolvedValue({
      data: [
        {
          ...sampleBundle,
          validFrom: '2026-04-01T05:00:00.000Z',
          validTo: '2026-05-01T04:59:59.000Z',
        },
      ],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });
    setTestCompanyTimeZone('Europe/Madrid');

    render(<BundlesManager canEdit />);

    const table = await bundleTable();
    expect(await table.findByText('Vencido')).toBeInTheDocument();
    expect(table.getByText('Venció el 1 may 2026')).toBeInTheDocument();
  });

  it('abre side peek de edición desde la acción Editar', async () => {
    const user = userEvent.setup();

    render(<BundlesManager canEdit />);

    expect(await (await bundleTable()).findByText('Combo hogar')).toBeInTheDocument();

    await user.click(
      (await bundleTable()).getByRole('button', { name: /Editar combo Combo hogar/i }),
    );

    expect(await screen.findByRole('dialog', { name: 'Editar combo' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Guardar' })).toBeInTheDocument();
    expect(screen.getByText(/Los ítems del combo no se editan aquí/i)).toBeInTheDocument();
  });

  it('abre peek de edición cuando focusId encuentra el combo', async () => {
    const onFocusConsumed = jest.fn();

    render(<BundlesManager canEdit focusId="bundle-1" onFocusConsumed={onFocusConsumed} />);

    expect(await screen.findByRole('dialog', { name: 'Editar combo' })).toBeInTheDocument();
    expect(onFocusConsumed).toHaveBeenCalled();
  });

  it('llama updateBundle al guardar desde el peek de edición', async () => {
    const user = userEvent.setup();

    render(<BundlesManager canEdit />);

    expect(await (await bundleTable()).findByText('Combo hogar')).toBeInTheDocument();
    await user.click(
      (await bundleTable()).getByRole('button', { name: /Editar combo Combo hogar/i }),
    );

    const nameInput = await screen.findByLabelText('Nombre');
    await user.clear(nameInput);
    await user.type(nameInput, 'Combo hogar plus');
    await user.click(screen.getByRole('button', { name: 'Guardar' }));

    expect(mockUpdateBundle).toHaveBeenCalledWith(
      'bundle-1',
      expect.objectContaining({ name: 'Combo hogar plus' }),
    );
    expect(await screen.findByText('Cambios guardados en «Combo hogar».')).toBeInTheDocument();
  });

  it('«Desactivar» pide confirmar con foco en Cancelar y luego avisa del éxito', async () => {
    const user = userEvent.setup();

    render(<BundlesManager canEdit />);

    expect(await (await bundleTable()).findByText('Combo hogar')).toBeInTheDocument();

    await user.click((await bundleTable()).getByRole('button', { name: /Desactivar combo/i }));
    const confirmDialog = await screen.findByRole('alertdialog', {
      name: '¿Desactivar el combo «Combo hogar»?',
    });
    expect(confirmDialog).toHaveTextContent(
      'Dejará de aplicarse mientras esté inactivo. Puedes volver a activarlo cuando quieras.',
    );
    await waitFor(() =>
      expect(within(confirmDialog).getByRole('button', { name: 'Cancelar' })).toHaveFocus(),
    );
    expect(mockSetBundleActive).not.toHaveBeenCalled();
    await user.click(within(confirmDialog).getByRole('button', { name: 'Desactivar combo' }));

    expect(mockSetBundleActive).toHaveBeenCalledWith('bundle-1', false);
    expect(
      await screen.findByText('Combo desactivado: Combo hogar. Se puede volver a activar.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/irreversible|eliminar/i)).not.toBeInTheDocument();
  });

  it('«Activar» es inmediato, sin confirmación, y el foco queda en el botón de estado', async () => {
    const user = userEvent.setup();
    mockGetBundles.mockResolvedValue({
      data: [{ ...sampleBundle, isActive: false }],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });

    render(<BundlesManager canEdit />);

    expect(await (await bundleTable()).findByText('Inactivo')).toBeInTheDocument();
    mockGetBundles.mockResolvedValue({
      data: [sampleBundle],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });
    await user.click((await bundleTable()).getByRole('button', { name: /Activar combo/i }));

    expect(mockSetBundleActive).toHaveBeenCalledWith('bundle-1', true);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(await screen.findByText('Combo activado: Combo hogar.')).toBeInTheDocument();
    await waitFor(() =>
      expect(document.activeElement).toHaveAttribute('data-offer-toggle', 'bundle-1'),
    );
    expect(document.activeElement).toHaveTextContent('Desactivar');
  });

  it('un combo sin vencimiento se desactiva y se activa sin enviar ninguna fecha', async () => {
    mockGetBundles.mockResolvedValue({
      data: [{ ...sampleBundle, validTo: null }],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });

    render(<BundlesManager canEdit />);

    expect(await (await bundleTable()).findByText('Sin vencimiento')).toBeInTheDocument();
    await userEvent.click((await bundleTable()).getByRole('button', { name: /Desactivar combo/i }));
    mockGetBundles.mockResolvedValue({
      data: [{ ...sampleBundle, validTo: null, isActive: false }],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Desactivar combo',
      }),
    );
    // Solo se cambia el estado: no se manda ninguna fecha.
    expect(mockSetBundleActive).toHaveBeenCalledWith('bundle-1', false);
    expect(mockUpdateBundle).not.toHaveBeenCalled();

    // Al volver a activarlo sigue sin vencimiento y tampoco se manda fecha.
    await userEvent.click(
      await (await bundleTable()).findByRole('button', { name: /Activar combo/i }),
    );
    expect(mockSetBundleActive).toHaveBeenLastCalledWith('bundle-1', true);
    expect(mockUpdateBundle).not.toHaveBeenCalled();
  });

  it('pide todos los estados por defecto y sin «En riesgo»', async () => {
    render(<BundlesManager canEdit />);

    await (await bundleTable()).findByText('Combo hogar');
    expect(mockGetBundles.mock.calls[0]?.[0]).toMatchObject({ offerState: 'all' });
    expect(mockGetBundles.mock.calls[0]?.[0]).not.toHaveProperty('offerStatus');
    const group = screen.getByRole('group', { name: 'Filtrar por estado' });
    expect(within(group).getByRole('button', { name: 'Todos', pressed: true })).toBeInTheDocument();
    expect(
      within(screen.getByRole('group', { name: 'Filtrar por riesgo' })).getByRole('button', {
        name: 'En riesgo',
        pressed: false,
      }),
    ).toBeInTheDocument();
  });

  it('state en la URL elige el chip y se pide al servidor', async () => {
    mockSearchParams = new URLSearchParams('tab=bundles&state=inactive');

    render(<BundlesManager canEdit />);

    await (await bundleTable()).findByText('Combo hogar');
    expect(mockGetBundles.mock.calls[0]?.[0]).toMatchObject({ offerState: 'inactive' });
    expect(screen.getByRole('button', { name: 'Inactivos', pressed: true })).toBeInTheDocument();
  });

  it('pulsar un estado o «En riesgo» reescribe state y status en la URL, y soltarlo los quita', async () => {
    const user = userEvent.setup();
    render(<BundlesManager canEdit />);
    await (await bundleTable()).findByText('Combo hogar');

    await user.click(screen.getByRole('button', { name: 'Activos' }));
    expect(mockReplace).toHaveBeenLastCalledWith('/dashboard/commercial?tab=bundles&state=active', {
      scroll: false,
    });

    await user.click(screen.getByRole('button', { name: 'En riesgo' }));
    expect(mockReplace).toHaveBeenLastCalledWith(
      '/dashboard/commercial?tab=bundles&status=expiring',
      { scroll: false },
    );
  });

  it('status=expiring llega con «En riesgo» pulsado, el estado en «Todos» y sin aviso aparte', async () => {
    mockSearchParams = new URLSearchParams('tab=bundles&status=expiring');
    mockGetBundles.mockResolvedValue({
      data: [{ ...sampleBundle, id: 'bundle-soon', name: 'Combo por vencer' }],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });

    render(<BundlesManager canEdit />);

    expect(await (await bundleTable()).findByText('Combo por vencer')).toBeInTheDocument();
    expect(mockGetBundles.mock.calls[0]?.[0]).toMatchObject({
      offerStatus: 'expiring',
      offerState: 'all',
    });
    expect(screen.getByRole('button', { name: 'En riesgo', pressed: true })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Todos', pressed: true })).toBeInTheDocument();
    expect(screen.queryByText('Filtro activo')).not.toBeInTheDocument();
  });

  it('el marcador anterior offerStatus=expiring también pulsa «En riesgo»', async () => {
    mockSearchParams = new URLSearchParams('tab=bundles&offerStatus=expiring');

    render(<BundlesManager canEdit />);

    await (await bundleTable()).findByText('Combo hogar');
    expect(screen.getByRole('button', { name: 'En riesgo', pressed: true })).toBeInTheDocument();
  });

  it('solo «En riesgo» y sin resultados: «Ningún combo está por vencer.»', async () => {
    mockSearchParams = new URLSearchParams('tab=bundles&status=expiring');
    mockGetBundles.mockResolvedValue({
      data: [],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 0 },
    });

    render(<BundlesManager canEdit />);

    expect(await screen.findByText('Ningún combo está por vencer.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Quitar filtros' })).toBeInTheDocument();
  });

  it('«Inactivos» con «En riesgo» da «Sin resultados» y no cambia el estado a escondidas', async () => {
    mockSearchParams = new URLSearchParams('tab=bundles&state=inactive&status=expiring');
    mockGetBundles.mockResolvedValue({
      data: [],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 0 },
    });

    render(<BundlesManager canEdit />);

    expect(await screen.findByText('Sin resultados')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Inactivos', pressed: true })).toBeInTheDocument();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('«Quitar filtros» limpia state y status', async () => {
    mockSearchParams = new URLSearchParams('tab=bundles&state=inactive');
    mockGetBundles.mockResolvedValue({
      data: [],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 0 },
    });

    render(<BundlesManager canEdit />);
    await userEvent.click(await screen.findByRole('button', { name: 'Quitar filtros' }));

    expect(mockReplace).toHaveBeenLastCalledWith('/dashboard/commercial?tab=bundles', {
      scroll: false,
    });
  });

  it('muestra CTA default y abre side peek al crear', async () => {
    const user = userEvent.setup();
    render(<BundlesManager canEdit />);

    const createButton = await screen.findByRole('button', { name: 'Crear combo' });
    expect(createButton).toBeInTheDocument();

    await user.click(createButton);

    expect(await screen.findByRole('dialog', { name: 'Crear combo' })).toBeInTheDocument();
    expect(screen.getByText('Información básica')).toBeInTheDocument();
  });

  it('si falla la desactivación, el diálogo lo dice sin mostrar el mensaje del servidor', async () => {
    const user = userEvent.setup();
    mockSetBundleActive.mockRejectedValueOnce(new Error('SQL secreto'));

    render(<BundlesManager canEdit />);

    expect(await (await bundleTable()).findByText('Combo hogar')).toBeInTheDocument();
    await user.click((await bundleTable()).getByRole('button', { name: /Desactivar combo/i }));
    const confirmDialog = await screen.findByRole('alertdialog');
    await user.click(within(confirmDialog).getByRole('button', { name: 'Desactivar combo' }));

    expect(
      await within(confirmDialog).findByText('No pudimos desactivar el combo. Inténtalo de nuevo.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/SQL secreto/)).not.toBeInTheDocument();
    expect((await bundleTable()).getAllByText('Combo hogar').length).toBeGreaterThanOrEqual(1);
  });

  it('ofrece «Volver a cargar» cuando falla la carga inicial, sin el mensaje del servidor', async () => {
    const user = userEvent.setup();
    mockGetBundles.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce({
      data: [sampleBundle],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });

    render(<BundlesManager canEdit />);

    expect(await screen.findByText('No pudimos cargar los datos')).toBeInTheDocument();
    expect(screen.queryByText('network')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Volver a cargar' }));

    expect(await (await bundleTable()).findByText('Combo hogar')).toBeInTheDocument();
  });

  it('mantiene la tabla visible y el botón inactivo mientras se carga la página siguiente', async () => {
    const user = userEvent.setup();
    let resolveSecondPage!: (value: unknown) => void;
    const secondPage = new Promise((resolve) => {
      resolveSecondPage = resolve;
    });

    mockGetBundles
      .mockResolvedValueOnce({
        data: [sampleBundle],
        meta: { ...EMPTY_LIST_META, nextCursor: 'cursor-2', total: 2 },
      })
      .mockImplementationOnce(() => secondPage);

    render(<BundlesManager canEdit />);

    expect(await (await bundleTable()).findByText('Combo hogar')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cargar más' }));

    // Mientras la página siguiente no resuelve, la tabla no se desmonta y el CTA queda en loading.
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect((await bundleTable()).getByText('Combo hogar')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cargar más' })).toBeDisabled();

    resolveSecondPage({
      data: [{ ...sampleBundle, id: 'bundle-2', name: 'Combo dúo' }],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 2 },
    });

    expect(await (await bundleTable()).findByText('Combo dúo')).toBeInTheDocument();
    expect((await bundleTable()).getByText('Combo hogar')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cargar más' })).not.toBeInTheDocument();
    expect(mockGetBundles).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ cursor: 'cursor-2' }),
    );
  });

  it('si la carga falla con «En riesgo», conserva el filtro y reintenta con él', async () => {
    mockSearchParams = new URLSearchParams('tab=bundles&status=expiring');
    mockGetBundles.mockRejectedValueOnce(new Error('boom'));

    render(<BundlesManager canEdit />);

    expect(await screen.findByText('No pudimos cargar los datos')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'En riesgo', pressed: true })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Volver a cargar' }));

    await waitFor(() => expect(mockGetBundles).toHaveBeenCalledTimes(2));
    expect(mockGetBundles.mock.calls.at(-1)?.[0]).toMatchObject({ offerStatus: 'expiring' });
  });

  describe('guarda del velo (§3.16, req. 5)', () => {
    async function openEditPeek() {
      const user = userEvent.setup();
      render(<BundlesManager canEdit />);
      expect(await (await bundleTable()).findByText('Combo hogar')).toBeInTheDocument();
      await user.click(
        (await bundleTable()).getByRole('button', { name: /Editar combo Combo hogar/i }),
      );
      await screen.findByRole('dialog', { name: 'Editar combo' });
      return user;
    }

    it('sin cambios el velo cierra el panel', async () => {
      await openEditPeek();
      pressVeil();
      await waitFor(() =>
        expect(screen.queryByRole('dialog', { name: 'Editar combo' })).not.toBeInTheDocument(),
      );
    });

    it('con un campo tocado el velo no cierra el panel', async () => {
      const user = await openEditPeek();
      await user.type(screen.getByLabelText('Nombre'), ' plus');
      pressVeil();
      expect(screen.getByRole('dialog', { name: 'Editar combo' })).toBeInTheDocument();
    });
  });
});
