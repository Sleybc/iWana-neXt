/** @jest-environment jsdom */
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { MetricCard, MetricGrid, type MetricCardProps } from './MetricCard';

// Contrato DS 2026-12-08 §3.33, v2.61: tarjeta que enlaza y tarjeta de indicador (`kpi`).
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

type CardState = NonNullable<MetricCardProps['state']>;

const linkCard = (props: Partial<MetricCardProps> = {}) => (
  <MetricCard asChild label="Vencidos" value={4} {...props}>
    <a href="/bandeja?queue=breached">
      <span className="sr-only">Ver en la cola Vencidos: </span>
    </a>
  </MetricCard>
);

const render = (node: React.ReactNode) => act(() => root.render(node));

describe('MetricCard que enlaza', () => {
  it('con dato es un enlace con flecha decorativa y el destino en el nombre', () => {
    render(linkCard({ description: 'Con el plazo vencido' }));
    const link = container.querySelector('a');
    expect(link?.getAttribute('href')).toBe('/bandeja?queue=breached');
    expect(link?.textContent).toBe('Ver en la cola Vencidos: Vencidos4Con el plazo vencido');
    const arrow = link?.querySelector('svg');
    expect(arrow?.getAttribute('aria-hidden')).toBe('true');
    expect(arrow?.getAttribute('class')).toContain('size-4 shrink-0');
  });

  it('una tarjeta que no enlaza no lleva flecha', () => {
    render(<MetricCard label="A" value={1} />);
    expect(container.querySelector('svg')).toBeNull();
  });

  it.each<[string, Partial<MetricCardProps>]>([
    ['sin dato', { value: null }],
    ['cargando', { state: 'loading' }],
    ['en error', { state: 'error', onRetry: () => {} }],
  ])('%s no enlaza ni dice el destino', (_name, props) => {
    render(linkCard(props));
    expect(container.querySelector('a')).toBeNull();
    expect(container.textContent).not.toContain('Ver en la cola');
    expect(container.querySelector('svg')).toBeNull();
  });

  it('el 0 es un dato: enlaza', () => {
    render(linkCard({ value: 0 }));
    expect(container.querySelector('a')).not.toBeNull();
  });
});

describe('MetricCard: foco tras «Volver a cargar»', () => {
  let settle: (state: CardState) => void;

  function Harness({ link, value }: { link: boolean; value: number | null }) {
    const [state, setState] = useState<CardState>('error');
    settle = setState;
    const props = {
      size: 'kpi' as const,
      state,
      value,
      onRetry: () => setState('loading'),
    };
    return (
      <>
        {link ? linkCard(props) : <MetricCard label="Vencidos" {...props} />}
        <button type="button">Otro</button>
      </>
    );
  }

  const retry = () => {
    const button = container.querySelector<HTMLButtonElement>(
      '[aria-label="Volver a cargar Vencidos"]',
    ) as HTMLButtonElement;
    button.focus();
    act(() => button.click());
  };

  it('durante la carga queda en la tarjeta y al recuperar pasa al enlace', () => {
    render(<Harness link value={4} />);
    retry();
    expect(document.activeElement).toBe(container.querySelector('article'));
    act(() => settle('idle'));
    expect(document.activeElement).toBe(container.querySelector('a'));
    expect(container.querySelector('a')?.hasAttribute('tabindex')).toBe(false);
  });

  it('sin enlace queda en la tarjeta recuperada', () => {
    render(<Harness link={false} value={4} />);
    retry();
    act(() => settle('idle'));
    const card = container.querySelector('article');
    expect(document.activeElement).toBe(card);
    expect(card?.getAttribute('tabindex')).toBe('-1');
  });

  it('si vuelve a fallar, queda en la tarjeta en error', () => {
    render(<Harness link value={4} />);
    retry();
    act(() => settle('error'));
    expect(document.activeElement).toBe(container.querySelector('article'));
  });

  it('sin enlace, la tarjeta que recibe el foco lleva anillo visible, también cargando', () => {
    render(<Harness link={false} value={4} />);
    retry();
    expect(container.querySelector('article')?.classList).toContain('focus-visible:ring-focus');
    act(() => settle('idle'));
    expect(container.querySelector('article')?.classList).toContain('focus-visible:ring-focus');
  });

  it('si la persona ya movió el foco, no se lo quita', () => {
    render(<Harness link value={4} />);
    retry();
    const other = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Otro');
    other?.focus();
    act(() => settle('idle'));
    expect(document.activeElement).toBe(other);
  });
});

