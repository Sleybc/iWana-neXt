/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { ModuleDashboard, type ModuleDashboardProps } from './ModuleDashboard';
import type { MetricCardProps } from './MetricCard';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const metrics: ModuleDashboardProps['metrics'] = [
  { label: 'Facturado', value: '$ 10', visual: null },
  { label: 'Recaudado', value: '$ 8' },
  { label: 'Cartera vencida', value: null },
  { label: 'Días de cobro', value: '', state: 'error' } satisfies MetricCardProps,
];

const mount = (props: Partial<ModuleDashboardProps> = {}) =>
  act(() =>
    root.render(
      <ModuleDashboard
        title="Facturación"
        description="Resumen · Última lectura a las 10:30"
        metricsLabel="Indicadores de Facturación"
        metrics={metrics}
        queue={<section data-testid="queue">Cola</section>}
        liveMessage="Periodo: Este mes."
        {...props}
      />,
    ),
  );

const cell = (testId: string) =>
  container.querySelector(`[data-testid="${testId}"]`)?.parentElement;

describe('ModuleDashboard (contrato DS §3.33 y §3.37)', () => {
  it('encabezado: un h1 con el módulo y su apoyo', () => {
    mount();
    expect(container.querySelectorAll('h1')).toHaveLength(1);
    expect(container.querySelector('h1')?.textContent).toBe('Facturación');
    expect(container.querySelector('header p')?.textContent).toBe(
      'Resumen · Última lectura a las 10:30',
    );
  });

  it('periodo: radiogroup nombrado en el encabezado que avisa al cambiar', () => {
    const onPeriodChange = jest.fn();
    mount({
      period: {
        value: 'month',
        options: [
          { value: 'week', label: '7 días' },
          { value: 'month', label: 'Este mes' },
        ],
      },
      onPeriodChange,
    });
    const group = container.querySelector('header [role="radiogroup"]') as HTMLElement;
    expect(group.getAttribute('aria-label')).toBe('Periodo del tablero');
    const week = group.querySelectorAll('[role="radio"]')[0] as HTMLElement;
    act(() => week.click());
    expect(onPeriodChange).toHaveBeenCalledWith('week');
  });

  it('v2.41 §3.41.12: actions entra en el encabezado antes del periodo y sin él no deja contenedor', () => {
    mount({
      actions: <a href="/casos">Ver todos los casos</a>,
      period: { value: 'month', options: [{ value: 'month', label: 'Este mes' }] },
      onPeriodChange: jest.fn(),
    });
    const bar = container.querySelector('header > div:last-child') as HTMLElement;
    expect(bar.firstElementChild?.textContent).toBe('Ver todos los casos');
    expect(bar.lastElementChild?.getAttribute('role')).toBe('radiogroup');
    expect(container.querySelector('header p')?.textContent).not.toContain('Ver todos');

    mount();
    expect(container.querySelector('header > div:last-child')).toBe(
      container.querySelector('header > div:first-child'),
    );
  });

  it('v2.41 §3.41.12: actions sin periodo se dibuja sola', () => {
    mount({ actions: <a href="/casos">Ver todos los casos</a> });
    expect(container.querySelector('header a')?.textContent).toBe('Ver todos los casos');
    expect(container.querySelector('[role="radiogroup"]')).toBeNull();
  });

  it('sin periodo no pinta selector', () => {
    mount();
    expect(container.querySelector('[role="radiogroup"]')).toBeNull();
  });

  it('cuatro tarjetas en un grupo con nombre y rejilla 1 · 2 · 4 con gap-4', () => {
    mount();
    const group = container.querySelector('[role="group"]') as HTMLElement;
    expect(group.getAttribute('aria-label')).toBe('Indicadores de Facturación');
    expect(group.children).toHaveLength(4);
    expect(group.className).toContain('gap-4');
    expect(group.className).toContain('sm:grid-cols-2');
    expect(group.className).toContain('xl:grid-cols-4');
    // Estados por tarjeta: «Sin dato» (vacío y error) sin tapar las demás.
    expect(group.textContent).toContain('Facturado');
    expect(group.textContent?.match(/Sin dato/g)).toHaveLength(2);
  });

  it('con indicadores `kpi`, dos en fila y cuatro desde 640 px de contenedor (v2.61)', () => {
    mount({
      metrics: metrics.map((metric) => ({
        ...metric,
        size: 'kpi' as const,
      })) as unknown as ModuleDashboardProps['metrics'],
    });
    const group = container.querySelector('[role="group"]') as HTMLElement;
    for (const name of ['grid-cols-2', 'gap-2', '@min-[40rem]:grid-cols-4', '@min-[40rem]:gap-3']) {
      expect(group.classList).toContain(name);
    }
    expect(group.classList).not.toContain('gap-4');
    expect(group.parentElement?.className).toBe('@container');
  });

  it('con gráfica: 8 + 4 y la cola va después', () => {
    mount({ chart: <section data-testid="chart">Gráfica</section> });
    expect(cell('chart')?.className).toContain('xl:col-span-8');
    expect(cell('queue')?.className).toContain('xl:col-span-4');
    expect(cell('chart')?.parentElement?.className).toContain('xl:grid-cols-12');
    expect(cell('chart')?.nextElementSibling).toBe(cell('queue'));
  });

  it('sin gráfica: la cola ocupa las 12 columnas', () => {
    mount();
    expect(cell('queue')?.className).toContain('xl:col-span-12');
    expect(container.querySelector('[data-testid="chart"]')).toBeNull();
  });

  it('fila secundaria opcional: 5 + 7; ausente por defecto', () => {
    mount();
    expect(container.querySelector('[data-testid="start"]')).toBeNull();
    mount({
      secondary: {
        start: <section data-testid="start">Salud</section>,
        end: <section data-testid="end">Colas</section>,
      },
    });
    expect(cell('start')?.className).toContain('xl:col-span-5');
    expect(cell('end')?.className).toContain('xl:col-span-7');
    expect(cell('start')?.parentElement?.className).toContain('gap-4');
  });

  it('una sola región viva, siempre en el árbol, con el mensaje de la pantalla', () => {
    mount();
    const live = container.querySelectorAll('[aria-live]');
    expect(live).toHaveLength(1);
    expect(live[0]?.getAttribute('aria-live')).toBe('polite');
    expect(live[0]?.getAttribute('aria-atomic')).toBe('true');
    expect(live[0]?.className).toContain('sr-only');
    expect(live[0]?.textContent).toBe('Periodo: Este mes.');
    mount({ liveMessage: undefined });
    expect(container.querySelectorAll('[aria-live]')).toHaveLength(1);
  });

  it('el espacio entre bloques es gap-4 y no usa gap-3 ni gap-5', () => {
    mount({ chart: <section>g</section> });
    expect(container.innerHTML).not.toMatch(/gap-[35]\b/);
  });
});
