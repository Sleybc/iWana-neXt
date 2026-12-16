import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PromotionsManager } from './PromotionsManager';
import { EMPTY_LIST_META } from '@/lib/list-meta';
import { pressVeil } from '@/test-utils/layer-veil';
import { setTestCompanyTimeZone } from '@/components/shared/company-zone.test-double';

jest.mock('@/components/shared/company-zone', () =>
  require('@/components/shared/company-zone.test-double').companyZoneDouble(),
);

const mockGetPromotions = jest.fn();
const mockCreatePromotion = jest.fn();
const mockUpdatePromotion = jest.fn();
const mockDeactivatePromotion = jest.fn();
const mockGetBundles = jest.fn();
const mockGetPlans = jest.fn();
const mockGetAdditionalProducts = jest.fn();
const mockGetAdditionalServices = jest.fn();
const mockReplace = jest.fn();

let mockSearchParams = new URLSearchParams('tab=promotions');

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
    getPromotions: (...args: unknown[]) => mockGetPromotions(...args),
    createPromotion: (...args: unknown[]) => mockCreatePromotion(...args),
    updatePromotion: (...args: unknown[]) => mockUpdatePromotion(...args),
    deactivatePromotion: (...args: unknown[]) => mockDeactivatePromotion(...args),
    getBundles: (...args: unknown[]) => mockGetBundles(...args),
    getPlans: (...args: unknown[]) => mockGetPlans(...args),
    getAdditionalProducts: (...args: unknown[]) => mockGetAdditionalProducts(...args),
    getAdditionalServices: (...args: unknown[]) => mockGetAdditionalServices(...args),
  },
}));

const samplePromotion = {
  id: 'promo-1',
  name: 'Promo abril',
  code: 'PROMO25',
  description: 'Descuento temporal',
  discountType: 'PERCENTAGE',
  discountValue: '25.00',
  appliesTo: 'ALL',
  currentUses: 0,
  maxUses: null,
  validFrom: '2026-04-01T00:00:00.000Z',
  validTo: '2026-04-30T23:59:59.000Z',
  isActive: true,
};

/** `DataList` duplica el listado bajo `md` (en jsdom las dos vistas están en el árbol): se consulta la tabla. */
const promotionTable = async () =>
  within(await screen.findByRole('table', { name: 'Promociones del catálogo' }));

