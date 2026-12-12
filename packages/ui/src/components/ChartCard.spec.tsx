/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { buttonVariants } from './Button';
import { ChartCard, type ChartCardProps } from './ChartCard';
import { baseProps, type Key } from './__fixtures__/chart.fixture';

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

const onRetry = jest.fn();
const onSeries = jest.fn();
const onPeriod = jest.fn();

function mount(
  overrides: Partial<ChartCardProps<Key>> = {},
  chart: Parameters<typeof baseProps>[0] = {},
) {
  const { Plot, ...rest } = baseProps(chart);
  const props = {
    title: 'Tendencia',
    description: 'Altas y retiros por día · este mes',
    chart: { ...rest, Plot },
    onRetry,
    seriesSelector: {
      label: 'Serie de la gráfica',
      options: [
        { value: 'altas', label: 'Altas' },
        { value: 'casos', label: 'Casos' },
      ],
      value: 'altas',
      onValueChange: onSeries,
    },
    periodSelector: {
      label: 'Periodo de la gráfica',
      options: [
        { value: '7d', label: '7 días' },
        { value: 'month', label: 'Este mes' },
      ],
      value: 'month',
      onValueChange: onPeriod,
    },
    figure: {
      label: 'Altas en el periodo',
      value: '24',
      delta: { label: '12 %', tone: 'success', direction: 'up' },
      comparison: 'Frente al mes anterior',
    },
    liveMessage: 'Suscriptores, este mes. Altas en el periodo: 24.',
    ...overrides,
  } as ChartCardProps<Key>;
  act(() => root.render(<ChartCard {...props} />));
}

const frame = () => container.querySelector('div[tabindex="-1"]') as HTMLElement | null;

describe('ChartCard (contrato DS §3.3)', () => {
  it('default: región con el h2 como nombre, descripción, cifra, variación y frase', () => {
    mount();
    const card = container.querySelector('[role="region"]') as HTMLElement;
    const h2 = card.querySelector('h2') as HTMLElement;
    expect(h2.textContent).toBe('Tendencia');
    expect(card.getAttribute('aria-labelledby')).toBe(h2.id);
    expect(card.textContent).toContain('Altas y retiros por día · este mes');
    expect(card.textContent).toContain('Altas en el periodo');
    expect(card.textContent).toContain('24');
    expect(card.textContent).toContain('Subió 12 %');
    expect(card.textContent).toContain('Frente al mes anterior');
  });

  it('selectores de serie y de periodo como radiogroup dentro de la tarjeta', () => {
    mount();
    const groups = Array.from(container.querySelectorAll('[role="radiogroup"]'));
    expect(groups.map((g) => g.getAttribute('aria-label'))).toEqual([
      'Serie de la gráfica',
      'Periodo de la gráfica',
    ]);
    const casos = groups[0]?.querySelectorAll('[role="radio"]')[1] as HTMLElement;
    act(() => casos.click());
    expect(onSeries).toHaveBeenCalledWith('casos');
  });

  it('un selector con una sola opción no se pinta', () => {
    mount({
      periodSelector: {
        label: 'Periodo de la gráfica',
        options: [{ value: 'month', label: 'Este mes' }],
        value: 'month',
        onValueChange: onPeriod,
      },
    });
    expect(container.querySelectorAll('[role="radiogroup"]')).toHaveLength(1);
  });

  it('con datos: leyenda con último valor, conmutador y el plot con el alto del recuadro', () => {
    mount();
    expect(container.querySelector('ul')?.textContent).toContain('61 u');
    expect(container.querySelector('button[aria-controls]')?.textContent).toBe('Ver como tabla');
    expect(container.querySelector('[data-testid="plot"]')?.getAttribute('data-height')).toBe(
      '256',
    );
  });

  it('una sola región viva en la tarjeta default, siempre en el árbol', () => {
    mount();
    const live = container.querySelectorAll('[aria-live]');
    expect(live).toHaveLength(1);
    expect(live[0]?.textContent).toBe('Suscriptores, este mes. Altas en el periodo: 24.');
    expect(live[0]?.getAttribute('aria-atomic')).toBe('true');
    mount({}, { status: 'loading' });
    expect(container.querySelectorAll('[aria-live]')).toHaveLength(1);
  });

  it('carga: cifra en esqueleto, leyenda «—», conmutador deshabilitado y recuadro aria-busy', () => {
    mount({}, { status: 'loading' });
    expect(container.textContent).toContain('Cargando');
    expect(container.querySelector('ul')?.textContent).toContain('—');
    expect((container.querySelector('button[aria-controls]') as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(frame()?.getAttribute('aria-busy')).toBe('true');
    expect(frame()?.style.height).toBe('256px');
    expect(container.querySelector('.text-3xl')).toBeNull();
  });

  it('vacío: «0» sin variación, frase, icono y recuadro punteado del mismo alto', () => {
    mount(
      {
        figure: {
          label: 'Altas en el periodo',
          value: '0',
          delta: { label: '0 %', tone: 'neutral' },
        },
      },
      { data: [{ x: '2026-11', altas: null, retiros: null }] },
    );
    expect(container.textContent).toContain('Sin movimiento en el periodo');
    expect(container.textContent).toContain('Prueba con otro periodo o con otra serie.');
    expect(container.textContent).not.toContain('0 %');
    expect(container.querySelector('.border-dashed')).not.toBeNull();
    expect(frame()?.style.height).toBe('256px');
  });

  it('error: cifra «—», texto y «Reintentar»; al pulsar pide de nuevo y el foco pasa al recuadro', () => {
    onRetry.mockClear();
    mount({}, { status: 'error' });
    expect(container.textContent).toContain('No se pudo cargar la gráfica');
    expect(container.textContent).toContain('Revisa la conexión e inténtalo de nuevo.');
    expect(container.querySelector('[role="alert"]')).toBeNull();
    const retry = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === 'Reintentar',
    ) as HTMLButtonElement;
    expect(retry.className).toBe(buttonVariants({ variant: 'secondary', size: 'sm' }));
    act(() => retry.click());
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(frame());
  });

  it('parcial: un periodo con datos en una serie y null en la otra sigue siendo gráfica', () => {
    mount();
    expect(container.querySelector('[data-testid="plot"]')).not.toBeNull();
    expect(container.textContent).toContain('Sin dato');
  });

  it('module: sin cifra, variación, selectores ni región viva propia', () => {
    mount({
      variant: 'module',
      seriesSelector: undefined,
      periodSelector: undefined,
      figure: undefined,
      liveMessage: undefined,
    } as Partial<ChartCardProps<Key>>);
    expect(container.querySelector('[role="radiogroup"]')).toBeNull();
    expect(container.querySelector('[aria-live]')).toBeNull();
    expect(container.textContent).not.toContain('Altas en el periodo');
    expect(container.querySelector('ul')?.textContent).toContain('61 u');
    expect(container.querySelector('button[aria-controls]')?.textContent).toBe('Ver como tabla');
  });

  it('module vacío: el apoyo remite solo al periodo', () => {
    mount({ variant: 'module', figure: undefined } as Partial<ChartCardProps<Key>>, {
      data: [{ x: '2026-11', altas: null, retiros: null }],
    });
    expect(container.textContent).toContain('Prueba con otro periodo.');
    expect(container.textContent).not.toContain('otra serie');
  });
});
