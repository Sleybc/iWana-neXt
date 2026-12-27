import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AccessPermissionKey, UserRole } from '@iwana/shared';
import { AssuranceDashboard } from './AssuranceDashboard';
import { assuranceApi } from '@/lib/api-client';
import { setTestCompanyTimeZone } from '@/components/shared/company-zone.test-double';
import { formatInstantTime } from '@/lib/agenda-time';

const mockHasPermission = jest.fn().mockReturnValue(true);
const mockUser: { id: string; role: UserRole; tenantId: string; displayName?: string } = {
  id: 'user-1',
  role: UserRole.ADMIN,
  tenantId: 'tenant-1',
};
const mockAuth = { user: mockUser, isLoading: false };
const mockPermissions = { hasPermission: mockHasPermission };

jest.mock('@/components/shared/company-zone', () =>
  require('@/components/shared/company-zone.test-double').companyZoneDouble(),
);
jest.mock('@/components/auth/AuthProvider', () => ({ useAuth: () => mockAuth }));
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => mockPermissions,
}));
jest.mock('@/lib/api-client', () => {
  class MockApiError extends Error {
    status = 500;
  }
  return { ApiError: MockApiError, assuranceApi: { dashboard: { getSummary: jest.fn() } } };
});

const getSummary = assuranceApi.dashboard.getSummary as jest.Mock;

const SUMMARY = {
  openCount: 10,
  assignedCount: 20,
  inProgressCount: 12,
  atRiskCount: 3,
  breachedCount: 4,
  resolvedTodayCount: 7,
  breachedBreakdown: { active: 3, finished: 1 },
  dueSoonBreakdown: { firstResponse: 1, resolution: 2 },
  resolvedByDay: [
    { date: '2026-12-18', count: 2 },
    { date: '2026-12-19', count: 0 },
    { date: '2026-12-20', count: 0 },
    { date: '2026-12-21', count: 5 },
    { date: '2026-12-22', count: 3 },
    { date: '2026-12-23', count: 4 },
    { date: '2026-12-24', count: 7 },
  ],
  fieldServicePendingCount: 2,
  byPriority: { CRITICAL: 1, URGENT: 2, HIGH: 5, NORMAL: 30, LOW: 4 },
  byType: {},
  byQueue: {},
  byWorkQueue: {
    mine: 5,
    dueSoon: 3,
    waitingCustomer: 0,
    fieldService: 2,
    unassigned: 6,
    breached: 4,
    all: 42,
  },
};

/** La tarjeta (enlace o `article`) que lleva ese rótulo. */
function cardOf(group: HTMLElement, label: string): HTMLElement {
  return within(group).getByText(label, { selector: 'span.text-sm' }).closest('a, article')!;
}

async function findGroup(): Promise<HTMLElement> {
  const group = await screen.findByRole('group', { name: 'Indicadores de Mesa de ayuda' });
  await waitFor(() => expect(group.querySelector('[aria-busy="true"]')).toBeNull());
  return group;
}

const chartNames = (group: HTMLElement) =>
  within(group)
    .queryAllByRole('img')
    .map((chart) => chart.getAttribute('aria-label'));

const seriesOf = (card: HTMLElement) =>
  Array.from(card.querySelectorAll('[data-series]')).map((segment) =>
    segment.getAttribute('data-series'),
  );

beforeEach(() => {
  jest.clearAllMocks();
  mockHasPermission.mockReturnValue(true);
  mockAuth.user = mockUser;
  getSummary.mockResolvedValue(SUMMARY);
});