describe('PromotionsManager', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSearchParams = new URLSearchParams('tab=promotions');
    mockGetPromotions.mockResolvedValue({
      data: [samplePromotion],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });
    mockGetBundles.mockResolvedValue({
      data: [],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 0 },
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
    mockCreatePromotion.mockResolvedValue(samplePromotion);
    mockUpdatePromotion.mockResolvedValue({ ...samplePromotion, name: 'Promo abril actualizada' });
    mockDeactivatePromotion.mockResolvedValue(undefined);
  });

  afterEach(() => setTestCompanyTimeZone(null));

  it('el listado pinta la vigencia en los días de la empresa, no en los del navegador', async () => {
    // Fin del 30 de abril en Bogotá; en Madrid ya es el 1 de mayo.
    mockGetPromotions.mockResolvedValue({
      data: [
        {
          ...samplePromotion,
          validFrom: '2026-04-01T05:00:00.000Z',
          validTo: '2026-05-01T04:59:59.000Z',
        },
      ],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });
    setTestCompanyTimeZone('Europe/Madrid');

    render(<PromotionsManager canEdit />);

    expect(await (await promotionTable()).findByText('1/4/2026 - 1/5/2026')).toBeInTheDocument();
  });

  it('abre side peek de edición desde la acción Editar', async () => {
    const user = userEvent.setup();

    render(<PromotionsManager canEdit />);

    expect(await (await promotionTable()).findByText('Promo abril')).toBeInTheDocument();

    await user.click(
      (await promotionTable()).getByRole('button', { name: /Editar promoción Promo abril/i }),
    );

    expect(await screen.findByRole('dialog', { name: 'Editar promoción' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Guardar' })).toBeInTheDocument();
    expect(screen.getByLabelText('Código')).toBeDisabled();
    expect(screen.queryByLabelText('Tipo de descuento')).not.toBeInTheDocument();
  });

  it('abre peek de edición cuando focusId encuentra la promoción', async () => {
    const onFocusConsumed = jest.fn();

    render(<PromotionsManager canEdit focusId="promo-1" onFocusConsumed={onFocusConsumed} />);

    expect(await screen.findByRole('dialog', { name: 'Editar promoción' })).toBeInTheDocument();
    expect(onFocusConsumed).toHaveBeenCalled();
  });

  it('llama updatePromotion al guardar desde el peek de edición', async () => {
    const user = userEvent.setup();

    render(<PromotionsManager canEdit />);

    expect(await (await promotionTable()).findByText('Promo abril')).toBeInTheDocument();
    await user.click(
      (await promotionTable()).getByRole('button', { name: /Editar promoción Promo abril/i }),
    );

    const nameInput = await screen.findByLabelText('Nombre');
    await user.clear(nameInput);
    await user.type(nameInput, 'Promo mayo');
    await user.click(screen.getByRole('button', { name: 'Guardar' }));

    expect(mockUpdatePromotion).toHaveBeenCalledWith(
      'promo-1',
      expect.objectContaining({ name: 'Promo mayo' }),
    );
    expect(await screen.findByText('Promoción actualizada.')).toBeInTheDocument();
  });

  it('muestra CTA default y abre side peek al crear', async () => {
    const user = userEvent.setup();
    render(<PromotionsManager canEdit />);

    const createButton = await screen.findByRole('button', { name: 'Crear promoción' });
    expect(createButton).toBeInTheDocument();

    await user.click(createButton);

    expect(await screen.findByRole('dialog', { name: 'Crear promoción' })).toBeInTheDocument();
    expect(screen.getByText('Información básica')).toBeInTheDocument();
  });

  it('mantiene el listado visible si falla la desactivación', async () => {
    const user = userEvent.setup();
    mockDeactivatePromotion.mockRejectedValueOnce(new Error('fail'));

    render(<PromotionsManager canEdit />);

    expect(await (await promotionTable()).findByText('Promo abril')).toBeInTheDocument();

    await user.click((await promotionTable()).getByRole('button', { name: /Desactivar/i }));

    const confirmDialog = await screen.findByRole('alertdialog', { name: 'Desactivar promoción' });
    await user.click(within(confirmDialog).getByRole('button', { name: 'Desactivar' }));

    expect(await screen.findByText('No fue posible desactivar')).toBeInTheDocument();
    expect((await promotionTable()).getAllByText('Promo abril').length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText('No fue posible cargar promociones')).not.toBeInTheDocument();
  });

  it('ofrece reintentar cuando falla la carga inicial', async () => {
    const user = userEvent.setup();
    mockGetPromotions.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce({
      data: [samplePromotion],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });

    render(<PromotionsManager canEdit />);

    expect(await screen.findByText('No fue posible cargar promociones')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Reintentar' }));

    expect(await (await promotionTable()).findByText('Promo abril')).toBeInTheDocument();
  });

  it('muestra columna Estado con canEdit={false}', async () => {
    mockGetPromotions.mockResolvedValueOnce({
      data: [
        samplePromotion,
        { ...samplePromotion, id: 'promo-2', name: 'Promo inactiva', isActive: false },
      ],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 2 },
    });

    render(<PromotionsManager canEdit={false} />);

    expect(await screen.findByRole('columnheader', { name: 'Estado' })).toBeInTheDocument();
    expect((await promotionTable()).getByText('Activa')).toBeInTheDocument();
    expect((await promotionTable()).getByText('Inactiva')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Desactivar/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Acciones' })).not.toBeInTheDocument();
  });

  it('filtra promociones con offerStatus=expiring en el fetch', async () => {
    mockSearchParams = new URLSearchParams('tab=promotions&offerStatus=expiring');
    mockGetPromotions.mockResolvedValue({
      data: [
        {
          ...samplePromotion,
          id: 'promo-soon',
          name: 'Promo por vencer',
          validTo: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString(),
        },
        {
          ...samplePromotion,
          id: 'promo-uses',
          name: 'Promo cerca de usos',
          validTo: new Date(Date.now() + 60 * 24 * 60 * 60 * 1000).toISOString(),
          maxUses: 10,
          currentUses: 9,
        },
      ],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 2 },
    });

    render(<PromotionsManager canEdit />);

    await waitFor(() => {
      expect(mockGetPromotions.mock.calls.some((call) => call[0]?.offerStatus === 'expiring')).toBe(
        true,
      );
    });
    expect(await (await promotionTable()).findByText('Promo por vencer')).toBeInTheDocument();
    expect((await promotionTable()).getByText('Promo cerca de usos')).toBeInTheDocument();
    expect(screen.getByText('Filtro activo')).toBeInTheDocument();
  });

  it('muestra empty de filtro cuando no hay promociones en riesgo', async () => {
    mockSearchParams = new URLSearchParams('tab=promotions&offerStatus=expiring');
    mockGetPromotions.mockResolvedValue({
      data: [],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 0 },
    });

    render(<PromotionsManager canEdit />);

    expect(await screen.findByText('Sin promociones en riesgo')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Quitar filtro' })).toBeInTheDocument();
  });

  it('mantiene la tabla visible y el botón inactivo mientras se carga la página siguiente', async () => {
    const user = userEvent.setup();
    let resolveSecondPage!: (value: unknown) => void;
    const secondPage = new Promise((resolve) => {
      resolveSecondPage = resolve;
    });

    mockGetPromotions
      .mockResolvedValueOnce({
        data: [samplePromotion],
        meta: { ...EMPTY_LIST_META, nextCursor: 'cursor-2', total: 2 },
      })
      .mockImplementationOnce(() => secondPage);

    render(<PromotionsManager canEdit />);

    expect(await (await promotionTable()).findByText('Promo abril')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cargar más' }));

    // Mientras la página siguiente no resuelve, la tabla no se desmonta y el CTA queda en loading.
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect((await promotionTable()).getByText('Promo abril')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cargar más' })).toBeDisabled();

    resolveSecondPage({
      data: [{ ...samplePromotion, id: 'promo-2', name: 'Promo mayo', code: 'PROMO50' }],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 2 },
    });

    expect(await (await promotionTable()).findByText('Promo mayo')).toBeInTheDocument();
    expect((await promotionTable()).getByText('Promo abril')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cargar más' })).not.toBeInTheDocument();
    expect(mockGetPromotions).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ cursor: 'cursor-2' }),
    );
  });

  it('si la carga falla con el filtro «vencen pronto», conserva el filtro y reintenta con él', async () => {
    mockSearchParams = new URLSearchParams('tab=promotions&offerStatus=expiring');
    mockGetPromotions.mockRejectedValueOnce(new Error('boom'));

    render(<PromotionsManager canEdit />);

    expect(await screen.findByText('No fue posible cargar promociones')).toBeInTheDocument();
    expect(screen.getByText('Filtro activo')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Quitar filtro' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));

    await waitFor(() => expect(mockGetPromotions).toHaveBeenCalledTimes(2));
    expect(mockGetPromotions.mock.calls.at(-1)?.[0]).toMatchObject({ offerStatus: 'expiring' });
  });

  describe('guarda del velo (§3.16, req. 5)', () => {
    async function openEditPeek() {
      const user = userEvent.setup();
      render(<PromotionsManager canEdit />);
      expect(await (await promotionTable()).findByText('Promo abril')).toBeInTheDocument();
      await user.click(
        (await promotionTable()).getByRole('button', { name: /Editar promoción Promo abril/i }),
      );
      await screen.findByRole('dialog', { name: 'Editar promoción' });
      return user;
    }

    it('sin cambios el velo cierra el panel', async () => {
      await openEditPeek();
      pressVeil();
      await waitFor(() =>
        expect(screen.queryByRole('dialog', { name: 'Editar promoción' })).not.toBeInTheDocument(),
      );
    });

    it('con un campo tocado el velo no cierra el panel', async () => {
      const user = await openEditPeek();
      await user.type(screen.getByLabelText('Nombre'), ' mayo');
      pressVeil();
      expect(screen.getByRole('dialog', { name: 'Editar promoción' })).toBeInTheDocument();
    });
  });
});
