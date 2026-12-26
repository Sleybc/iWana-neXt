import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { pressVeil } from '@/test-utils/layer-veil';
import { renderWithTooltips as render } from '@/test-utils/render-with-tooltips';
import { TaxApplicationRulesManager } from './TaxApplicationRulesManager';
import { EMPTY_LIST_META } from '@/lib/list-meta';

const listApplicationsMock = jest.fn();
const getTaxRulesMock = jest.fn();
const listTaxDefinitionsMock = jest.fn();
const createTaxRuleMock = jest.fn();
const createTaxRuleApplicationMock = jest.fn();

jest.mock('@/lib/api-client', () => {
  const actual = jest.requireActual('@/lib/api-client');
  return {
    ...actual,
    commercialApi: {
      ...actual.commercialApi,
      listTaxRuleApplications: (...args: unknown[]) => listApplicationsMock(...args),
      getTaxRules: (...args: unknown[]) => getTaxRulesMock(...args),
      listTaxDefinitions: (...args: unknown[]) => listTaxDefinitionsMock(...args),
      createTaxRule: (...args: unknown[]) => createTaxRuleMock(...args),
      createTaxRuleApplication: (...args: unknown[]) => createTaxRuleApplicationMock(...args),
    },
  };
});

function buildApplication(id: string) {
  return {
    id,
    tenantId: 'tenant-test',
    taxRuleId: 'rule-iva',
    taxDefinitionId: 'definition-iva',
    treatment: 'STANDARD' as const,
    rateOverride: null,
    priority: 1,
    isActive: true,
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
  };
}

function buildMeta(total: number, nextCursor: string | null) {
  return {
    ...EMPTY_LIST_META,
    total,
    nextCursor,
    mode: 'cursor' as const,
    capabilities: { randomAccess: false, sortableFields: [] },
  };
}

/** `DataList` duplica el listado bajo `md` (en jsdom las dos vistas están en el árbol): se consulta la tabla. */
const applicationTable = async () =>
  within(await screen.findByRole('table', { name: 'Vinculaciones de impuestos' }));

