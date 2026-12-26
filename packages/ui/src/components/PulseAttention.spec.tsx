/** @jest-environment jsdom */
import { act } from 'react';
import type { ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { PulseStrip, type PulseCellData, type PulseDeltaTone } from './PulseStrip';
import { AttentionQueue, type AttentionQueueProps, type AttentionRow } from './AttentionQueue';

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

const mount = (element: ReactElement) => act(() => root.render(element));
const text = () => container.textContent ?? '';
const buttonByText = (label: string) =>
  Array.from(container.querySelectorAll('button')).find((b) => b.textContent === label);
const click = (element: Element | undefined) =>
  act(() => (element as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true })));

const PULSE_LABELS = {
  unavailable: 'No disponible',
  noData: 'Sin dato disponible',
  retry: 'Reintentar',
  updating: 'Actualizando',
};

const cell = (overrides: Partial<PulseCellData> = {}): PulseCellData => ({
  id: 'c1',
  label: 'Empresas activas',
  value: 1234,
  state: 'idle',
  ...overrides,
});

const strip = (cells: PulseCellData[], loading = false) =>
  mount(<PulseStrip cells={cells} loading={loading} ariaLabel="Pulso" labels={PULSE_LABELS} />);

describe('PulseStrip (contrato DS v1.3 §7bis.2)', () => {
  it('idle: cifra con Intl es-CO en un article sin acción', () => {
    strip([cell()]);
    const section = container.querySelector('section[aria-label="Pulso"]');
    expect(section?.hasAttribute('aria-busy')).toBe(false);
    expect(text()).toContain('1.234');
    expect(container.querySelector('article')).not.toBeNull();
    expect(section?.className).toContain('xl:grid-cols-1');
  });

  it('loading de franja: aria-busy y ninguna cifra', () => {
    strip([cell()], true);
    expect(container.querySelector('section')?.getAttribute('aria-busy')).toBe('true');
    expect(text()).not.toContain('1.234');
  });

  it('loading de celda: sin rótulo ni cifra', () => {
    strip([cell({ state: 'loading' })]);
    expect(text()).toBe('');
  });

  it('value null: «Sin dato disponible», nunca 0', () => {
    strip([cell({ value: null, href: '/x' })]);
    expect(text()).toContain('Sin dato disponible');
    expect(text()).not.toMatch(/\b0\b/);
  });

  it('error con onRetry: no es enlace, oculta señal y frase, y reintenta', () => {
    const onRetry = jest.fn();
    strip([
      cell({
        state: 'error',
        href: '/x',
        hint: 'Frase',
        delta: { label: '+3', tone: 'progress' },
        onRetry,
      }),
    ]);
    expect(text()).toContain('No disponible');
    expect(container.querySelector('a')).toBeNull();
    expect(text()).not.toContain('Frase');
    expect(text()).not.toContain('+3');
    click(buttonByText('Reintentar'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('error sin onRetry: sin botón', () => {
    strip([cell({ state: 'error' })]);
    expect(container.querySelector('button')).toBeNull();
  });

  it('updating: aviso accesible y conserva la cifra', () => {
    strip([cell({ updating: true })]);
    const live = container.querySelector('[aria-live="polite"]');
    expect(live?.textContent).toBe('Actualizando');
    expect(text()).toContain('1.234');
  });

  it('aria-busy por celda (§7ter.1): solo el article que carga; la sección no', () => {
    strip([
      cell({ id: 'a', label: 'Cargando', state: 'loading' }),
      cell({ id: 'b', label: 'Lista' }),
    ]);
    const section = container.querySelector('section');
    expect(section?.hasAttribute('aria-busy')).toBe(false);
    const loading = container.querySelector('article[aria-label="Cargando"]');
    expect(loading?.getAttribute('aria-busy')).toBe('true');
    expect(container.querySelectorAll('[aria-busy]')).toHaveLength(1);
  });

  it('updating no lleva aria-busy: no silencia su aviso', () => {
    strip([cell({ updating: true, href: '/x' })]);
    expect(container.querySelector('[aria-busy]')).toBeNull();
    expect(container.querySelector('[aria-live="polite"]')?.textContent).toBe('Actualizando');
  });

  it('loading de franja: solo la sección queda aria-busy', () => {
    strip([cell(), cell({ id: 'c2' })], true);
    expect(container.querySelectorAll('[aria-busy]')).toHaveLength(1);
    expect(container.querySelector('section')?.getAttribute('aria-busy')).toBe('true');
  });

  it('href usa linkComponent con rótulo y cifra como nombre; onClick es botón', () => {
    const onClick = jest.fn();
    const LinkStub = (props: Record<string, unknown>) => <a data-stub="1" {...props} />;
    mount(
      <PulseStrip
        ariaLabel="Pulso"
        labels={PULSE_LABELS}
        linkComponent={LinkStub}
        cells={[cell({ href: '/a' }), cell({ id: 'c2', label: 'Atención', onClick })]}
      />,
    );
    const link = container.querySelector('a');
    expect(link?.getAttribute('data-stub')).toBe('1');
    expect(link?.getAttribute('aria-label')).toBe('Empresas activas: 1.234');
    expect(link?.getAttribute('href')).toBe('/a');
    const button = container.querySelector('button[aria-label="Atención: 1.234"]');
    click(button ?? undefined);
    expect(onClick).toHaveBeenCalled();
  });

  it.each([
    ['enlace', { href: '/a' }],
    ['botón', { onClick: () => {} }],
  ])('el nombre del %s dice rótulo, cifra y acción, en ese orden', (_kind, action) => {
    strip([cell({ ...action, actionLabel: 'Ver listado' })]);
    const control = container.querySelector('a, button');
    expect(control?.getAttribute('aria-label')).toBe('Empresas activas: 1.234. Ver listado');
    expect(control?.textContent).toContain('Empresas activas');
    expect(control?.textContent).not.toContain('Ver listado');
  });

  it('sin dato, el nombre dice «sin dato» y no un cero', () => {
    strip([cell({ value: null, onClick: () => {}, actionLabel: 'Ir al directorio' })]);
    expect(container.querySelector('button')?.getAttribute('aria-label')).toBe(
      'Empresas activas: Sin dato disponible. Ir al directorio',
    );
  });

  it('el nombre usa el formato propio de la celda', () => {
    strip([cell({ href: '/a', value: 0.5, formatValue: (v) => `${v * 100} %` })]);
    expect(container.querySelector('a')?.getAttribute('aria-label')).toBe('Empresas activas: 50 %');
  });

  it('señal y frase describen el control; sin ellas no hay descripción', () => {
    strip([
      cell({ href: '/a', delta: { label: '+3 este mes', tone: 'progress' }, hint: 'Filtrar' }),
      cell({ id: 'c2', href: '/b' }),
    ]);
    const [withHints, plain] = Array.from(container.querySelectorAll('a'));
    const description = (withHints?.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent)
      .join(' ');
    expect(description).toBe('+3 este mes Filtrar');
    expect(plain?.hasAttribute('aria-describedby')).toBe(false);
  });

  it('la frase que repite la acción no se vuelve a leer como descripción', () => {
    strip([cell({ onClick: () => {}, actionLabel: 'Ir al directorio', hint: 'Ir al directorio' })]);
    expect(container.querySelector('button')?.hasAttribute('aria-describedby')).toBe(false);
  });

  it('sin acción es article sin nombre propio; en error nunca es enlace', () => {
    strip([cell(), cell({ id: 'c2', state: 'error', href: '/a' })]);
    expect(container.querySelector('a')).toBeNull();
    for (const article of Array.from(container.querySelectorAll('article'))) {
      expect(article.hasAttribute('aria-label')).toBe(false);
    }
  });

  it.each<[PulseDeltaTone, string]>([
    ['progress', 'bg-iwana-secondary-100'],
    ['neutral', 'bg-iwana-neutral-100'], // contrato DS 2026-12-08 §3.11: Badge neutral en tokens
    ['primary', 'bg-iwana-primary-100'],
    ['success', 'bg-success-50'],
    ['warning', 'bg-warning-50'],
    ['error', 'bg-error-50'],
  ])('señal %s → variante de Badge', (tone, className) => {
    strip([cell({ delta: { label: 'Señal', tone } })]);
    // El Badge es el span más interno con el texto (lo envuelve un span de maquetación).
    const badge = Array.from(container.querySelectorAll('span'))
      .filter((s) => s.textContent === 'Señal')
      .at(-1);
    expect(badge?.className).toContain(className);
  });

  it('sin celdas no renderiza', () => {
    strip([]);
    expect(container.innerHTML).toBe('');
  });
});

const QUEUE_LABELS: AttentionQueueProps['labels'] = {
  severity: { 'at-risk': 'En riesgo', attention: 'Atención' },
  partial: 'No pudimos revisar todo.',
  retry: 'Reintentar',
  allClear: 'Todo al día',
  allClearHint: 'Nada pendiente.',
  showMore: (hidden) => `Ver los ${hidden} restantes`,
  showLess: 'Ver menos',
};

const row = (index: number, severity: AttentionRow['severity'] = 'attention'): AttentionRow => ({
  id: `r${index}`,
  severity,
  title: `Fila ${index}`,
  area: 'Empresas',
  href: `/r/${index}`,
});

const queue = (props: Partial<AttentionQueueProps> = {}) =>
  mount(
    <AttentionQueue
      state="ready"
      rows={[]}
      title="Requiere tu atención"
      labels={QUEUE_LABELS}
      {...props}
    />,
  );

describe('AttentionQueue (contrato DS v1.3 §7bis.3)', () => {
  it('loading: título, aria-busy y sin vacío', () => {
    queue({ state: 'loading' });
    expect(container.querySelector('h2')?.textContent).toBe('Requiere tu atención');
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(text()).not.toContain('Todo al día');
    // Contrato DS §3.33 v2.32: el esqueleto son cuatro filas, como la cola con datos.
    expect(container.querySelectorAll('li')).toHaveLength(4);
  });

  it('una fila sin href informa y no pinta botón; las demás conservan el suyo', () => {
    queue({ rows: [{ ...row(1), href: undefined }, row(2)] });
    expect(container.querySelectorAll('li')).toHaveLength(2);
    expect(container.querySelectorAll('a')).toHaveLength(1);
    expect(container.querySelector('a')?.getAttribute('href')).toBe('/r/2');
  });

  it('el contador lee en singular con una sola fila', () => {
    queue({ rows: [row(1)], labels: { ...QUEUE_LABELS, countNoun: 'alertas' } });
    expect(text()).toContain('1 alerta');
    expect(text()).not.toContain('1 alertas');
  });

  it('vacío: «Todo al día» con su frase y sin contador', () => {
    queue();
    expect(text()).toContain('Todo al día');
    expect(text()).toContain('Nada pendiente.');
    expect(container.querySelector('ul')).toBeNull();
  });

  it('parcial con 0 filas: aviso con reintento y sin vacío', () => {
    const onRetry = jest.fn();
    queue({ partial: true, onRetry });
    expect(text()).toContain('No pudimos revisar todo.');
    expect(container.querySelector('[role="status"]')).not.toBeNull();
    expect(text()).not.toContain('Todo al día');
    click(buttonByText('Reintentar'));
    expect(onRetry).toHaveBeenCalled();
  });

  it('parcial con filas: aviso y filas visibles', () => {
    queue({ partial: true, rows: [row(1, 'at-risk')] });
    expect(text()).toContain('No pudimos revisar todo.');
    const link = container.querySelector('a');
    // Contrato DS 2026-12-08 §3.5ter: el nombre accesible del botón es «{acción}: {asunto}».
    expect(link?.getAttribute('aria-label')).toBe('Ver: Fila 1');
    expect(link?.getAttribute('href')).toBe('/r/1');
  });

  it('5 filas: 4 visibles, contador 5 y expandir/contraer', () => {
    // Contrato DS §3.33 v2.32: cuatro filas visibles por defecto; el resto tras «Ver N más».
    queue({ rows: Array.from({ length: 5 }, (_, i) => row(i + 1)) });
    expect(container.querySelectorAll('a')).toHaveLength(4);
    expect(text()).toContain('5');

    const toggle = buttonByText('Ver los 1 restantes');
    expect(toggle?.getAttribute('aria-expanded')).toBe('false');
    click(toggle);
    expect(container.querySelectorAll('a')).toHaveLength(5);
    click(buttonByText('Ver menos'));
    expect(container.querySelectorAll('a')).toHaveLength(4);
  });

  it('4 filas: sin «Ver N más»; maxVisible explícito sigue mandando', () => {
    // Contrato DS §3.33 v2.32: el tope por defecto es 4 y el consumidor puede pasar otro.
    queue({ rows: Array.from({ length: 4 }, (_, i) => row(i + 1)) });
    expect(container.querySelectorAll('a')).toHaveLength(4);
    expect(container.querySelector('[aria-expanded]')).toBeNull();
    queue({ rows: Array.from({ length: 7 }, (_, i) => row(i + 1)), maxVisible: 6 });
    expect(container.querySelectorAll('a')).toHaveLength(6);
  });

  it('severidad: at-risk en tono error y attention en warning, sin amber', () => {
    queue({ rows: [row(1, 'at-risk'), row(2)] });
    const [risk, attention] = Array.from(container.querySelectorAll('li'));
    expect(risk?.querySelector('span')?.className).toContain('bg-error-50');
    expect(attention?.querySelector('span')?.className).toContain('bg-warning-50');
    expect(container.innerHTML).not.toMatch(/amber-/);
    // §3.5ter: la severidad (texto para lector) y el área siguen en la fila aunque el botón sea «Ver».
    expect(risk?.textContent).toContain('En riesgo: Fila 1');
    expect(risk?.textContent).toContain('Empresas');
    expect(attention?.textContent).toContain('Atención: Fila 2');
  });
});
