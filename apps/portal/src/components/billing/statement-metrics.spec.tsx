import { render, screen, within } from '@testing-library/react';
import type { BillingAccountStatement, BillingDocumentResponse } from '@iwana/shared';
import { StatementMetrics } from './SubscriberStatementSummary';
import { formatBillingMoney, fromMoneyCents, moneyCents } from './billing-copy';

/** Tarjetas de «Facturación» y «Estado de cuenta» (contrato DS v2.64, casos del mockup). */

const plain = (text: string | null) => (text ?? '').replace(/\s/gu, ' ');
const money = (pesos: number) => plain(formatBillingMoney(pesos));

interface Invoice {
  /** En centavos. `paid` incluye retenciones; `courtesy` es el ajuste sobre la factura. */
  total: number;
  paid?: number;
  courtesy?: number;
  state: BillingDocumentResponse['paymentState'];
}

const invoice = (pesos: number, state: Invoice['state'], paid = 0, courtesy = 0): Invoice => ({
  total: pesos * 100,
  paid: paid * 100,
  courtesy: courtesy * 100,
  state,
});

const paidInvoices = (count: number, pesos: number) =>
  Array.from({ length: count }, () => invoice(pesos, 'PAGADO', pesos));

/** Arma el estado de cuenta como la API: los totales salen de las facturas. */
function statement(
  invoices: readonly Invoice[],
  extra: Partial<BillingAccountStatement> = {},
): BillingAccountStatement {
  const sum = (pick: (item: Invoice) => number) =>
    fromMoneyCents(invoices.reduce((acc, item) => acc + pick(item), 0));
  const pendingOf = (item: Invoice) => item.total - (item.paid ?? 0) - (item.courtesy ?? 0);
  return {
    subscriberId: '55555555-5555-4555-8555-555555555555',
    buyerProtected: false,
    impersonationHold: false,
    totalInvoiced: sum((item) => item.total),
    totalPaid: sum((item) => item.paid ?? 0),
    totalPending: sum(pendingOf),
    totalCourtesy: sum((item) => item.courtesy ?? 0),
    totalWithholding: '0.00',
    creditBalance: '0.00',
    documents: invoices.map((item, index) => ({
      id: `doc-${index}`,
      status: 'EMITIDO',
      dueDate: '2026-11-19',
      paymentState: item.state,
      total: fromMoneyCents(item.total),
      courtesyAmount: fromMoneyCents(item.courtesy ?? 0),
      pendingAmount: fromMoneyCents(pendingOf(item)),
    })) as BillingDocumentResponse[],
    payments: [],
    contractSummaries: [],
    ...extra,
  };
}

/** Lo que dice cada tarjeta: rótulo, cifra, línea y franja anunciada. */
function cards() {
  return screen.getAllByRole('article').map((card) => {
    const [header, figure, line] = Array.from(card.children);
    const bar = within(card).queryByRole('img');
    return {
      label: plain(header!.textContent),
      figure: plain(figure!.textContent),
      line: plain(line!.textContent),
      bar: bar ? plain(bar.getAttribute('aria-label')) : null,
    };
  });
}

const card = (label: string) => cards().find((item) => item.label === label)!;
const note = () => plain(document.querySelector('p')?.textContent ?? null);

describe('formatBillingMoney: centavos solo si los hay', () => {
  it.each([
    ['entero', 65_000, '$ 65.000'],
    ['texto de la API', '65000.00', '$ 65.000'],
    ['centavos', '100.60', '$ 100,60'],
    ['cero', '0.00', '$ 0'],
    ['menos cero', -0, '$ 0'],
    ['coma flotante', 0.1 + 0.2, '$ 0,30'],
    ['entero con ruido de coma flotante', 0.1 * 3 * 100, '$ 30'],
    ['negativo', -65_000, '-$ 65.000'],
    ['negativo con centavos', '-100.60', '-$ 100,60'],
    ['nueve cifras', '444444444.44', '$ 444.444.444,44'],
  ])('%s', (_case, value, expected) => {
    expect(plain(formatBillingMoney(value))).toBe(expected);
  });
});

