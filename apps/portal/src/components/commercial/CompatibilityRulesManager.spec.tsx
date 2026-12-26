import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { pressVeil } from '@/test-utils/layer-veil';
import { CompatibilityRulesManager } from './CompatibilityRulesManager';
import { EMPTY_LIST_META } from '@/lib/list-meta';

const getCompatibilityRulesMock = jest.fn();
const getPlansMock = jest.fn();
const getAdditionalProductsMock = jest.fn();

jest.mock('@/lib/api-client', () => {
  const actual = jest.requireActual('@/lib/api-client');
  return {
    ...actual,
    commercialApi: {
      ...actual.commercialApi,
      getCompatibilityRules: (...args: unknown[]) => getCompatibilityRulesMock(...args),
      getPlans: (...args: unknown[]) => getPlansMock(...args),
      getAdditionalProducts: (...args: unknown[]) => getAdditionalProductsMock(...args),
    },
  };
});

function buildRule(id: string) {
  return {
    id,
    tenantId: 'tenant-test',
    ruleType: 'REPLACES' as const,
    sourceItemId: 'source-item',
    targetItemId: 'target-item',
    isActive: true,
    effectiveFrom: null,
    note: 'Nota operativa de prueba',
    updatedAt: '2026-08-01T00:00:00.000Z',
    createdAt: '2026-08-01T00:00:00.000Z',
    sourceItem: { id: 'source-item', name: 'Equipo anterior' },
    targetItem: { id: 'target-item', name: 'Equipo sucesor' },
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
const ruleTable = async () =>
  within(await screen.findByRole('table', { name: 'Reglas de reemplazo' }));

describe('CompatibilityRulesManager', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    getCompatibilityRulesMock.mockResolvedValue({
      data: [buildRule('compatibility-1')],
      meta: buildMeta(2, 'cursor-2'),
    });
    getPlansMock.mockResolvedValue({ data: [], meta: buildMeta(0, null) });
    getAdditionalProductsMock.mockResolvedValue({ data: [], meta: buildMeta(0, null) });
  });

  it('realiza la primera carga y muestra la regla y el CTA de continuación', async () => {
    render(<CompatibilityRulesManager canEdit={false} />);

    expect(document.querySelector('[aria-busy="true"]')).toBeInTheDocument();
    expect(await (await ruleTable()).findByText('Equipo anterior')).toBeInTheDocument();
    expect((await ruleTable()).getByText('Equipo sucesor')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cargar más' })).toBeEnabled();
    expect(getCompatibilityRulesMock).toHaveBeenCalledWith({ limit: 20 });
  });

  it('muestra «Desde» con el día guardado, sin retroceder por la zona', async () => {
    getCompatibilityRulesMock.mockResolvedValue({
      data: [{ ...buildRule('compatibility-1'), effectiveFrom: '2026-12-01' }],
      meta: buildMeta(1, null),
    });
    render(<CompatibilityRulesManager canEdit={false} />);
    expect(await (await ruleTable()).findByText('1/12/2026')).toBeInTheDocument();
  });

  it('ejecuta Cargar más y omite el pie cuando ya no hay más resultados', async () => {
    const secondPage = { data: [buildRule('compatibility-2')], meta: buildMeta(2, null) };
    getCompatibilityRulesMock
      .mockResolvedValueOnce({
        data: [buildRule('compatibility-1')],
        meta: buildMeta(2, 'cursor-2'),
      })
      .mockResolvedValueOnce(secondPage);

    render(<CompatibilityRulesManager canEdit={false} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Cargar más' }));

    await waitFor(async () =>
      expect((await ruleTable()).getAllByText('Equipo anterior')).toHaveLength(2),
    );
    expect(screen.queryByRole('button', { name: 'Cargar más' })).not.toBeInTheDocument();
    expect(getCompatibilityRulesMock).toHaveBeenLastCalledWith({ limit: 20, cursor: 'cursor-2' });
  });

  describe('guarda del velo (§3.16, req. 5)', () => {
    async function openCreatePeek() {
      const user = userEvent.setup();
      render(<CompatibilityRulesManager canEdit />);
      await user.click(await screen.findByRole('button', { name: 'Nueva regla de reemplazo' }));
      await screen.findByRole('dialog', { name: 'Nueva regla de reemplazo' });
      return user;
    }

    it('sin cambios el velo cierra el panel', async () => {
      await openCreatePeek();
      pressVeil();
      await waitFor(() =>
        expect(
          screen.queryByRole('dialog', { name: 'Nueva regla de reemplazo' }),
        ).not.toBeInTheDocument(),
      );
    });

    it('con un campo tocado el velo no cierra el panel', async () => {
      const user = await openCreatePeek();
      await user.type(screen.getByLabelText(/Nota para el agente/), 'Migrado a la oferta nueva');
      pressVeil();
      expect(screen.getByRole('dialog', { name: 'Nueva regla de reemplazo' })).toBeInTheDocument();
    });
  });

  it('bajo 768 px de columna las tarjetas ofrecen las mismas acciones y nunca las dos vistas', async () => {
    render(<CompatibilityRulesManager canEdit />);
    const table = await screen.findByRole('table', { name: 'Reglas de reemplazo' });
    const list = screen.getByRole('list', { name: 'Reglas de reemplazo' });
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
