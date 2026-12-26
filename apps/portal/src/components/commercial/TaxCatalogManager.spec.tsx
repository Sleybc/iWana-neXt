import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { pressVeil } from '@/test-utils/layer-veil';
import { renderWithTooltips as render } from '@/test-utils/render-with-tooltips';
import { TaxCatalogManager } from './TaxCatalogManager';
import { EMPTY_LIST_META } from '@/lib/list-meta';
import * as settingsCache from '../settings/settings-cache';

const mockListTaxDefinitions = jest.fn();
const mockCreateTaxDefinition = jest.fn();
const mockUpdateTaxDefinition = jest.fn();
const mockDeleteTaxDefinition = jest.fn();

jest.mock('@/lib/api-client', () => ({
  ApiError: class ApiError extends Error {},
  COMMERCIAL_LIST_PAGE_SIZE: 20,
  commercialApi: {
    listTaxDefinitions: (...args: unknown[]) => mockListTaxDefinitions(...args),
    createTaxDefinition: (...args: unknown[]) => mockCreateTaxDefinition(...args),
    updateTaxDefinition: (...args: unknown[]) => mockUpdateTaxDefinition(...args),
    deleteTaxDefinition: (...args: unknown[]) => mockDeleteTaxDefinition(...args),
  },
}));

/** `DataList` duplica el listado bajo `md` (en jsdom las dos vistas están en el árbol): se consulta la tabla. */
const taxTable = async () =>
  within(await screen.findByRole('table', { name: 'Definiciones tributarias' }));

