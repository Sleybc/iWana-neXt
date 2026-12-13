/** @jest-environment jsdom */
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Timeline, type TimelineItem, type TimelineProps } from './Timeline';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const items: TimelineItem[] = [
  { id: 'a', title: 'Instalado', at: '2026-12-01T15:00:00Z', detail: 'En sitio', tone: 'current' },
  { id: 'b', title: 'Asignado', at: '2026-11-28T10:00:00Z', meta: 'Bodega' },
];

function render(props: Partial<TimelineProps> = {}) {
  act(() =>
    root.render(
      <Timeline label="Historia del equipo" items={items} empty={<p>Sin eventos</p>} {...props} />,
    ),
  );
}

describe('Timeline (§4.4, contrato congelado v1.1)', () => {
  it('es una lista ordenada con nombre; el evento actual lleva aria-current="step"', () => {
    render();

    const list = container.querySelector('ol')!;
    expect(list.getAttribute('aria-label')).toBe('Historia del equipo');
    const [first, second] = [...list.querySelectorAll('li')];
    expect(first!.getAttribute('aria-current')).toBe('step');
    expect(second!.hasAttribute('aria-current')).toBe(false);
    expect(first!.textContent).toContain('En sitio');
    expect(second!.textContent).toContain('Bodega');
  });

  it('la fecha va en <time dateTime> con el formato es-CO y formatAt lo reemplaza', () => {
    render({ formatAt: (iso) => `fecha ${iso.slice(0, 10)}` });

    const times = [...container.querySelectorAll('time')];
    expect(times[0]!.getAttribute('datetime')).toBe('2026-12-01T15:00:00Z');
    expect(times[0]!.textContent).toBe('fecha 2026-12-01');
  });

  it('una fecha no parseable se muestra cruda', () => {
    render({ items: [{ id: 'x', title: 'Evento', at: 'no-es-fecha' }] });

    expect(container.querySelector('time')!.textContent).toBe('no-es-fecha');
  });

  it('sin eventos pinta lo que da la pantalla; cargando sin eventos, tres filas skeleton y status', () => {
    render({ items: [] });
    expect(container.textContent).toBe('Sin eventos');

    render({ items: [], busy: true });
    expect(container.querySelector('[role="status"]')!.textContent).toContain('Cargando…');
    expect(container.querySelectorAll('[data-timeline-skeleton-row]')).toHaveLength(3);
  });

  it('con eventos y busy marca la lista aria-busy', () => {
    render({ busy: true });

    expect(container.querySelector('ol')!.getAttribute('aria-busy')).toBe('true');
  });

  it('el error sin eventos reemplaza al vacío y «Reintentar» llama y enfoca el título', () => {
    const onRetry = jest.fn();
    const heading = document.createElement('h2');
    heading.tabIndex = -1;
    document.body.append(heading);
    const headingRef = createRef<HTMLElement>();
    (headingRef as { current: HTMLElement | null }).current = heading;

    render({ items: [], error: 'No se pudo cargar la historia', onRetry, headingRef });

    expect(container.textContent).toContain('No se pudo cargar la historia');
    expect(container.textContent).not.toContain('Sin eventos');
    const retry = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === 'Reintentar',
    )!;
    act(() => retry.click());
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(heading);
    heading.remove();
  });

  it('«Ver más» pide más y, al terminar, devuelve el foco a «Ver más» o a la lista si no hay más', () => {
    const onLoadMore = jest.fn();
    render({ hasMore: true, onLoadMore });
    const more = () =>
      [...container.querySelectorAll('button')].find((button) => button.textContent === 'Ver más')!;

    act(() => more().click());
    expect(onLoadMore).toHaveBeenCalledTimes(1);

    render({ hasMore: true, onLoadMore, loadingMore: true });
    expect(more().getAttribute('aria-busy')).toBe('true');
    render({ hasMore: true, onLoadMore, loadingMore: false });
    expect(document.activeElement).toBe(more());

    act(() => more().click());
    render({ hasMore: true, onLoadMore, loadingMore: true });
    render({ hasMore: false, onLoadMore, loadingMore: false });
    expect(document.activeElement).toBe(container.querySelector('ol'));
  });

  it('v2.35 E8: el botón se llama «Ver más {label}» y empieza por el texto visible (2.5.3)', () => {
    render({ hasMore: true, onLoadMore: jest.fn(), label: 'Historia del equipo' });

    const more = container.querySelector('button')!;
    expect(more.textContent).toBe('Ver más');
    expect(more.getAttribute('aria-label')).toBe('Ver más historia del equipo');
  });

  it('sin un label útil el botón queda «Ver más»', () => {
    render({ hasMore: true, onLoadMore: jest.fn(), label: '  ' });

    expect(container.querySelector('button')!.hasAttribute('aria-label')).toBe(false);
  });
});
