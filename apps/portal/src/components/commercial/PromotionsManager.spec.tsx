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
const mockSetPromotionActive = jest.fn();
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
    setPromotionActive: (...args: unknown[]) => mockSetPromotionActive(...args),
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
    mockSetPromotionActive.mockResolvedValue(undefined);
  });

  afterEach(() => setTestCompanyTimeZone(null));

  it('el listado pinta la vigencia en los días de la empresa, no en los del navegador', async () => {
    // Fin del 30 de abril en Bogotá; en Madrid ya es el 1 de mayo. Ya venció: la insignia lo dice.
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

    const table = await promotionTable();
    expect(await table.findByText('Vencida')).toBeInTheDocument();
    expect(table.getByText('Venció el 1 may 2026')).toBeInTheDocument();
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
    expect(await screen.findByText('Cambios guardados en «Promo abril».')).toBeInTheDocument();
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

  const IN_DAYS = (days: number) => new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
  const activePromotion = { ...samplePromotion, validTo: IN_DAYS(60) };

  it('«Desactivar» pide confirmar con foco en Cancelar y luego avisa del éxito', async () => {
    const user = userEvent.setup();
    mockGetPromotions.mockResolvedValue({
      data: [activePromotion],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });

    render(<PromotionsManager canEdit />);

    expect(await (await promotionTable()).findByText('Promo abril')).toBeInTheDocument();
    await user.click(
      (await promotionTable()).getByRole('button', { name: /Desactivar promoción/i }),
    );

    const confirmDialog = await screen.findByRole('alertdialog', {
      name: '¿Desactivar la promoción «Promo abril»?',
    });
    expect(confirmDialog).toHaveTextContent(
      'Dejará de aplicarse mientras esté inactiva. Puedes volver a activarlo cuando quieras.',
    );
    await waitFor(() =>
      expect(within(confirmDialog).getByRole('button', { name: 'Cancelar' })).toHaveFocus(),
    );
    expect(mockSetPromotionActive).not.toHaveBeenCalled();
    await user.click(within(confirmDialog).getByRole('button', { name: 'Desactivar promoción' }));

    expect(mockSetPromotionActive).toHaveBeenCalledWith('promo-1', false);
    expect(
      await screen.findByText('Promoción desactivada: Promo abril. Se puede volver a activar.'),
    ).toBeInTheDocument();
  });

  it('«Activar» es inmediato, sin confirmación, y el foco queda en el botón de estado', async () => {
    const user = userEvent.setup();
    mockGetPromotions.mockResolvedValue({
      data: [{ ...activePromotion, isActive: false }],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });

    render(<PromotionsManager canEdit />);

    expect(await (await promotionTable()).findByText('Inactiva')).toBeInTheDocument();
    mockGetPromotions.mockResolvedValue({
      data: [activePromotion],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });
    await user.click((await promotionTable()).getByRole('button', { name: /Activar promoción/i }));

    expect(mockSetPromotionActive).toHaveBeenCalledWith('promo-1', true);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(await screen.findByText('Promoción activada: Promo abril.')).toBeInTheDocument();
    await waitFor(() =>
      expect(document.activeElement).toHaveAttribute('data-offer-toggle', 'promo-1'),
    );
    expect(document.activeElement).toHaveTextContent('Desactivar');
  });

  it('si falla la desactivación, el diálogo lo dice sin mostrar el mensaje del servidor', async () => {
    const user = userEvent.setup();
    mockGetPromotions.mockResolvedValue({
      data: [activePromotion],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });
    mockSetPromotionActive.mockRejectedValueOnce(new Error('SQL secreto'));

    render(<PromotionsManager canEdit />);

    expect(await (await promotionTable()).findByText('Promo abril')).toBeInTheDocument();
    await user.click(
      (await promotionTable()).getByRole('button', { name: /Desactivar promoción/i }),
    );
    const confirmDialog = await screen.findByRole('alertdialog');
    await user.click(within(confirmDialog).getByRole('button', { name: 'Desactivar promoción' }));

    expect(
      await within(confirmDialog).findByText(
        'No pudimos desactivar la promoción. Inténtalo de nuevo.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/SQL secreto/)).not.toBeInTheDocument();
    expect((await promotionTable()).getAllByText('Promo abril').length).toBeGreaterThanOrEqual(1);
  });

  it('ofrece «Volver a cargar» cuando falla la carga inicial, sin el mensaje del servidor', async () => {
    const user = userEvent.setup();
    mockGetPromotions.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce({
      data: [samplePromotion],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });

    render(<PromotionsManager canEdit />);

    expect(await screen.findByText('No pudimos cargar los datos')).toBeInTheDocument();
    expect(screen.queryByText('network')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Volver a cargar' }));

    expect(await (await promotionTable()).findByText('Promo abril')).toBeInTheDocument();
  });

  it('con canEdit={false} muestra la vigencia derivada y ninguna acción', async () => {
    mockGetPromotions.mockResolvedValueOnce({
      data: [
        activePromotion,
        { ...activePromotion, id: 'promo-2', name: 'Promo inactiva', isActive: false },
      ],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 2 },
    });

    render(<PromotionsManager canEdit={false} />);

    expect(await screen.findByRole('columnheader', { name: 'Vigencia' })).toBeInTheDocument();
    expect((await promotionTable()).getByText('Vigente')).toBeInTheDocument();
    expect((await promotionTable()).getByText('Inactiva')).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Estado' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Desactivar|Activar/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Acciones' })).not.toBeInTheDocument();
  });

  it('la tabla muestra Promoción, Beneficio, Uso, Vigencia y Acciones, con el código bajo el nombre', async () => {
    mockGetPromotions.mockResolvedValueOnce({
      data: [activePromotion],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });

    render(<PromotionsManager canEdit />);

    await screen.findByRole('columnheader', { name: 'Beneficio' });
    const names = screen.getAllByRole('columnheader').map((header) => header.textContent);
    expect(names).toEqual(['Promoción', 'Beneficio', 'Uso', 'Vigencia', 'Acciones']);
    const table = await promotionTable();
    expect(table.getByText(activePromotion.code)).toBeInTheDocument();
  });

  it('uso con límite: barra con su texto; sin límite, «N usos, sin límite»', async () => {
    mockGetPromotions.mockResolvedValue({
      data: [
        { ...activePromotion, id: 'p-low', name: 'Poco uso', maxUses: 500, currentUses: 41 },
        { ...activePromotion, id: 'p-free', name: 'Sin tope', maxUses: null, currentUses: 7 },
      ],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 2 },
    });

    render(<PromotionsManager canEdit />);

    const table = await promotionTable();
    expect(await table.findByText('41 de 500 usos')).toBeInTheDocument();
    const bar = table.getByLabelText('Uso de la promoción Poco uso');
    expect(bar).toHaveAttribute('aria-valuetext', '41 de 500 usos');
    expect(table.getByText('7 usos, sin límite')).toBeInTheDocument();
    expect(table.queryByText('Cerca del límite')).not.toBeInTheDocument();
  });

  it('«Cerca del límite» sale junto a la barra al 80 % o con 2 usos restantes, y no en otros casos', async () => {
    mockGetPromotions.mockResolvedValue({
      data: [
        { ...activePromotion, id: 'p-80', name: 'Al ochenta', maxUses: 100, currentUses: 80 },
        {
          ...activePromotion,
          id: 'p-79',
          name: 'Al setenta y nueve',
          maxUses: 100,
          currentUses: 79,
        },
        { ...activePromotion, id: 'p-2', name: 'Quedan dos', maxUses: 500, currentUses: 498 },
        {
          ...activePromotion,
          id: 'p-off',
          name: 'Inactiva casi llena',
          maxUses: 10,
          currentUses: 9,
          isActive: false,
        },
        { ...activePromotion, id: 'p-full', name: 'Agotada', maxUses: 10, currentUses: 10 },
      ],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 5 },
    });

    render(<PromotionsManager canEdit />);

    const table = await promotionTable();
    await table.findByText('Al ochenta');
    expect(table.getAllByText('Cerca del límite')).toHaveLength(2);
    expect(table.getByLabelText('Uso de la promoción Al ochenta')).toHaveAttribute(
      'aria-valuetext',
      '80 de 100 usos, cerca del límite',
    );
    expect(table.getByLabelText('Uso de la promoción Quedan dos')).toHaveAttribute(
      'aria-valuetext',
      '498 de 500 usos, cerca del límite',
    );
    expect(table.getByLabelText('Uso de la promoción Al setenta y nueve')).toHaveAttribute(
      'aria-valuetext',
      '79 de 100 usos',
    );
  });

  it('pide todos los estados por defecto; state y status llegan por la URL', async () => {
    mockSearchParams = new URLSearchParams('tab=promotions&state=active&status=expiring');
    mockGetPromotions.mockResolvedValue({
      data: [{ ...activePromotion, name: 'Promo por vencer', validTo: IN_DAYS(3) }],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });

    render(<PromotionsManager canEdit />);

    expect(await (await promotionTable()).findByText('Promo por vencer')).toBeInTheDocument();
    expect(mockGetPromotions.mock.calls[0]?.[0]).toMatchObject({
      offerState: 'active',
      offerStatus: 'expiring',
    });
    expect(screen.getByRole('button', { name: 'Activas', pressed: true })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'En riesgo', pressed: true })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Todas', pressed: false })).toBeInTheDocument();
    expect(await (await promotionTable()).findByText('Vence en 3 días')).toBeInTheDocument();
    expect(screen.queryByText('Filtro activo')).not.toBeInTheDocument();
  });

  it('pulsar «Inactivas» y «En riesgo» reescribe la URL', async () => {
    const user = userEvent.setup();
    render(<PromotionsManager canEdit />);
    await (await promotionTable()).findByText('Promo abril');
    expect(mockGetPromotions.mock.calls[0]?.[0]).toMatchObject({ offerState: 'all' });

    await user.click(screen.getByRole('button', { name: 'Inactivas' }));
    expect(mockReplace).toHaveBeenLastCalledWith(
      '/dashboard/commercial?tab=promotions&state=inactive',
      { scroll: false },
    );
    await user.click(screen.getByRole('button', { name: 'En riesgo' }));
    expect(mockReplace).toHaveBeenLastCalledWith(
      '/dashboard/commercial?tab=promotions&status=expiring',
      { scroll: false },
    );
  });

  it('solo «En riesgo» y sin resultados dice que ninguna promoción está por vencer', async () => {
    mockSearchParams = new URLSearchParams('tab=promotions&status=expiring');
    mockGetPromotions.mockResolvedValue({
      data: [],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 0 },
    });

    render(<PromotionsManager canEdit />);

    expect(
      await screen.findByText('Ninguna promoción está por vencer ni cerca de su límite de usos.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Quitar filtros' })).toBeInTheDocument();
  });

  it('«Inactivas» con «En riesgo» da «Sin resultados» y no cambia el estado', async () => {
    mockSearchParams = new URLSearchParams('tab=promotions&state=inactive&status=expiring');
    mockGetPromotions.mockResolvedValue({
      data: [],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 0 },
    });

    render(<PromotionsManager canEdit />);

    expect(await screen.findByText('Sin resultados')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Inactivas', pressed: true })).toBeInTheDocument();
    expect(mockReplace).not.toHaveBeenCalled();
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

  it('si la carga falla con «En riesgo», conserva el filtro y reintenta con él', async () => {
    mockSearchParams = new URLSearchParams('tab=promotions&status=expiring');
    mockGetPromotions.mockRejectedValueOnce(new Error('boom'));

    render(<PromotionsManager canEdit />);

    expect(await screen.findByText('No pudimos cargar los datos')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'En riesgo', pressed: true })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Volver a cargar' }));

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
