/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import {
  toneFillVariants,
  toneMutedTextVariants,
  toneSurfaceVariants,
  toneTextVariants,
  type FillEmphasis,
  type Tone,
} from './Tone';
import { MetricCard, metricCardVariants } from './MetricCard';
import { ErrorState } from './ErrorState';
import { EmptyState } from './EmptyState';
import { StackedBar } from './StackedBar';
import { Card } from './Card';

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

const TONES: Tone[] = ['neutral', 'primary', 'success', 'warning', 'error'];

describe('toneVariants', () => {
  it.each(TONES)('el tono %s no usa rose, amber, lima ni valores arbitrarios', (tone) => {
    const all = `${toneSurfaceVariants({ tone })} ${toneTextVariants({ tone })} ${toneFillVariants({ tone })}`;
    expect(all).not.toMatch(/rose-|amber-|iwana-secondary|\[/);
    expect(toneSurfaceVariants({ tone })).toMatch(/dark:bg-/);
  });

  it('aviso usa la escala warning y en oscuro el 500 al 15 %', () => {
    expect(toneSurfaceVariants({ tone: 'warning' })).toContain('dark:bg-warning-500/15');
    expect(toneTextVariants({ tone: 'warning' })).toBe('text-warning-700 dark:text-warning-400');
    expect(toneFillVariants({ tone: 'error' })).toBe('bg-error-500');
  });
});

describe('toneFillVariants con emphasis (v1.1 §5.5)', () => {
  const EXPECTED: Record<Tone, Record<FillEmphasis, string>> = {
    neutral: {
      soft: 'bg-iwana-neutral-400 dark:bg-iwana-neutral-500',
      default: 'bg-iwana-neutral-400 dark:bg-iwana-neutral-500',
      strong: 'bg-iwana-neutral-400 dark:bg-iwana-neutral-500',
      graphic: 'bg-iwana-neutral-600 dark:bg-iwana-neutral-600',
    },
    primary: {
      soft: 'bg-iwana-primary-400',
      default: 'bg-iwana-primary dark:bg-iwana-primary-300',
      strong: 'bg-iwana-primary dark:bg-iwana-primary-300',
      graphic: 'bg-iwana-primary dark:bg-iwana-primary-300',
    },
    success: {
      soft: 'bg-success-500',
      default: 'bg-success-500',
      strong: 'bg-success-500',
      graphic: 'bg-success-600 dark:bg-success-500',
    },
    warning: {
      soft: 'bg-warning-400',
      default: 'bg-warning-500',
      strong: 'bg-warning-600',
      graphic: 'bg-warning-600 dark:bg-warning-500',
    },
    error: {
      soft: 'bg-error-400',
      default: 'bg-error-500',
      strong: 'bg-error-600',
      graphic: 'bg-error-600 dark:bg-error-500',
    },
  };
  const CASES = TONES.flatMap((tone) =>
    (['soft', 'default', 'strong', 'graphic'] as FillEmphasis[]).map(
      (emphasis): [Tone, FillEmphasis] => [tone, emphasis],
    ),
  );

  it.each(CASES)('%s / %s da la clase de la tabla, sin conflicto', (tone, emphasis) => {
    expect(toneFillVariants({ tone, emphasis })).toBe(EXPECTED[tone][emphasis]);
  });

  it('sin emphasis equivale a default (v1.0)', () => {
    for (const tone of TONES) {
      expect(toneFillVariants({ tone })).toBe(EXPECTED[tone].default);
    }
  });
});

describe('toneMutedTextVariants (v1.1 §2.1)', () => {
  it.each([
    ['neutral', 'text-iwana-neutral-700 dark:text-iwana-neutral-400'],
    ['primary', 'text-iwana-neutral-700 dark:text-iwana-neutral-400'],
    ['success', 'text-iwana-neutral-800 dark:text-iwana-neutral-200'],
    ['warning', 'text-iwana-neutral-800 dark:text-iwana-neutral-200'],
    ['error', 'text-iwana-neutral-800 dark:text-iwana-neutral-200'],
  ] as Array<[Tone, string]>)('%s → %s', (tone, expected) => {
    expect(toneMutedTextVariants({ tone })).toBe(expected);
  });
});

describe('MetricCard (contrato DS 2026-12-08 §3.5, v2.17)', () => {
  it.each(TONES)('el tono %s no tiñe el fondo: la carcasa es siempre la de superficie', (tone) => {
    act(() =>
      root.render(
        <MetricCard tone={tone} label="Suspendidos" value={4} total={10} eyebrow="Red" />,
      ),
    );
    const article = container.querySelector('article');
    expect(article).not.toBeNull();
    expect(article?.className).toContain('rounded-2xl');
    expect(article?.className).toContain('border-line');
    // v2.53 (§3.5): `soft`, la sombra de la superficie en reposo.
    expect(article?.className).toContain('shadow-iwana-soft');
    expect(article?.className).not.toMatch(/bg-(success|warning|error)-50|min-h-37/);
    // §3.5: la tarjeta en reposo no reacciona al cursor (sombra solo en lo activo).
    expect(article?.className).not.toMatch(/hover:shadow/);
    expect(container.textContent).toBe('RedSuspendidos4/ 10');
  });

  it('la descripción es una línea neutra en neutral-700 / 400', () => {
    act(() => root.render(<MetricCard tone="error" label="A" value={1} description="Detalle" />));
    const description = [...container.querySelectorAll('span')].find(
      (s) => s.textContent === 'Detalle',
    );
    expect(description?.className).toContain('text-iwana-neutral-700');
  });

  it('reserva la fila de variación (h-5, aria-hidden) y el hueco visual solo si se pide', () => {
    act(() => root.render(<MetricCard label="A" value={1} />));
    const delta = container.querySelector('span.h-5');
    expect(delta?.getAttribute('aria-hidden')).toBe('true');
    expect(container.querySelector('span.h-8')).toBeNull();

    act(() => root.render(<MetricCard label="A" value={1} visual={null} />));
    expect(container.querySelector('span.h-8')).not.toBeNull();
  });

  it('muestra la variación con su flecha y un anuncio solo para el lector', () => {
    act(() =>
      root.render(
        <MetricCard
          label="A"
          value={1}
          delta={{ label: '+4 %', tone: 'success', direction: 'up' }}
        />,
      ),
    );
    expect(container.querySelector('span.h-5')?.hasAttribute('aria-hidden')).toBe(false);
    expect(container.textContent).toContain('Subió +4 %');
  });

  it('con onActivate es un botón con aria-pressed, foco compartido y estado seleccionado', () => {
    const onActivate = jest.fn();
    act(() =>
      root.render(<MetricCard label="Vencidos" value={2} isActive onActivate={onActivate} />),
    );
    const button = container.querySelector('button');
    expect(button?.getAttribute('type')).toBe('button');
    expect(button?.getAttribute('aria-pressed')).toBe('true');
    expect(button?.className).toContain('border-iwana-primary');
    expect(button?.className).toContain('shadow-iwana-active');
    // §2.4: foco único de 2 px con `ring-focus` (forma con desfase).
    expect(button?.className).toContain('focus-visible:ring-2');
    expect(button?.className).toContain('focus-visible:ring-focus');
    expect(button?.textContent).toContain('(seleccionada)');
    act(() => button?.click());
    expect(onActivate).toHaveBeenCalledTimes(1);
  });

  it('sin isActive el botón no emite aria-pressed (solo enfoca, no filtra)', () => {
    act(() =>
      root.render(<MetricCard label="Requieren atención" value={3} onActivate={() => {}} />),
    );
    expect(container.querySelector('button')?.hasAttribute('aria-pressed')).toBe(false);
  });

  it('isActive={false} emite aria-pressed="false"', () => {
    act(() =>
      root.render(<MetricCard label="Filtro" value={3} isActive={false} onActivate={() => {}} />),
    );
    expect(container.querySelector('button')?.getAttribute('aria-pressed')).toBe('false');
  });

  it('interactive=false fuerza article aunque haya onActivate', () => {
    act(() =>
      root.render(<MetricCard label="Cero" value={0} interactive={false} onActivate={() => {}} />),
    );
    expect(container.querySelector('button')).toBeNull();
    expect(container.querySelector('article')).not.toBeNull();
  });

  it('asChild delega en el hijo y conserva su href', () => {
    act(() =>
      root.render(
        <MetricCard asChild label="Activos" value={7} size="compact" aria-label="Activos: 7">
          <a href="/tenants?status=active" />
        </MetricCard>,
      ),
    );
    const link = container.querySelector('a');
    expect(link?.getAttribute('href')).toBe('/tenants?status=active');
    expect(link?.getAttribute('aria-label')).toBe('Activos: 7');
    expect(link?.className).toContain('min-h-22');
    expect(link?.textContent).toBe('Activos7');
  });

  it('emphasized se acepta y no cambia nada (el anillo de énfasis desapareció)', () => {
    act(() => root.render(<MetricCard label="A" value={1} emphasized />));
    expect(container.querySelector('article')?.className).not.toContain('ring-');
  });

  it('en carga muestra un esqueleto de la misma caja, ocupado y sin cifra', () => {
    act(() => root.render(<MetricCard label="A" value={1} state="loading" size="compact" />));
    const skeleton = container.querySelector('article');
    expect(skeleton?.getAttribute('aria-busy')).toBe('true');
    expect(skeleton?.className).toContain('min-h-22');
    expect(container.textContent).toBe('');
  });

  it('value null dice «Sin dato» y nunca una cifra 0', () => {
    act(() => root.render(<MetricCard label="Cobros" value={null} />));
    expect(container.textContent).toContain('Sin dato');
    expect(container.textContent).not.toContain('0');
  });

  it('en error dice «No se pudo cargar» y «Volver a cargar» reintenta solo esta tarjeta', () => {
    const onRetry = jest.fn();
    act(() => root.render(<MetricCard label="Cobros" value={3} state="error" onRetry={onRetry} />));
    expect(container.textContent).toContain('No se pudo cargar');
    const retry = container.querySelector('button');
    expect(retry?.getAttribute('aria-label')).toBe('Volver a cargar Cobros');
    act(() => retry?.click());
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('metricCardVariants expone la carcasa por tamaño e ignora el tono', () => {
    expect(metricCardVariants({ tone: 'warning', size: 'compact' })).toContain('min-h-22');
    expect(metricCardVariants({ tone: 'warning' })).not.toContain('bg-warning-50');
    expect(metricCardVariants()).not.toContain('min-h-');
  });
});

describe('ErrorState', () => {
  it('sin onRetry no hay botón', () => {
    act(() => root.render(<ErrorState message="No se pudo cargar." retryLabel="Reintentar" />));
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('No se pudo cargar.');
    expect(container.querySelector('button')).toBeNull();
  });

  it('con onRetry muestra el rótulo y reintenta', () => {
    const onRetry = jest.fn();
    act(() =>
      root.render(<ErrorState message="Falló." onRetry={onRetry} retryLabel="Reintentar" />),
    );
    const button = container.querySelector('button');
    expect(button?.textContent).toContain('Reintentar');
    act(() => button?.click());
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('reintentando deja el botón deshabilitado y ocupado', () => {
    act(() =>
      root.render(
        <ErrorState message="Falló." onRetry={() => {}} retryLabel="Reintentar" isRetrying />,
      ),
    );
    const button = container.querySelector('button');
    // Contrato DS 2026-12-08 §3.1: `loading` es aria-disabled + aria-busy, nunca `disabled`
    // (el foco no se pierde y el lector sigue encontrando el botón).
    expect(button?.disabled).toBe(false);
    expect(button?.getAttribute('aria-disabled')).toBe('true');
    expect(button?.getAttribute('aria-busy')).toBe('true');
  });
});

describe('EmptyState', () => {
  it('muestra el mensaje y la acción opcional sin rol vivo', () => {
    act(() =>
      root.render(
        <EmptyState variant="block" message="Sin actividad." action={<a href="/x">Ver</a>} />,
      ),
    );
    expect(container.querySelector('p')?.textContent).toBe('Sin actividad.');
    expect(container.querySelector('a')).not.toBeNull();
    expect(container.querySelector('[role]')).toBeNull();
  });
});

describe('StackedBar', () => {
  it('omite tramos en cero y nombra la barra con valores formateados', () => {
    act(() =>
      root.render(
        <StackedBar
          ariaLabel="Distribución"
          formatValue={(value) => `${value} clientes`}
          segments={[
            { key: 'a', label: 'Activos', value: 3, tone: 'success' },
            { key: 'b', label: 'Suspendidos', value: 0, tone: 'warning' },
            { key: 'c', label: 'Cancelados', value: 1, tone: 'error' },
          ]}
        />,
      ),
    );
    const bar = container.querySelector('[role="img"]');
    expect(bar?.getAttribute('aria-label')).toBe(
      'Distribución: Activos 3 clientes, Cancelados 1 clientes',
    );
    expect(bar?.className).toContain('h-2.5');
    expect(bar?.className).toContain('gap-0.5');
    const spans = bar?.querySelectorAll('span') ?? [];
    expect(spans).toHaveLength(2);
    expect((spans[0] as HTMLElement).style.width).toBe('75%');
    expect((spans[1] as HTMLElement).className).toContain('bg-error-500');
  });

  it('aplica emphasis por tramo', () => {
    act(() =>
      root.render(
        <StackedBar
          ariaLabel="Prioridad"
          segments={[
            { key: 'c', label: 'Crítica', value: 1, tone: 'error', emphasis: 'strong' },
            { key: 'u', label: 'Urgente', value: 1, tone: 'error', emphasis: 'soft' },
          ]}
        />,
      ),
    );
    const spans = container.querySelectorAll('[role="img"] span');
    expect((spans[0] as HTMLElement).className).toContain('bg-error-600');
    expect((spans[1] as HTMLElement).className).toContain('bg-error-400');
  });

  it('con total 0 no renderiza nada', () => {
    act(() =>
      root.render(
        <StackedBar
          ariaLabel="Vacía"
          size="sm"
          segments={[{ key: 'a', label: 'A', value: 0, tone: 'neutral' }]}
        />,
      ),
    );
    expect(container.innerHTML).toBe('');
  });
});

describe('Card variant outline', () => {
  it('lleva borde sin sombra', () => {
    act(() => root.render(<Card variant="outline" />));
    const card = container.firstElementChild;
    expect(card?.className).toContain('border-line');
    expect(card?.className).not.toContain('shadow-iwana-card');
  });
});