describe('MetricCard size="kpi" (v2.61)', () => {
  const card = (props: Partial<MetricCardProps> = {}) => (
    <MetricCard
      size="kpi"
      label="Abiertas"
      value={16}
      description="Sin instalar ni cerrar"
      visual={<i data-chart="" />}
      isActive={false}
      onActivate={() => {}}
      {...props}
    />
  );
  const button = () => container.querySelector('button') as HTMLButtonElement;
  const line = (text: string) =>
    [...container.querySelectorAll('span')].find((s) => s.textContent === text) as HTMLElement;

  it('carcasa de 122 px con franja y 96 sin ella, sin fila de variación', () => {
    render(card());
    for (const name of ['min-h-30.5', 'px-3.5', 'py-3', 'rounded-2xl', 'shadow-iwana-soft']) {
      expect(button().classList).toContain(name);
    }
    expect(button().classList).not.toContain('p-4');
    expect(container.querySelector('[data-chart]')?.parentElement?.className).toBe(
      'mt-1 flex h-5.5 w-full items-end',
    );
    expect(button().children).toHaveLength(4);

    render(card({ visual: undefined }));
    expect(button().classList).toContain('min-h-24');
    expect(button().classList).not.toContain('min-h-30.5');
    expect(button().children).toHaveLength(3);
  });

  it('un conteo lleva separador de miles; un texto ya formateado no se toca', () => {
    render(card({ value: 10348 }));
    expect(line('10.348')).toBeDefined();
    render(card({ value: '2026' }));
    expect(line('2026')).toBeDefined();
  });

  it('un texto baja un paso con menos de 180 px de contenido; un conteo no', () => {
    render(card({ value: '$ 118.450.000' }));
    // Con el hueco que mide, hay dos `span` con el mismo texto: la cifra es el último.
    const text = [...container.querySelectorAll('span')]
      .filter((span) => span.textContent === '$ 118.450.000')
      .pop()!;
    // La consulta mide el hueco de la cifra, que ocupa el contenido de la tarjeta (sin relleno).
    expect(text.parentElement?.className).toBe('@container block w-full');
    expect(text.classList).toContain('@max-[180px]:text-xl/8.5');
    expect(text.classList).toContain('text-kpi');
    expect(button().children).toHaveLength(4);

    render(card({ value: 16 }));
    expect(line('16').className).not.toContain('@max-');
    expect(line('16').parentElement).toBe(button());
  });

  it.each([
    ['un texto corto y suelto', '$ 3.483 M', undefined, 130],
    ['un texto corto en una rejilla con `longestValueLength`', '$ 3.483 M', 9, 180],
    ['un texto suelto de 10 caracteres', '$ 48.300 M', undefined, 180],
  ])('%s baja a `text-xl` por debajo de su ancho', (_case, value, longest, width) => {
    render(card({ value, ...(longest ? { longestValueLength: longest } : {}) }));

    const classes = [...button().querySelectorAll('span')]
      .filter((span) => span.textContent === value)
      .pop()!.className;
    expect(classes).toContain(`@max-[${width}px]:text-xl/8.5`);
    expect(classes).not.toContain(`@max-[${width === 130 ? 180 : 130}px]`);
  });

  it.each([
    ['$ 4.444.444', 11, false, false],
    ['$ 44.444.444', 12, false, true],
    ['$ 444.444,44', 12, false, true],
    ['$ 44.444.444,44', 15, true, true],
  ])('«%s» (%i caracteres) baja de talla según su largo', (value, length, wider, smaller) => {
    expect(value).toHaveLength(length);
    render(card({ value }));
    const figure = [...container.querySelectorAll('span')]
      .filter((span) => span.textContent === value)
      .pop()!;
    expect(figure.classList.contains('@max-[180px]:text-xl/8.5')).toBe(true);
    expect(figure.classList.contains('@max-[230px]:text-xl/8.5')).toBe(wider);
    expect(figure.classList.contains('@max-[150px]:text-base/8.5')).toBe(smaller);
  });

  it('con el largo del más largo de la rejilla, un texto corto usa su talla y un conteo no', () => {
    render(card({ value: '$ 65.000', longestValueLength: 15 }));
    const figure = [...container.querySelectorAll('span')]
      .filter((span) => span.textContent === '$ 65.000')
      .pop()!;
    expect(figure.classList.contains('@max-[230px]:text-xl/8.5')).toBe(true);
    expect(figure.classList.contains('@max-[150px]:text-base/8.5')).toBe(true);
    expect(container.querySelector('[longestvaluelength]')).toBeNull();

    render(card({ value: 16, longestValueLength: 15 }));
    expect(line('16').className).not.toContain('@max-');
  });

  it('con error, el reintento no alarga la tarjeta y con puntero grueso su zona llega a 44 px', () => {
    render(card({ value: null, state: 'error', onRetry: () => {} }));
    const retryControl = container.querySelector('button')!;
    expect(retryControl.className).not.toMatch(/pointer-coarse:(h-11|min-h-11)/);
    expect(retryControl.classList).toContain('pointer-coarse:after:-inset-y-2.5');
  });

  it('cifra con `text-kpi` sin cortarse y línea de una sola fila con su texto completo', () => {
    render(card());
    const figure = line('16');
    for (const name of ['text-kpi', 'whitespace-nowrap', 'tabular-nums', 'text-iwana-primary']) {
      expect(figure.classList).toContain(name);
    }
    expect(figure.className).not.toMatch(/truncate|leading-/);
    const description = line('Sin instalar ni cerrar');
    expect(description.className).toContain('truncate text-xs leading-4');
    expect(description.getAttribute('title')).toBe('Sin instalar ni cerrar');
    expect(container.querySelector('[title="Abiertas"]')?.className).toContain(
      'truncate text-sm leading-5',
    );
    // El rótulo va apretado en todas por igual: «Productos y servicios» cabe a 375 y 1024.
    expect(container.querySelector('[title="Abiertas"]')?.classList).toContain('tracking-tight');
  });

  it('en reposo filtra con aria-pressed=false, sin visto, flecha ni fondo', () => {
    render(card());
    expect(button().getAttribute('aria-pressed')).toBe('false');
    expect(button().querySelector('svg')).toBeNull();
    expect(button().className).not.toContain('bg-iwana-primary-100');
    expect(button().className).toContain('hover:border-iwana-neutral-400');
    expect(button().className).toContain('focus-visible:ring-focus');
    expect(button().hasAttribute('aria-label')).toBe(false);
  });

  it('seleccionada lleva fondo, borde, anillo interior y visto, sin texto añadido al nombre', () => {
    render(card({ isActive: true }));
    expect(button().getAttribute('aria-pressed')).toBe('true');
    for (const name of [
      'border-iwana-primary',
      'shadow-iwana-active',
      'inset-ring-1',
      'inset-ring-iwana-primary',
      'bg-iwana-primary-100',
    ]) {
      expect(button().classList).toContain(name);
    }
    expect(button().classList).not.toContain('bg-white');
    expect(button().className).toContain('dark:bg-[color-mix(');
    const check = button().querySelector('svg');
    expect(check?.getAttribute('aria-hidden')).toBe('true');
    expect(check?.getAttribute('class')).toContain('lucide-check');
    expect(button().textContent).toBe('Abiertas16Sin instalar ni cerrar');
  });

  it('las otras tallas seleccionadas no ganan fondo ni visto y conservan su relleno', () => {
    for (const size of ['default', 'compact'] as const) {
      render(card({ size, isActive: true }));
      expect(button().className).not.toMatch(/bg-iwana-primary-100|inset-ring|min-h-(24|30)/);
      expect(button().classList).toContain('p-4');
      expect(button().classList).toContain('bg-white');
      expect(button().querySelector('svg')).toBeNull();
      expect(button().textContent).toContain('(seleccionada)');
    }
  });

  it('sin cifra en un listado dice «Sin dato», sin franja, y sigue filtrando', () => {
    render(card({ value: null, description: 'No se pudo cargar', isActive: true }));
    expect(button().getAttribute('aria-pressed')).toBe('true');
    expect(button().textContent).toBe('AbiertasSin datoNo se pudo cargar');
    expect(container.querySelector('[data-chart]')).toBeNull();
    expect(button().classList).toContain('min-h-30.5');
  });

  it('el esqueleto reserva rótulo, cifra, línea y franja', () => {
    const heights = () =>
      Array.from((container.querySelector('article') as HTMLElement).children).map(
        (child) => /\bh-[\d.]+/.exec(child.className)?.[0],
      );
    render(card({ state: 'loading' }));
    expect(container.querySelector('article')?.className).toContain('min-h-30.5');
    expect(heights()).toEqual(['h-5', 'h-8.5', 'h-4', 'h-5.5']);

    render(card({ state: 'loading', visual: undefined }));
    expect(container.querySelector('article')?.className).toContain('min-h-24');
    expect(heights()).toEqual(['h-5', 'h-8.5', 'h-4']);
  });

  it('en error de tablero cambia la línea por un reintento en enlace y no filtra', () => {
    render(card({ state: 'error', onRetry: () => {}, isActive: true }));
    const article = container.querySelector('article') as HTMLElement;
    expect(article.textContent).toBe('AbiertasSin datoVolver a cargar');
    expect(article.className).not.toContain('bg-iwana-primary-100');
    expect(container.querySelector('svg')).toBeNull();
    expect(container.querySelector('[data-chart]')).toBeNull();
    expect(button().getAttribute('aria-label')).toBe('Volver a cargar Abiertas');
    expect(button().classList).toContain('min-h-6');
    expect(button().classList).toContain('underline-offset-4');

    render(card({ state: 'error' }));
    expect(container.querySelector('button')).toBeNull();
    expect(container.textContent).toContain('No se pudo cargar');
  });

  it('tras reintentar, el foco queda en la tarjeta que vuelve a filtrar', () => {
    let settle: (state: CardState) => void = () => {};
    function Harness() {
      const [state, setState] = useState<CardState>('error');
      settle = setState;
      return card({ state, onRetry: () => setState('loading') });
    }
    render(<Harness />);
    button().focus();
    act(() => button().click());
    act(() => settle('idle'));
    expect(button().getAttribute('aria-pressed')).toBe('false');
    expect(document.activeElement).toBe(button());
  });
});

describe('MetricGrid (v2.68)', () => {
  const grid = () => container.querySelector('[role="group"]') as HTMLElement;

  it.each([
    [undefined, '@min-[40rem]:grid-cols-4'],
    [4 as const, '@min-[40rem]:grid-cols-4'],
    [3 as const, '@min-[40rem]:grid-cols-3'],
  ])('con columns=%s usa dos columnas y %s en contenedor ancho', (columns, wide) => {
    render(<MetricGrid aria-label="Indicadores" columns={columns} />);
    expect(grid().classList).toContain('grid-cols-2');
    expect(grid().classList).toContain(wide);
    expect(grid().className.match(/40rem\]:grid-cols-\d/g)).toHaveLength(1);
    expect(grid().hasAttribute('columns')).toBe(false);
  });
});