describe('AssuranceDashboard · identidad de la sesión', () => {
  it('al llegar el nombre de la misma persona no vuelve a pedir ni pierde el foco', async () => {
    const { rerender } = render(<AssuranceDashboard />);
    const group = await findGroup();
    const link = cardOf(group, 'Abiertos');
    link.focus();

    mockAuth.user = { ...mockUser, displayName: 'Persona de prueba' };
    rerender(<AssuranceDashboard />);

    expect(getSummary).toHaveBeenCalledTimes(1);
    expect(cardOf(group, 'Abiertos')).toBe(link);
    expect(link).toHaveFocus();
  });

  it('con otra persona vuelve a pedir el resumen', async () => {
    const { rerender } = render(<AssuranceDashboard />);
    await findGroup();

    mockAuth.user = { ...mockUser, id: 'user-2' };
    rerender(<AssuranceDashboard />);

    await waitFor(() => expect(getSummary).toHaveBeenCalledTimes(2));
    await findGroup();
  });

  it('si había fallado, al recuperar la sesión la misma persona vuelve a pedir', async () => {
    getSummary.mockRejectedValueOnce(new Error('x'));
    const { rerender } = render(<AssuranceDashboard />);
    expect(
      (await screen.findAllByRole('button', { name: 'Volver a cargar' })).length,
    ).toBeGreaterThan(0);

    mockAuth.user = { ...mockUser };
    rerender(<AssuranceDashboard />);

    await waitFor(() => expect(getSummary).toHaveBeenCalledTimes(2));
    const group = await findGroup();
    await waitFor(() => expect(within(group).getByText('42')).toBeInTheDocument());
  });
});