describe('TaxApplicationRulesManager', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    listApplicationsMock.mockResolvedValue({
      data: [buildApplication('application-1')],
      meta: buildMeta(2, 'cursor-2'),
    });
    getTaxRulesMock.mockResolvedValue({
      data: [
        {
          id: 'rule-iva',
          taxType: 'IVA',
          ratePercentage: '19.00',
          stratumFrom: null,
          stratumTo: null,
          customerSegment: null,
          isActive: true,
        },
      ],
      meta: buildMeta(1, null),
    });
    listTaxDefinitionsMock.mockResolvedValue({
      data: [{ id: 'definition-iva', name: 'IVA general', code: 'IVA-19' }],
      meta: buildMeta(1, null),
    });
  });

  it('realiza la primera carga y muestra el registro y su meta de continuación', async () => {
    render(<TaxApplicationRulesManager canEdit={false} />);

    expect(document.querySelector('[aria-busy="true"]')).toBeInTheDocument();
    expect(await (await applicationTable()).findByText('IVA · 19,00%')).toBeInTheDocument();
    expect((await applicationTable()).getByText('IVA general')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cargar más' })).toBeEnabled();
    expect(listApplicationsMock).toHaveBeenCalledWith({ limit: 20 });
  });

  it('muestra el segmento Gobierno sin enum crudo', async () => {
    getTaxRulesMock.mockResolvedValue({
      data: [
        {
          id: 'rule-iva',
          taxType: 'IVA',
          ratePercentage: '19.00',
          stratumFrom: null,
          stratumTo: null,
          customerSegment: 'GOVERNMENT',
          isActive: true,
        },
      ],
      meta: buildMeta(1, null),
    });

    render(<TaxApplicationRulesManager canEdit={false} />);

    expect(
      await (await applicationTable()).findByText('IVA · 19,00% · Gobierno'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/GOVERNMENT/)).not.toBeInTheDocument();
  });

  it('ejecuta Cargar más y conserva el estado disabled mientras llega la segunda página', async () => {
    const secondPage = {
      data: [buildApplication('application-2')],
      meta: buildMeta(2, null),
    };
    let releaseSecondPage: (value: typeof secondPage) => void = () => undefined;
    const pendingSecondPage = new Promise<typeof secondPage>((resolve) => {
      releaseSecondPage = resolve;
    });
    listApplicationsMock
      .mockResolvedValueOnce({
        data: [buildApplication('application-1')],
        meta: buildMeta(2, 'cursor-2'),
      })
      .mockImplementationOnce(() => pendingSecondPage);

    render(<TaxApplicationRulesManager canEdit={false} />);
    const loadMore = await screen.findByRole('button', { name: 'Cargar más' });
    fireEvent.click(loadMore);

    expect(screen.getByRole('button', { name: 'Cargar más' })).toBeDisabled();
    releaseSecondPage(secondPage);

    await waitFor(async () =>
      expect((await applicationTable()).getAllByText('IVA · 19,00%')).toHaveLength(2),
    );
    expect(screen.queryByRole('button', { name: 'Cargar más' })).not.toBeInTheDocument();
    expect(listApplicationsMock).toHaveBeenLastCalledWith({ limit: 20, cursor: 'cursor-2' });
  });

  describe('guarda del velo (§3.16, req. 5)', () => {
    async function openCreatePeek() {
      const user = userEvent.setup();
      render(<TaxApplicationRulesManager canEdit />);
      await user.click(await screen.findByRole('button', { name: 'Nueva vinculación' }));
      await screen.findByRole('dialog', { name: 'Vincular regla' });
      return user;
    }

    it('sin cambios el velo cierra el panel', async () => {
      await openCreatePeek();
      pressVeil();
      await waitFor(() =>
        expect(screen.queryByRole('dialog', { name: 'Vincular regla' })).not.toBeInTheDocument(),
      );
    });

    it('con un campo tocado el velo no cierra el panel', async () => {
      const user = await openCreatePeek();
      await user.type(screen.getByLabelText('Prioridad'), '2');
      pressVeil();
      expect(screen.getByRole('dialog', { name: 'Vincular regla' })).toBeInTheDocument();
    });
  });

  describe('tasa de la regla nueva', () => {
    // `Select` es un combobox propio: se abre y se elige la opción por su nombre.
    async function choose(
      user: ReturnType<typeof userEvent.setup>,
      combobox: HTMLElement,
      option: string | RegExp,
    ) {
      await user.click(combobox);
      await user.click(await screen.findByRole('option', { name: option }));
    }

    async function openGuided() {
      const user = userEvent.setup();
      render(<TaxApplicationRulesManager canEdit />);
      await user.click(await screen.findByRole('button', { name: 'Nueva vinculación' }));
      await user.click(await screen.findByRole('button', { name: 'Crear regla nueva y vincular' }));
      await choose(user, await screen.findByLabelText(/Definición/), /IVA general/);
      return user;
    }
    // En modo guiado hay dos «Tasa (%)»: la primera es la de la regla nueva.
    const rateField = () => screen.getAllByLabelText(/Tasa \(%\)/)[0] as HTMLInputElement;
    const typeSelect = () => screen.getByLabelText(/Tipo de tributo/);
    const submit = () => screen.getByRole('button', { name: 'Crear y vincular' });

    beforeEach(() => {
      createTaxRuleMock.mockResolvedValue({ id: 'rule-new' });
      createTaxRuleApplicationMock.mockResolvedValue({});
    });

    it('IVA propone 19.00 sin placeholder y lo envía', async () => {
      const user = await openGuided();
      expect(rateField()).toHaveValue('19.00');
      expect(rateField()).not.toHaveAttribute('placeholder');
      await user.click(submit());
      await waitFor(() =>
        expect(createTaxRuleMock).toHaveBeenCalledWith(
          expect.objectContaining({ taxType: 'IVA', ratePercentage: '19.00' }),
        ),
      );
    });

    it('Retención e ICA empiezan con la tasa vacía y IVA → ICA no arrastra 19.00', async () => {
      const user = await openGuided();
      await choose(user, typeSelect(), 'Retención');
      expect(rateField()).toHaveValue('');
      await choose(user, typeSelect(), 'ICA');
      expect(rateField()).toHaveValue('');
      await choose(user, typeSelect(), 'IVA');
      expect(rateField()).toHaveValue('19.00');
    });

    it('un valor escrito se conserva al cambiar de tipo, incluso 19.00', async () => {
      const user = await openGuided();
      await choose(user, typeSelect(), 'ICA');
      await user.type(rateField(), '19.00');
      await choose(user, typeSelect(), 'Retención');
      expect(rateField()).toHaveValue('19.00');
      await user.clear(rateField());
      await choose(user, typeSelect(), 'IVA');
      expect(rateField()).toHaveValue('');
    });

    it('cambiar el tipo quita el error de la tasa vacía', async () => {
      const user = await openGuided();
      await choose(user, typeSelect(), 'ICA');
      await user.click(submit());
      expect(await screen.findByText('Escribe la tasa de la regla.')).toBeInTheDocument();

      await choose(user, typeSelect(), 'IVA');
      expect(rateField()).toHaveValue('19.00');
      expect(screen.queryByText('Escribe la tasa de la regla.')).not.toBeInTheDocument();
      expect(rateField()).toBeValid();
    });

    it('con la tasa vacía explica en el campo, enfoca y no envía; al corregir envía', async () => {
      const user = await openGuided();
      await choose(user, typeSelect(), 'ICA');
      expect(submit()).toBeEnabled();
      await user.type(rateField(), '   ');
      await user.click(submit());

      expect(await screen.findByText('Escribe la tasa de la regla.')).toBeInTheDocument();
      expect(rateField()).toHaveFocus();
      expect(rateField()).toBeInvalid();
      expect(createTaxRuleMock).not.toHaveBeenCalled();
      expect(createTaxRuleApplicationMock).not.toHaveBeenCalled();

      await user.clear(rateField());
      await user.type(rateField(), '0.96');
      expect(screen.queryByText('Escribe la tasa de la regla.')).not.toBeInTheDocument();
      await user.click(submit());
      await waitFor(() =>
        expect(createTaxRuleMock).toHaveBeenCalledWith(
          expect.objectContaining({ taxType: 'ICA', ratePercentage: '0.96' }),
        ),
      );
      expect(createTaxRuleApplicationMock).toHaveBeenCalledWith(
        expect.objectContaining({ taxRuleId: 'rule-new', taxDefinitionId: 'definition-iva' }),
      );
    });
  });

  it('bajo 768 px de columna las tarjetas ofrecen las mismas acciones y nunca las dos vistas', async () => {
    render(<TaxApplicationRulesManager canEdit />);
    const table = await screen.findByRole('table', { name: 'Vinculaciones de impuestos' });
    const list = screen.getByRole('list', { name: 'Vinculaciones de impuestos' });
    const actions = (view: HTMLElement) =>
      within(view)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label') ?? button.textContent)
        .sort();

    expect(actions(table).length).toBeGreaterThan(0);
    expect(actions(list)).toEqual(actions(table));
    // Cortes complementarios: `hidden` saca del árbol de accesibilidad la vista que no toca.
    expect(table.parentElement).toHaveClass('@max-3xl/settings:hidden');
    expect(list.parentElement).toHaveClass('md:block', '@3xl/settings:hidden');
    expect(list.parentElement).not.toHaveClass('md:hidden');
  });
});