describe('TaxCatalogManager', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockListTaxDefinitions.mockResolvedValue({
      data: [
        {
          id: 'tax-custom-1',
          code: 'ICA_BOGOTA',
          name: 'ICA Bogotá',
          category: 'MUNICIPAL',
          jurisdictionLevel: 'MUNICIPAL',
          municipalityCode: null,
          baseRate: '11.0000',
          treatment: 'STANDARD',
          context: 'BOTH',
          origin: 'CUSTOM',
          isActive: true,
          notes: null,
        },
        {
          id: 'tax-system-1',
          code: 'IVA_19',
          name: 'IVA 19%',
          category: 'VAT',
          jurisdictionLevel: 'NATIONAL',
          municipalityCode: null,
          baseRate: '19.0000',
          treatment: 'STANDARD',
          context: 'BOTH',
          origin: 'SYSTEM',
          isActive: true,
          notes: null,
        },
      ],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 2 },
    });
    mockCreateTaxDefinition.mockResolvedValue(undefined);
    mockUpdateTaxDefinition.mockResolvedValue(undefined);
    mockDeleteTaxDefinition.mockResolvedValue(undefined);
  });

  it('muestra Editar y Eliminar en custom y system', async () => {
    render(<TaxCatalogManager canEdit canDelete />);

    await waitFor(() => {
      expect(mockListTaxDefinitions).toHaveBeenCalledWith(
        expect.objectContaining({ isActive: true, limit: 20 }),
      );
    });

    expect(
      await (
        await taxTable()
      ).findByRole('button', { name: 'Editar definición tributaria ICA Bogotá' }),
    ).toBeInTheDocument();
    expect(
      await (
        await taxTable()
      ).findByRole('button', { name: 'Editar definición tributaria IVA 19%' }),
    ).toBeInTheDocument();
    expect(
      (await taxTable()).getByRole('button', { name: 'Eliminar definición tributaria ICA Bogotá' }),
    ).toBeInTheDocument();
    expect(
      (await taxTable()).getByRole('button', { name: 'Eliminar definición tributaria IVA 19%' }),
    ).toBeInTheDocument();
    expect(screen.getByText('2 definiciones')).toBeInTheDocument();
  });

  it('ADR-064: concatena página con Cargar más', async () => {
    mockListTaxDefinitions
      .mockResolvedValueOnce({
        data: [
          {
            id: 'tax-1',
            code: 'ICA_BOGOTA',
            name: 'ICA Bogotá',
            category: 'MUNICIPAL',
            jurisdictionLevel: 'MUNICIPAL',
            municipalityCode: null,
            baseRate: '11.0000',
            treatment: 'STANDARD',
            context: 'BOTH',
            origin: 'CUSTOM',
            isActive: true,
            notes: null,
          },
        ],
        meta: { ...EMPTY_LIST_META, nextCursor: 'tax-cursor-2', total: 2 },
      })
      .mockResolvedValueOnce({
        data: [
          {
            id: 'tax-2',
            code: 'IVA_19',
            name: 'IVA 19%',
            category: 'VAT',
            jurisdictionLevel: 'NATIONAL',
            municipalityCode: null,
            baseRate: '19.0000',
            treatment: 'STANDARD',
            context: 'BOTH',
            origin: 'SYSTEM',
            isActive: true,
            notes: null,
          },
        ],
        meta: { ...EMPTY_LIST_META, nextCursor: null, total: 2 },
      });

    render(<TaxCatalogManager canEdit canDelete />);

    expect(await screen.findByText('1 de 2 definiciones')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Cargar más' }));

    await waitFor(() => {
      expect(
        mockListTaxDefinitions.mock.calls.some((call) => call[0]?.cursor === 'tax-cursor-2'),
      ).toBe(true);
    });
    expect(await (await taxTable()).findByText('IVA 19%')).toBeInTheDocument();
    expect(screen.getByText('2 definiciones')).toBeInTheDocument();
  });

  it('abre el diálogo de edición al pulsar Editar', async () => {
    render(<TaxCatalogManager canEdit canDelete />);

    await waitFor(() => {
      expect(mockListTaxDefinitions).toHaveBeenCalled();
    });

    fireEvent.click(
      await (
        await taxTable()
      ).findByRole('button', { name: 'Editar definición tributaria ICA Bogotá' }),
    );

    expect(await screen.findByText(/Modifica los campos editables de/i)).toBeInTheDocument();
    expect(screen.getByDisplayValue('ICA Bogotá')).toBeInTheDocument();
  });
  it('F-11: editar y eliminar dependen de claves distintas', async () => {
    const { unmount } = render(<TaxCatalogManager canEdit canDelete={false} />);
    expect(
      await (
        await taxTable()
      ).findByRole('button', { name: 'Editar definición tributaria ICA Bogotá' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Eliminar definición tributaria/ }),
    ).not.toBeInTheDocument();
    unmount();

    render(<TaxCatalogManager canEdit={false} canDelete />);
    expect(
      await (
        await taxTable()
      ).findByRole('button', { name: 'Eliminar definición tributaria ICA Bogotá' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Editar definición tributaria/ }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Nueva definición' })).not.toBeInTheDocument();
  });

  it('al eliminar invalida lo que el inicio tiene de impuestos', async () => {
    const invalidate = jest.spyOn(settingsCache, 'invalidateSettingsSource').mockClear();
    render(<TaxCatalogManager canEdit canDelete />);
    fireEvent.click(
      await (
        await taxTable()
      ).findByRole('button', { name: 'Eliminar definición tributaria ICA Bogotá' }),
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Eliminar' }));

    await waitFor(() => expect(invalidate).toHaveBeenCalledWith('taxes'));
  });

  it('F-11: sin ninguna de las dos claves no hay columna de acciones', async () => {
    render(<TaxCatalogManager canEdit={false} canDelete={false} />);
    expect(await (await taxTable()).findByText('ICA Bogotá')).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Acciones' })).not.toBeInTheDocument();
  });

  describe('guarda del velo (§3.16, req. 5)', () => {
    async function openEditPeek() {
      const user = userEvent.setup();
      render(<TaxCatalogManager canEdit canDelete />);
      await user.click(
        await (
          await taxTable()
        ).findByRole('button', {
          name: 'Editar definición tributaria ICA Bogotá',
        }),
      );
      await screen.findByRole('dialog', { name: 'Editar definición tributaria' });
      return user;
    }

    it('sin cambios el velo cierra el panel', async () => {
      await openEditPeek();
      pressVeil();
      await waitFor(() =>
        expect(
          screen.queryByRole('dialog', { name: 'Editar definición tributaria' }),
        ).not.toBeInTheDocument(),
      );
    });

    it('con un campo tocado el velo no cierra el panel', async () => {
      const user = await openEditPeek();
      await user.type(screen.getByDisplayValue('ICA Bogotá'), ' centro');
      pressVeil();
      expect(
        screen.getByRole('dialog', { name: 'Editar definición tributaria' }),
      ).toBeInTheDocument();
    });
  });

  it('bajo 896 px de columna las tarjetas ofrecen las mismas acciones y nunca las dos vistas', async () => {
    render(<TaxCatalogManager canEdit canDelete />);
    const table = await screen.findByRole('table', { name: 'Definiciones tributarias' });
    const list = screen.getByRole('list', { name: 'Definiciones tributarias' });
    const actions = (view: HTMLElement) =>
      within(view)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label') ?? button.textContent)
        .sort();

    expect(actions(table).length).toBeGreaterThan(0);
    expect(actions(list)).toEqual(actions(table));
    // Cortes complementarios: `hidden` saca del árbol de accesibilidad la vista que no toca.
    expect(table.parentElement).toHaveClass('@max-4xl/settings:hidden');
    expect(list.parentElement).toHaveClass('md:block', '@4xl/settings:hidden');
    expect(list.parentElement).not.toHaveClass('md:hidden');
  });
});
