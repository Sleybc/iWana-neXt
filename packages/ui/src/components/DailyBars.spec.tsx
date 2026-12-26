import { describe, expect, it } from '@jest/globals';
import { renderToStaticMarkup } from 'react-dom/server';
import { DailyBars, type DailyBarsProps } from './DailyBars';

const days = (values: readonly number[]): DailyBarsProps['days'] =>
  values.map((value, index) => ({ key: `d${index}`, label: `día ${index}`, value }));

const html = (values: readonly number[]) =>
  renderToStaticMarkup(
    <DailyBars ariaLabel="Resueltos en los últimos 7 días" days={days(values)} />,
  );

const bars = (markup: string) => markup.match(/<span data-day="[^>]*>/g) ?? [];

describe('DailyBars (contrato DS 2026-12-08 §3.33, v2.61)', () => {
  it('su nombre dice todos los días, también los 0', () => {
    const markup = html([2, 0, 4]);
    expect(markup).toContain('role="img"');
    expect(markup).toContain(
      'aria-label="Resueltos en los últimos 7 días: día 0 2, día 1 0, día 2 4"',
    );
  });

  it('desde 1.000 el nombre lleva separador de miles', () => {
    expect(html([10348, 1000])).toContain('día 0 10.348, día 1 1.000');
  });

  it('el último día usa chart-1 con ml-1 y los anteriores chart-4-strong', () => {
    const all = bars(html([1, 1, 1, 1, 1, 1, 1]));
    expect(all).toHaveLength(7);
    for (const bar of all.slice(0, -1)) {
      expect(bar).toContain('bg-iwana-neutral-700 dark:bg-iwana-neutral-600');
      expect(bar).not.toContain('ml-1');
    }
    expect(all[6]).toContain('ml-1 bg-(--chart-1)');
  });

  it('con highlight="first" el primero usa chart-1 con mr-1 y los demás chart-3 (v2.62)', () => {
    const all = bars(
      renderToStaticMarkup(
        <DailyBars highlight="first" ariaLabel="Visitas" days={days([1, 1, 1])} />,
      ),
    );
    expect(all[0]).toContain('mr-1 bg-(--chart-1)');
    for (const bar of all.slice(1)) {
      expect(bar).toContain('bg-(--chart-3)');
      expect(bar).not.toContain('mr-1');
    }
  });

  it('alto proporcional al máximo con mínimo de 4 px; un día en 0 es una marca de 2 px', () => {
    const [half, zero, full] = bars(html([2, 0, 4]));
    expect(half).toContain('height:50%');
    expect(half).toMatch(/\bmin-h-1\b(?!\.)/);
    expect(zero).toContain('h-0.5');
    expect(zero).not.toContain('style=');
    expect(full).toContain('height:100%');
  });

  it('las barras tienen base recta y esquinas superiores de 2 px', () => {
    for (const bar of bars(html([2, 0, 4]))) {
      expect(bar).toContain('rounded-t-xs');
      expect(bar).not.toMatch(/rounded-(sm|md|lg|full)\b/);
    }
  });

  it('con todo en 0 se ven las siete marcas', () => {
    const all = bars(html([0, 0, 0, 0, 0, 0, 0]));
    expect(all).toHaveLength(7);
    expect(all.every((bar) => bar.includes('h-0.5'))).toBe(true);
    expect(html([0, 0])).not.toContain('NaN');
  });

  it('son solo las barras: 20 px de alto, separadas 4 px y sin leyenda', () => {
    const markup = html([10, 12]);
    expect(markup).toContain('flex h-5 w-full items-end gap-1');
    expect(markup.replace(/aria-label="[^"]*"/, '')).not.toMatch(/>[^<]+</);
  });

  it('solo usa elementos de frase, para caber en el enlace de una tarjeta', () => {
    const tags = new Set(html([1, 2]).match(/<[a-z]+/g));
    expect([...tags]).toEqual(['<span']);
  });

  it('sin días no pinta nada', () => {
    expect(html([])).toBe('');
  });
});