describe('StatementMetrics (contrato DS v2.64)', () => {
  it('con mora: cuatro tarjetas en orden, que solo informan, con sus franjas en pesos', () => {
    render(
      <StatementMetrics
        statement={statement([
          ...paidInvoices(12, 89_900),
          invoice(89_900, 'VENCIDO'),
          invoice(89_900, 'VENCIDO'),
          invoice(89_900, 'PENDIENTE'),
        ])}
      />,
    );

    expect(cards()).toEqual([
      {
        label: 'Deuda pendiente',
        figure: money(269_700),
        line: '2 facturas vencidas',
        bar: `Deuda pendiente: Vencida ${money(179_800)}, Por vencer ${money(89_900)}`,
      },
      {
        label: 'Saldo a favor',
        figure: money(0),
        line: 'Sin saldo disponible',
        bar: `Saldo a favor: Disponible ${money(0)}`,
      },
      {
        label: 'Total facturado',
        figure: money(1_348_500),
        line: 'En 15 facturas',
        bar: `Total facturado: Pagado ${money(1_078_800)}, Pendiente ${money(269_700)}, Descontado por cortesías ${money(0)}`,
      },
      {
        label: 'Total pagado',
        figure: money(1_078_800),
        line: 'Aplicado a facturas',
        bar: `Total pagado: Pagos ${money(1_078_800)}, Retenciones ${money(0)}`,
      },
    ]);
    const grid = screen.getByRole('group', { name: 'Indicadores de facturación' });
    // Cuatro columnas desde 44rem de contenedor, no desde 40.
    // Una por fila con menos de 18.25rem.
    expect(grid).toHaveClass(
      'grid-cols-1',
      '@min-[18.25rem]:grid-cols-2',
      '@min-[40rem]:grid-cols-2',
      '@min-[44rem]:grid-cols-4',
    );
    expect(grid).not.toHaveClass('grid-cols-2', '@min-[40rem]:grid-cols-4');
    expect(within(grid).queryByRole('button')).not.toBeInTheDocument();
    expect(within(grid).queryByRole('link')).not.toBeInTheDocument();
    expect(document.querySelector('p')).toBeNull();
  });

  it('al día: sin deuda, con saldo disponible y sin línea', () => {
    render(
      <StatementMetrics
        statement={statement(paidInvoices(14, 89_900), { creditBalance: '45000.00' })}
      />,
    );
    expect(card('Deuda pendiente')).toMatchObject({ figure: money(0), line: 'Nada pendiente' });
    expect(card('Saldo a favor')).toMatchObject({ figure: money(45_000), line: 'Disponible' });
    expect(document.querySelector('p')).toBeNull();
  });

  it('con retenciones y cortesías: reparte los totales y las dice una vez, debajo', () => {
    const invoices = [
      ...paidInvoices(13, 89_900),
      invoice(114_800, 'PAGADO', 89_900, 24_900),
      invoice(65_000, 'PENDIENTE'),
    ];
    const data = statement(invoices, { totalWithholding: '83200.00' });
    render(<StatementMetrics statement={data} />);

    expect(card('Deuda pendiente').line).toBe('1 factura por vencer');
    expect(card('Total facturado').bar).toBe(
      `Total facturado: Pagado ${money(1_258_600)}, Pendiente ${money(65_000)}, Descontado por cortesías ${money(24_900)}`,
    );
    expect(card('Total pagado').bar).toBe(
      `Total pagado: Pagos ${money(1_175_400)}, Retenciones ${money(83_200)}`,
    );
    // La resta del tramo y la suma por factura son lo mismo.
    const bySum = data.documents.reduce(
      (acc, document) => acc + moneyCents(document.courtesyAmount!),
      0,
    );
    expect(bySum).toBe(
      moneyCents(data.totalInvoiced) - moneyCents(data.totalPaid) - moneyCents(data.totalPending),
    );
    expect(note()).toBe(
      `Retenciones ${money(83_200)}, ya incluidas en lo pagadoCortesías ${money(24_900)}, ya descontadas`,
    );
    const series = within(screen.getAllByRole('article')[2]!).getByRole('img').children;
    expect(Array.from(series, (segment) => segment.getAttribute('data-series'))).toEqual([
      'chart-1',
      'chart-3',
      'chart-1-alt',
    ]);
  });

  it('cortesía en línea sin ajuste: no entra en la franja, sí en la línea de debajo', () => {
    render(
      <StatementMetrics
        statement={statement([invoice(89_900, 'PAGADO', 89_900)], { totalCourtesy: '20000.00' })}
      />,
    );
    expect(card('Total facturado').bar).toBe(
      `Total facturado: Pagado ${money(89_900)}, Pendiente ${money(0)}, Descontado por cortesías ${money(0)}`,
    );
    expect(within(screen.getAllByRole('article')[2]!).getByRole('img').children).toHaveLength(1);
    expect(note()).toBe(`Cortesías ${money(20_000)}, ya descontadas`);
  });

  it('importes grandes: van completos, sin abreviar', () => {
    render(
      <StatementMetrics
        statement={statement(
          [
            invoice(118_450_000, 'PAGADO', 118_450_000),
            invoice(1_250_000, 'PAGADO', 0, 1_250_000),
            invoice(6_242_650, 'VENCIDO'),
            invoice(6_242_650, 'VENCIDO'),
            invoice(6_242_650, 'PENDIENTE'),
          ],
          { totalWithholding: '4738000.00', creditBalance: '3100000.00' },
        )}
      />,
    );
    expect(cards().map((item) => item.figure)).toEqual([
      money(18_727_950),
      money(3_100_000),
      money(138_427_950),
      money(118_450_000),
    ]);
    expect(cards().every((item) => item.bar !== null)).toBe(true);
  });

  it('sin facturas: las cuatro siguen, en cero y con la franja vacía', () => {
    render(<StatementMetrics statement={statement([])} />);
    expect(cards().map((item) => [item.figure, item.line])).toEqual([
      [money(0), 'Nada pendiente'],
      [money(0), 'Sin saldo disponible'],
      [money(0), 'Sin facturas emitidas'],
      [money(0), 'Sin pagos aplicados'],
    ]);
    for (const bar of screen.getAllByRole('img')) expect(bar.children).toHaveLength(0);
  });

  it('una factura vencida con pago parcial cuenta como vencida, por lo que falta', () => {
    // La API la marca `VENCIDO` aunque tenga abono (`statementDocumentState`).
    render(<StatementMetrics statement={statement([invoice(100_000, 'VENCIDO', 40_000)])} />);
    expect(card('Deuda pendiente')).toMatchObject({
      figure: money(60_000),
      line: '1 factura vencida',
      bar: `Deuda pendiente: Vencida ${money(60_000)}, Por vencer ${money(0)}`,
    });
  });

  it('con centavos los tramos suman la cifra exacta y no pierden los centavos', () => {
    render(
      <StatementMetrics
        statement={statement([
          { total: 10_060, state: 'VENCIDO' },
          { total: 20_070, state: 'PENDIENTE' },
        ])}
      />,
    );
    expect(card('Deuda pendiente').figure).toBe('$ 301,30');
    expect(card('Deuda pendiente').bar).toBe(
      'Deuda pendiente: Vencida $ 100,60, Por vencer $ 200,70',
    );
    // El ancho sale del valor en centavos que recibe la franja.
    const widths = Array.from(
      within(screen.getAllByRole('article')[0]!).getByRole('img').children,
      (segment) => Number.parseFloat((segment as HTMLElement).style.width),
    );
    expect(widths).toHaveLength(2);
    expect(widths[0]).toBeCloseTo((10_060 / 30_130) * 100, 6);
    expect(widths[1]).toBeCloseTo((20_070 / 30_130) * 100, 6);
  });

  it('«En {n} facturas» cuenta las emitidas e importadas, no las anuladas ni los borradores', () => {
    const data = statement(paidInvoices(4, 89_900));
    const statuses = ['EMITIDO', 'IMPORTADO', 'ANULADO', 'BORRADOR'] as const;
    statuses.forEach((status, index) => {
      data.documents[index]!.status = status;
    });
    render(<StatementMetrics statement={data} />);
    expect(card('Total facturado').line).toBe('En 2 facturas');
  });

  it('si los datos no cuadran no reparte nada ni afirma que no hay deuda', () => {
    const data = statement([invoice(100_000, 'PENDIENTE')], { totalWithholding: '1.00' });
    delete data.documents[0]!.pendingAmount;
    render(<StatementMetrics statement={data} />);
    expect(card('Deuda pendiente')).toMatchObject({ figure: money(100_000), bar: null });
    expect(card('Deuda pendiente').line).toBe('');
    // Retenciones sin nada pagado: tampoco hay franja de «Total pagado».
    expect(card('Total pagado').bar).toBeNull();
  });

  it.each([
    ['la pestaña', false, 4],
    ['«Estado de cuenta»', true, 2],
  ])('en %s todas las cifras llevan la talla de la más larga', (_screen, summary, count) => {
    const sizes = () =>
      screen.getAllByRole('article').map((item) =>
        item.children[1]!.firstElementChild!.className.split(' ')
          .filter((name) => /text-(kpi|xl|base)/u.test(name))
          .join(' '),
      );
    render(
      <StatementMetrics
        statement={statement([invoice(44_444_444.44, 'VENCIDO')], { creditBalance: '65000.00' })}
        summary={summary}
      />,
    );
    // «$ 65.000» junto a «$ 44.444.444,44»: la corta baja de talla con la larga.
    expect(card('Saldo a favor').figure).toBe('$ 65.000');
    expect(sizes()).toEqual(
      Array.from(
        { length: count },
        () =>
          'text-kpi @max-[180px]:text-xl/8.5 @max-[230px]:text-xl/8.5 @max-[150px]:text-base/8.5',
      ),
    );
  });

  it('en «Estado de cuenta» son las dos primeras, siempre en dos columnas', () => {
    const data = statement([invoice(89_900, 'VENCIDO')], { creditBalance: '45000.00' });
    const full = render(<StatementMetrics statement={data} />);
    const expected = cards().slice(0, 2);
    full.unmount();

    render(<StatementMetrics statement={data} summary />);
    expect(cards()).toEqual(expected);
    const grid = screen.getByRole('group', { name: 'Indicadores del estado de cuenta' });
    expect(grid).toHaveClass(
      'grid-cols-1',
      '@min-[18.25rem]:grid-cols-2',
      '@min-[40rem]:grid-cols-2',
    );
    expect(grid).not.toHaveClass('@min-[40rem]:grid-cols-4');
    expect(grid).not.toHaveClass('@min-[44rem]:grid-cols-4');
  });
});
