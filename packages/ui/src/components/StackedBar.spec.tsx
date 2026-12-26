import { describe, expect, it } from '@jest/globals';
import { renderToStaticMarkup } from 'react-dom/server';
import { StackedBar, type StackedBarSegment } from './StackedBar';

const series: StackedBarSegment[] = [
  { key: 'a', label: 'Alta', value: 6, series: 'chart-1' },
  { key: 'm', label: 'Media', value: 3, series: 'chart-3' },
  { key: 'b', label: 'Baja', value: 1, series: 'chart-4' },
];

describe('StackedBar series y legend (§3.33, v2.35 E6)', () => {
  it('series pinta cada tramo con su color del contrato de gráficas, sin tono de estado', () => {
    const html = renderToStaticMarkup(<StackedBar segments={series} ariaLabel="Casos" />);

    expect(html).toContain('bg-(--chart-1)');
    expect(html).toContain('bg-(--chart-3)');
    expect(html).toContain('bg-(--chart-4)');
    expect(html).not.toMatch(/bg-(success|warning|error)-/);
    expect(html).toContain('data-series="chart-3"');
  });

  it('tone sigue funcionando igual (estados)', () => {
    const html = renderToStaticMarkup(
      <StackedBar
        ariaLabel="Estados"
        segments={[
          { key: 'e', label: 'Vencidos', value: 2, tone: 'error', emphasis: 'strong' },
          { key: 'o', label: 'Al día', value: 8, tone: 'success' },
        ]}
      />,
    );

    expect(html).toContain('bg-error-600');
    expect(html).toContain('bg-success-500');
    expect(html).not.toContain('--chart-');
  });

  it('series y tone son excluyentes por tipo, y chart-2 no es una serie de la barra', () => {
    const invalid: StackedBarSegment[] = [
      // @ts-expect-error un tramo no admite series y tone a la vez
      { key: 'x', label: 'X', value: 1, series: 'chart-1', tone: 'error' },
      // @ts-expect-error chart-2 es solo del avance
      { key: 'y', label: 'Y', value: 1, series: 'chart-2' },
    ];
    expect(invalid).toHaveLength(2);
  });

  it('legend pinta una muestra por tramo con su nombre y su valor formateado', () => {
    const html = renderToStaticMarkup(
      <StackedBar
        segments={series}
        ariaLabel="Casos"
        legend
        formatValue={(value) => `${value} casos`}
      />,
    );

    expect(html).toContain('<dt');
    for (const text of ['Alta', 'Media', 'Baja', '6 casos', '3 casos', '1 casos']) {
      expect(html).toContain(text);
    }
    expect(html).toContain('font-mono tabular-nums');
    expect(html.match(/size-2 shrink-0 rounded-sm bg-\(--chart-\d\)/g)).toHaveLength(3);
  });

  it('el nombre accesible de la franja resume los tramos con o sin leyenda', () => {
    for (const legend of [false, true]) {
      const html = renderToStaticMarkup(
        <StackedBar segments={series} ariaLabel="Casos abiertos" legend={legend} />,
      );
      expect(html).toContain('aria-label="Casos abiertos: Alta 6, Media 3, Baja 1"');
    }
  });

  it('sin leyenda no hay dl, y un tramo en 0 no se pinta ni se lista', () => {
    const none = renderToStaticMarkup(<StackedBar segments={series} ariaLabel="Casos" />);
    const zero = renderToStaticMarkup(
      <StackedBar
        legend
        ariaLabel="Casos"
        segments={[...series.slice(0, 2), { key: 'b', label: 'Baja', value: 0, series: 'chart-4' }]}
      />,
    );

    expect(none).not.toContain('<dl');
    expect(zero).not.toContain('Baja');
  });

  it('sin total no pinta nada', () => {
    expect(
      renderToStaticMarkup(
        <StackedBar
          ariaLabel="Casos"
          legend
          segments={[{ key: 'a', label: 'A', value: 0, series: 'chart-1' }]}
        />,
      ),
    ).toBe('');
  });
});