describe('AssuranceDashboard · tablero de Mesa de ayuda (contrato §3.36)', () => {
  it('muestra los cuatro indicadores con las cifras del resumen', async () => {
    render(<AssuranceDashboard />);
    const group = await screen.findByRole('group', { name: 'Indicadores de Mesa de ayuda' });
    await waitFor(() => expect(within(group).getByText('42')).toBeInTheDocument());
    // La cifra va junto a su rótulo: las líneas y el panel repiten números.
    const cards: Array<[string, string]> = [
      ['Abiertos', '42'],
      ['Vencidos', '4'],
      ['Por vencer', '3'],
      ['Resueltos hoy', '7'],
    ];
    for (const [label, value] of cards) {
      expect(cardOf(group, label).querySelector('.text-kpi')).toHaveTextContent(
        new RegExp(`^${value}$`),
      );
    }
  });

  it('lista las prioridades de la más alta a la más baja, sin enums crudos', async () => {
    render(<AssuranceDashboard />);
    const bar = await screen.findByRole('img', { name: /^Casos abiertos por prioridad:/ });
    const legend = bar.parentElement as HTMLElement;
    const labels = Array.from(legend.querySelectorAll('dt')).map((item) => item.textContent ?? '');
    expect(labels[0]).toContain('Crítica');
    expect(labels[labels.length - 1]).toContain('Baja');
    expect(legend).not.toHaveTextContent(/CRITICAL|URGENT|NORMAL/);
  });

  it('prioridades: 5 segmentos con su serie y 5 filas de leyenda con su valor', async () => {
    render(<AssuranceDashboard />);
    const bar = await screen.findByRole('img', { name: /^Casos abiertos por prioridad:/ });
    const series = Array.from(bar.querySelectorAll('[data-series]')).map((segment) =>
      segment.getAttribute('data-series'),
    );
    // Los pares del mismo color se separan por la forma (gap) y por la leyenda, no por el color.
    expect(series).toEqual(['chart-1', 'chart-1', 'chart-3', 'chart-3', 'chart-4']);
    const rows = Array.from((bar.parentElement as HTMLElement).querySelectorAll('dl > div')).map(
      (row) => [row.querySelector('dt')?.textContent, row.querySelector('dd')?.textContent],
    );
    expect(rows).toEqual([
      ['Crítica', '1'],
      ['Urgente', '2'],
      ['Alta', '5'],
      ['Normal', '30'],
      ['Baja', '4'],
    ]);
  });

  describe('guarda de prioridades en 0 (§3.36)', () => {
    const barOf = async (byPriority: Record<string, number>) => {
      getSummary.mockResolvedValue({ ...SUMMARY, byPriority });
      render(<AssuranceDashboard />);
      return screen.findByRole('img', { name: /^Casos abiertos por prioridad:/ });
    };
    const legendRows = (bar: HTMLElement) =>
      Array.from((bar.parentElement as HTMLElement).querySelectorAll('dl > div')).map((row) => [
        row.querySelector('dt')?.textContent,
        row.querySelector('dd')?.textContent,
      ]);

    it('Alta y Normal en 0: Urgente y Baja no quedan contiguos, un espaciador los separa', async () => {
      const bar = await barOf({ CRITICAL: 1, URGENT: 2, HIGH: 0, NORMAL: 0, LOW: 4 });
      const kinds = Array.from(bar.children).map(
        (child) => child.getAttribute('data-series') ?? 'spacer',
      );
      expect(kinds).toEqual(['chart-1', 'chart-1', 'spacer', 'spacer', 'chart-4']);
      expect(bar.querySelector('[data-spacer]')).toHaveAttribute('aria-hidden', 'true');
      expect(bar).toHaveAccessibleName(
        'Casos abiertos por prioridad: Crítica 1, Urgente 2, Baja 4',
      );
      expect(legendRows(bar)).toEqual([
        ['Crítica', '1'],
        ['Urgente', '2'],
        ['Alta', '0'],
        ['Normal', '0'],
        ['Baja', '4'],
      ]);
    });

    it('un solo tramo con valor: los otros cuatro son espaciadores y la leyenda lista las cinco', async () => {
      const bar = await barOf({ CRITICAL: 0, URGENT: 0, HIGH: 7, NORMAL: 0, LOW: 0 });
      expect(bar.querySelectorAll('[data-spacer]')).toHaveLength(4);
      expect(legendRows(bar)).toEqual([
        ['Crítica', '0'],
        ['Urgente', '0'],
        ['Alta', '7'],
        ['Normal', '0'],
        ['Baja', '0'],
      ]);
    });

    it('todo en 0: muestra el estado vacío y no pinta la franja', async () => {
      getSummary.mockResolvedValue({
        ...SUMMARY,
        byPriority: { CRITICAL: 0, URGENT: 0, HIGH: 0, NORMAL: 0, LOW: 0 },
      });
      render(<AssuranceDashboard />);
      expect(await screen.findByText('No hay casos abiertos')).toBeInTheDocument();
      expect(screen.queryByRole('img', { name: /^Casos abiertos por prioridad:/ })).toBeNull();
    });
  });

  it('el panel «Abiertos» reparte por estado, con leyenda y «En espera» calculado, y por prioridad', async () => {
    getSummary.mockResolvedValue({ ...SUMMARY, openCount: 5 });
    render(<AssuranceDashboard />);
    expect(
      await screen.findByRole('heading', { level: 3, name: 'Por estado' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Abiertos' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Por prioridad' })).toBeInTheDocument();
    const bar = screen.getByRole('img', { name: /^Casos abiertos por estado:/ });
    expect(seriesOf(bar)).toEqual(['chart-1', 'chart-3', 'chart-1-alt', 'chart-4-strong']);
    expect(
      Array.from((bar.parentElement as HTMLElement).querySelectorAll('dl > div')).map((row) => [
        row.querySelector('dt')?.textContent,
        row.querySelector('dd')?.textContent,
      ]),
    ).toEqual([
      ['Abierto', '5'],
      ['Asignado', '20'],
      ['En progreso', '12'],
      ['En espera', '5'],
    ]);
  });

  it('el panel lista siempre los cuatro estados, también en 0, con su nombre completo', async () => {
    getSummary.mockResolvedValue({
      ...SUMMARY,
      openCount: 0,
      assignedCount: 0,
      byWorkQueue: { ...SUMMARY.byWorkQueue, all: SUMMARY.inProgressCount },
    });
    render(<AssuranceDashboard />);
    const bar = await screen.findByRole('img', { name: /^Casos abiertos por estado:/ });
    const rows = Array.from((bar.parentElement as HTMLElement).querySelectorAll('dl > div'));
    expect(
      rows.map((row) => [
        row.querySelector('dt')?.getAttribute('title'),
        row.querySelector('dd')?.textContent,
      ]),
    ).toEqual([
      ['Abierto', '0'],
      ['Asignado', '0'],
      ['En progreso', '12'],
      ['En espera', '0'],
    ]);
  });

  it('desde 1.000, tarjetas y asuntos llevan separador de miles', async () => {
    getSummary.mockResolvedValue({
      ...SUMMARY,
      inProgressCount: 1200,
      breachedCount: 10348,
      breachedBreakdown: { active: 10000, finished: 348 },
      dueSoonBreakdown: { firstResponse: 1500, resolution: 1 },
      byWorkQueue: { ...SUMMARY.byWorkQueue, all: 2000, breached: 10348 },
    });
    render(<AssuranceDashboard />);
    for (const text of [
      '2.000',
      '10.348',
      '1.200 en progreso',
      '10.000 sin resolver',
      '1.500 de 1.ª respuesta',
      '10.348 casos con el plazo vencido',
    ]) {
      expect(await screen.findByText(text)).toBeInTheDocument();
    }
  });

  it('sin byWorkQueue en el resumen no falla: «Requiere atención» queda en su estado vacío', async () => {
    const { byWorkQueue: _omitido, ...sinColas } = SUMMARY;
    getSummary.mockResolvedValue(sinColas);
    render(<AssuranceDashboard />);
    expect(await screen.findByText('Todo al día')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /casos sin asignar/ })).toBeNull();
    // Sin la cola «Todos» no se puede calcular «En espera»: solo queda el reparto por prioridad.
    expect(screen.queryByRole('heading', { name: 'Por estado' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Por prioridad' })).toBeInTheDocument();
  });

  it('v2.41 §3.41.12: «Ver todos los casos» va en las acciones del encabezado y no dentro de la descripción', async () => {
    render(<AssuranceDashboard />);
    const link = await screen.findByRole('link', { name: 'Ver todos los casos' });
    const header = link.closest('header');
    expect(header).not.toBeNull();
    expect(header?.querySelector('p')?.contains(link)).toBe(false);
    expect(header?.querySelector('p')).toHaveTextContent('Casos del equipo · Situación de hoy');
    expect(link).toHaveAttribute('href', '/dashboard/assurance?queue=all');
  });

  it('«Requiere atención» lleva cada asunto a la bandeja ya filtrada y omite los de cero', async () => {
    render(<AssuranceDashboard />);
    const overdue = await screen.findByRole('link', {
      name: 'Ver casos: 4 casos con el plazo vencido',
    });
    expect(overdue).toHaveAttribute('href', '/dashboard/assurance?queue=breached');
    expect(screen.getByRole('link', { name: 'Asignar: 6 casos sin asignar' })).toHaveAttribute(
      'href',
      '/dashboard/assurance?queue=unassigned',
    );
    expect(screen.queryByRole('link', { name: /espera del cliente/i })).toBeNull();
    expect(screen.getByRole('link', { name: 'Ver todos los casos' })).toHaveAttribute(
      'href',
      '/dashboard/assurance?queue=all',
    );
  });

  it('error: ofrece volver a cargar y recupera el tablero', async () => {
    getSummary.mockRejectedValueOnce(new Error('falla'));
    const user = userEvent.setup();
    render(<AssuranceDashboard />);
    const retry = await screen.findAllByRole('button', { name: /Volver a cargar/ });
    expect(retry.length).toBeGreaterThan(0);
    await user.click(retry[0] as HTMLElement);
    expect(await screen.findByRole('heading', { name: 'Por prioridad' })).toBeInTheDocument();
    await waitFor(() => expect(getSummary).toHaveBeenCalledTimes(2));
  });

  it('sin el permiso del tablero no pide el resumen y explica el acceso', () => {
    mockHasPermission.mockImplementation(
      (key: string) => key !== AccessPermissionKey.ASSURANCE_DASHBOARD_READ,
    );
    render(<AssuranceDashboard />);
    expect(screen.getByText('No tienes acceso a esta vista')).toBeInTheDocument();
    expect(getSummary).not.toHaveBeenCalled();
  });
});

describe('AssuranceDashboard · tarjetas de indicador (contrato §3.36, v2.61)', () => {
  it('tres tarjetas enlazan a su cola, con el destino, la cifra y el reparto en el nombre', async () => {
    getSummary.mockResolvedValue({ ...SUMMARY, openCount: 5 });
    render(<AssuranceDashboard />);
    const group = await findGroup();

    const links: Array<[RegExp, string, string]> = [
      [
        /^Ver en la cola Todos:.*Abiertos.*42.*12 en progreso.*Abiertos por estado: Abierto 5, Asignado 20, En progreso 12, En espera 5$/,
        'all',
        'Abiertos',
      ],
      [
        /^Ver en la cola Vencidos:.*Vencidos.*4.*3 sin resolver.*Vencidos por situación: Sin resolver 3, Finalizados 1$/,
        'breached',
        'Vencidos',
      ],
      [
        /^Ver en la cola Por vencer:.*Por vencer.*3.*1 de 1\.ª respuesta.*Por vencer según el plazo: 1\.ª respuesta 1, Solución 2$/,
        'dueSoon',
        'Por vencer',
      ],
    ];
    for (const [name, queue, label] of links) {
      const link = within(group).getByRole('link', { name });
      expect(link).toHaveAttribute('href', `/dashboard/assurance?queue=${queue}`);
      expect(link).toBe(cardOf(group, label));
      expect(link.querySelector('a, button, [tabindex]')).toBeNull();
    }
    expect(within(group).getAllByRole('link')).toHaveLength(3);
    expect(cardOf(group, 'Resueltos hoy').tagName).toBe('ARTICLE');
    for (const label of ['Abiertos', 'Vencidos', 'Por vencer', 'Resueltos hoy']) {
      expect(cardOf(group, label)).toHaveClass('min-h-30.5');
    }
    expect(cardOf(group, 'Resueltos hoy')).toHaveTextContent('Desde las 00:00');
  });

  it('cada franja va sin leyenda, con los colores del contrato; «Resueltos hoy» son 7 barras', async () => {
    getSummary.mockResolvedValue({ ...SUMMARY, openCount: 5 });
    render(<AssuranceDashboard />);
    const group = await findGroup();

    expect(seriesOf(cardOf(group, 'Abiertos'))).toEqual([
      'chart-1',
      'chart-3',
      'chart-1-alt',
      'chart-4-strong',
    ]);
    expect(seriesOf(cardOf(group, 'Vencidos'))).toEqual(['chart-1', 'chart-3']);
    expect(seriesOf(cardOf(group, 'Por vencer'))).toEqual(['chart-1', 'chart-3']);
    expect(cardOf(group, 'Resueltos hoy').querySelectorAll('[data-day]')).toHaveLength(7);
    expect(group.querySelector('[data-legend-item], dl')).toBeNull();
  });

  it('rotula cada día en fecha local y el último como «hoy»', async () => {
    render(<AssuranceDashboard />);
    const group = await findGroup();
    expect(
      within(group).getByRole('img', { name: /^Resueltos en los últimos 7 días:/ }),
    ).toHaveAccessibleName(
      'Resueltos en los últimos 7 días: vie 18 2, sáb 19 0, dom 20 0, lun 21 5, mar 22 3, mié 23 4, hoy 7',
    );
  });

  it('sin permiso de lectura de todos los casos ninguna tarjeta enlaza', async () => {
    mockHasPermission.mockImplementation(
      (key: string) => key !== AccessPermissionKey.ASSURANCE_TICKETS_READ,
    );
    render(<AssuranceDashboard />);
    const group = await findGroup();
    expect(within(group).queryByRole('link')).toBeNull();
    expect(within(group).queryByText(/Ver en la cola/)).toBeNull();
    expect(chartNames(group)).toHaveLength(4);
  });

  it('cargando no enlaza y el esqueleto reserva el hueco de la gráfica', () => {
    getSummary.mockReturnValue(new Promise(() => {}));
    render(<AssuranceDashboard />);
    const group = screen.getByRole('group', { name: 'Indicadores de Mesa de ayuda' });
    expect(within(group).queryByRole('link')).toBeNull();
    const skeletons = group.querySelectorAll('article[aria-busy="true"]');
    expect(skeletons).toHaveLength(4);
    skeletons.forEach((skeleton) => {
      expect(skeleton).toHaveClass('min-h-30.5');
      expect(skeleton.lastElementChild).toHaveClass('h-5.5');
    });
  });

  it('en error no enlaza, y tras volver a cargar el foco queda en el enlace recuperado', async () => {
    getSummary.mockRejectedValueOnce(new Error('falla'));
    const user = userEvent.setup();
    render(<AssuranceDashboard />);
    const retry = await screen.findByRole('button', { name: 'Volver a cargar Vencidos' });
    const group = screen.getByRole('group', { name: 'Indicadores de Mesa de ayuda' });
    expect(within(group).queryByRole('link')).toBeNull();

    await user.click(retry);

    await waitFor(() =>
      expect(within(group).getByRole('link', { name: /^Ver en la cola Vencidos:/ })).toHaveFocus(),
    );
  });

  it('en «Resueltos hoy», que no enlaza, el foco queda en la tarjeta', async () => {
    getSummary.mockRejectedValueOnce(new Error('falla'));
    const user = userEvent.setup();
    render(<AssuranceDashboard />);
    await user.click(await screen.findByRole('button', { name: 'Volver a cargar Resueltos hoy' }));
    const group = await findGroup();
    await waitFor(() => expect(cardOf(group, 'Resueltos hoy')).toHaveFocus());
  });

  it('sin byWorkQueue, «Abiertos» dice «Sin dato», sin gráfica ni enlace', async () => {
    const { byWorkQueue: _omitido, ...sinColas } = SUMMARY;
    getSummary.mockResolvedValue(sinColas);
    render(<AssuranceDashboard />);
    const group = await findGroup();
    const card = cardOf(group, 'Abiertos');
    expect(card.tagName).toBe('ARTICLE');
    expect(card).toHaveTextContent('Sin dato');
    expect(within(card).queryByRole('img')).toBeNull();
  });

  it('con las cifras en 0 enlaza igual, con las líneas y las franjas en 0', async () => {
    getSummary.mockResolvedValue({
      ...SUMMARY,
      openCount: 0,
      assignedCount: 0,
      inProgressCount: 0,
      atRiskCount: 0,
      breachedCount: 0,
      resolvedTodayCount: 0,
      breachedBreakdown: { active: 0, finished: 0 },
      dueSoonBreakdown: { firstResponse: 0, resolution: 0 },
      resolvedByDay: SUMMARY.resolvedByDay.map((day) => ({ ...day, count: 0 })),
      byWorkQueue: { ...SUMMARY.byWorkQueue, all: 0 },
    });
    render(<AssuranceDashboard />);
    const group = await findGroup();
    expect(within(group).getAllByRole('link')).toHaveLength(3);
    expect(chartNames(group)).toContain('Vencidos por situación: Sin resolver 0, Finalizados 0');
    expect(cardOf(group, 'Abiertos')).toHaveTextContent('0 en progreso');
    expect(cardOf(group, 'Vencidos')).toHaveTextContent('0 sin resolver');
    expect(cardOf(group, 'Por vencer')).toHaveTextContent('0 de 1.ª respuesta');
    expect(seriesOf(group)).toEqual([]);
    expect(chartNames(group)).toHaveLength(4);
  });

  it('sin los desgloses deja el hueco vacío, dice la línea general y muestra la cifra', async () => {
    const {
      breachedBreakdown: _vencidos,
      dueSoonBreakdown: _porVencer,
      resolvedByDay: _dias,
      ...sinDesgloses
    } = SUMMARY;
    getSummary.mockResolvedValue(sinDesgloses);
    render(<AssuranceDashboard />);
    const group = await findGroup();
    expect(chartNames(group)).toEqual([
      'Abiertos por estado: Abierto 10, Asignado 20, En progreso 12, En espera 0',
    ]);
    for (const label of ['Vencidos', 'Por vencer', 'Resueltos hoy']) {
      expect(cardOf(group, label).querySelector('.h-5\\.5')).toBeEmptyDOMElement();
    }
    expect(cardOf(group, 'Vencidos')).toHaveTextContent('Plazo de atención vencido');
    expect(cardOf(group, 'Por vencer')).toHaveTextContent('Plazo en riesgo');
    expect(cardOf(group, 'Vencidos').querySelector('.text-kpi')).toHaveTextContent('4');
  });
});

describe('hora de la última lectura', () => {
  afterEach(() => {
    jest.useRealTimers();
    setTestCompanyTimeZone(null);
  });

  it('es la de la zona de la empresa, no la del equipo', async () => {
    const now = new Date('2026-12-24T15:05:00Z');
    jest.useFakeTimers({ advanceTimers: true });
    jest.setSystemTime(now);
    setTestCompanyTimeZone('Asia/Tokyo');
    getSummary.mockResolvedValue(SUMMARY);
    render(<AssuranceDashboard />);

    const expected = `Última lectura a las ${formatInstantTime(now, 'Asia/Tokyo')}`;
    expect((await screen.findAllByText((text) => text.includes(expected))).length).toBeGreaterThan(
      0,
    );
  });
});