describe('StackedBar spacer (contrato §3.33, prop aditiva 2026-12-12)', () => {
  const withZero: StackedBarSegment[] = [
    { key: 'u', label: 'Urgente', value: 2, series: 'chart-1' },
    { key: 'h', label: 'Alta', value: 0, series: 'chart-3', spacer: true },
    { key: 'b', label: 'Baja', value: 4, series: 'chart-4' },
  ];

  it('un tramo en 0 con spacer se pinta de 4 px, oculto y con el color del riel', () => {
    const html = renderToStaticMarkup(<StackedBar segments={withZero} ariaLabel="Casos" />);
    expect(html).toMatch(
      /<span[^>]*data-spacer=""[^>]*aria-hidden="true"[^>]*class="[^"]*\bw-1\b[^"]*\bbg-line-control\b/,
    );
    expect(html).not.toContain('data-series="chart-3"');
  });

  it('no entra en el nombre accesible ni en la suma', () => {
    const html = renderToStaticMarkup(<StackedBar segments={withZero} ariaLabel="Casos" />);
    expect(html).toContain('aria-label="Casos: Urgente 2, Baja 4"');
    expect(html).toContain('width:33.33');
  });

  it('la leyenda conserva la fila del tramo en 0', () => {
    const html = renderToStaticMarkup(<StackedBar segments={withZero} ariaLabel="Casos" legend />);
    expect(html).toContain('Alta</dt><dd');
  });

  it('sin spacer un tramo en 0 se omite, como antes', () => {
    const html = renderToStaticMarkup(
      <StackedBar
        ariaLabel="Casos"
        segments={withZero.map((segment) => ({ ...segment, spacer: undefined }))}
      />,
    );
    expect(html).not.toContain('data-spacer');
  });
});

describe('StackedBar ramp y showValue (§3.5bis, v2.53)', () => {
  const etapas: StackedBarSegment[] = [
    { key: '1', label: 'Nueva', value: 5, ramp: 1 },
    { key: '2', label: 'Contactada', value: 3, ramp: 2 },
    { key: '3', label: 'Cotizada', value: 2, ramp: 3 },
    { key: '4', label: 'Contratada', value: 1, ramp: 4 },
  ];

  it('cada etapa usa su par de relleno y texto en claro y en oscuro', () => {
    const html = renderToStaticMarkup(<StackedBar segments={etapas} ariaLabel="Etapas" />);

    expect(html).toContain('bg-iwana-primary text-white dark:bg-iwana-primary-200');
    expect(html).toContain('bg-iwana-primary-600 text-white dark:bg-iwana-primary-300');
    expect(html).toContain('bg-iwana-primary-200 text-iwana-primary dark:bg-iwana-primary-600');
    expect(html).toContain('bg-iwana-primary-300 text-iwana-primary dark:bg-iwana-primary-500');
    expect(html).not.toMatch(/bg-(success|warning|error)-|--chart-/);
    expect(html).toContain('gap-0.5');
  });

  it('sin showValue no hay cifra dentro de los tramos y la barra conserva su alto', () => {
    const html = renderToStaticMarkup(
      <StackedBar segments={etapas} ariaLabel="Etapas" size="sm" />,
    );
    expect(html).not.toContain('@container');
    expect(html).toMatch(/\bh-2\b/);
  });

  it('con showValue cada tramo lleva su cifra solo si mide 18 px, y el nombre accesible no cambia', () => {
    const plain = renderToStaticMarkup(<StackedBar segments={etapas} ariaLabel="Etapas" />);
    const html = renderToStaticMarkup(
      <StackedBar segments={etapas} ariaLabel="Etapas" showValue />,
    );

    expect(html).toContain('@container');
    expect(html).toContain('hidden @[18px]:inline');
    expect(html).toMatch(/\bh-4\b/);
    for (const cifra of ['5', '3', '2', '1']) {
      expect(html).toContain(`@[18px]:inline">${cifra}</span>`);
    }
    const label = (markup: string) => /aria-label="([^"]+)"/.exec(markup)?.[1];
    expect(label(html)).toBe(label(plain));
  });

  it('ramp es excluyente con tone y series', () => {
    const invalid: StackedBarSegment[] = [
      // @ts-expect-error un tramo no admite ramp y tone a la vez
      { key: 'x', label: 'X', value: 1, ramp: 1, tone: 'error' },
      // @ts-expect-error un tramo no admite ramp y series a la vez
      { key: 'y', label: 'Y', value: 1, ramp: 2, series: 'chart-1' },
    ];
    expect(invalid).toHaveLength(2);
  });
});

describe('StackedBar size="kpi" y sus series (§3.33, v2.61)', () => {
  const four: StackedBarSegment[] = [
    { key: 'o', label: 'Abierto', value: 6, series: 'chart-1' },
    { key: 'a', label: 'Asignado', value: 0, series: 'chart-3' },
    { key: 'p', label: 'En progreso', value: 3, series: 'chart-1-alt' },
    { key: 'w', label: 'En espera', value: 1, series: 'chart-4-strong' },
  ];
  const render = (segments: StackedBarSegment[]) =>
    renderToStaticMarkup(<StackedBar size="kpi" ariaLabel="Abiertos" segments={segments} />);

  it('chart-1-alt usa los pasos de iwana-primary y chart-4-strong los de neutro', () => {
    const html = render(four);
    expect(html).toContain('bg-iwana-primary-600 dark:bg-iwana-primary-200');
    expect(html).toContain('bg-iwana-neutral-700 dark:bg-iwana-neutral-600');
  });

  it('6 px, separados 2 px, el nombre dice todos los tramos y la barra omite los ceros', () => {
    const html = render(four);
    expect(html).toContain(
      'aria-label="Abiertos: Abierto 6, Asignado 0, En progreso 3, En espera 1"',
    );
    expect(html).toContain('flex w-full gap-0.5 overflow-hidden rounded-full h-1.5');
    expect(html.match(/data-series=/g)).toHaveLength(3);
    expect(html).not.toContain('data-series="chart-3"');
    // Con datos no hay pista.
    expect(html).not.toMatch(/bg-iwana-neutral-(100|300)|bg-dark-/);
    expect(html).not.toContain('<dl');
  });

  it('con todo en 0 deja la pista, visible también en oscuro, sin tramos', () => {
    const html = render(four.map((segment) => ({ ...segment, value: 0 })));
    expect(html).toContain('role="img"');
    expect(html).toContain('bg-iwana-neutral-300 dark:bg-dark-border-2');
    expect(html).not.toContain('data-series=');
    expect(html).not.toContain('NaN');
  });

  it('solo usa elementos de frase; las otras tallas no cambian', () => {
    expect([...new Set(render(four).match(/<[a-z]+/g))]).toEqual(['<span']);
    const full = renderToStaticMarkup(<StackedBar legend ariaLabel="Abiertos" segments={four} />);
    expect(full).toMatch(/^<div class="flex w-full flex-col gap-3">/);
    expect(full).toContain('bg-iwana-neutral-100 dark:bg-dark-surface-3 h-2.5');
    expect(
      renderToStaticMarkup(<StackedBar ariaLabel="x" segments={[{ ...four[1]!, value: 0 }]} />),
    ).toBe('');
  });
});

describe('StackedBar conteos y leyenda truncable', () => {
  it('el nombre y la leyenda llevan separador de miles, y el rótulo de la leyenda, `title`', () => {
    const markup = renderToStaticMarkup(
      <StackedBar
        legend
        ariaLabel="Abiertos"
        segments={[{ key: 'p', label: 'En progreso', value: 10348, series: 'chart-1' }]}
      />,
    );
    expect(markup).toContain('aria-label="Abiertos: En progreso 10.348"');
    expect(markup).toContain('>10.348</dd>');
    expect(markup).toMatch(/<dt title="En progreso"[^>]*>En progreso<\/dt>/);
  });
});
