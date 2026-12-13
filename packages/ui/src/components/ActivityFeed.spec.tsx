/** @jest-environment jsdom */
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Pencil } from 'lucide-react';
import {
  ActivityFeed,
  type ActivityFeedDay,
  type ActivityFeedEvent,
  type ActivityFeedProps,
} from './ActivityFeed';
import { mount, type Mounted } from '../lib/sidebar-testing';

let view: Mounted;
beforeEach(() => void (view = mount()));
afterEach(() => view.unmount());

const event = (n: number, extra: Partial<ActivityFeedEvent> = {}): ActivityFeedEvent => ({
  id: `ev-${n}`,
  tone: 'primary',
  icon: <Pencil />,
  summary: `Actualización · suscriptor ${n}`,
  actor: 'Persona de ejemplo',
  dateTime: '2026-12-09T15:42',
  timeLabel: '3:42 p. m.',
  ...extra,
});

const today: ActivityFeedDay = {
  key: '2026-12-09',
  relativeLabel: 'Hoy',
  dateLabel: 'miércoles 9 de diciembre',
  events: [event(1, { href: '/suscriptores/1', hrefLabel: 'ver suscriptor' }), event(2)],
};
const earlier: ActivityFeedDay = {
  key: '2026-12-04',
  dateLabel: 'viernes 4 de diciembre',
  events: [event(3)],
};

const base: ActivityFeedProps = {
  days: [today, earlier],
  status: 'ready',
  onRetry: () => undefined,
  hasMore: false,
  loadingMore: false,
  loadMoreFailed: false,
  onLoadMore: () => undefined,
};
const render = (props: Partial<ActivityFeedProps> = {}) =>
  view.render(<ActivityFeed {...base} {...props} />);

const rows = () => [...document.querySelectorAll<HTMLElement>('ol > li[tabindex="-1"]')];
const status = () => document.querySelector('p[role="status"]')!;
const button = (name: string) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent?.includes(name));

describe('ActivityFeed (§3.26)', () => {
  it('agrupa por día: encabezado con «Hoy · fecha» en <time> y una lista con nombre por día', () => {
    render();

    const headings = [...document.querySelectorAll('h2')];
    expect(headings.map((h) => h.textContent)).toEqual([
      'Hoy · miércoles 9 de diciembre',
      'viernes 4 de diciembre',
    ]);
    expect(headings[0]!.querySelector('time')!.getAttribute('datetime')).toBe('2026-12-09');
    const sections = [...document.querySelectorAll('section')];
    expect(sections[0]!.getAttribute('aria-labelledby')).toBe(headings[0]!.id);
    expect(sections[0]!.querySelector('ol')!.getAttribute('aria-label')).toBe(
      'Eventos del miércoles 9 de diciembre',
    );
    expect(rows()).toHaveLength(3);
  });

  it('cada día es una LifecycleTimeline: el conector de 2 px es suyo y la última fila no lo lleva', () => {
    render();

    const lists = [...document.querySelectorAll('section > ol')];
    expect(lists).toHaveLength(2);
    for (const list of lists) {
      expect(list.className).toContain('[&>li]:before:w-0.5');
      expect(list.className).toContain('[&>li:last-child]:before:hidden');
    }
    // Las filas ya no llevan un conector propio.
    expect(rows().every((row) => !row.className.includes('before:'))).toBe(true);
  });

  it('el pie cuenta lo mostrado, nunca «de N» ni «página N de M»', () => {
    render();

    const footer = document.body.textContent!;
    expect(footer).toContain('Mostrando 3 eventos. No hay eventos anteriores.');
    expect(footer).not.toMatch(/ de \d|página/i);
  });

  it('sin tramo siguiente no hay «Ver más»; con cursor sí, y el conteo no dice «anteriores»', () => {
    render();
    expect(button('Ver más')).toBeUndefined();

    render({ hasMore: true });
    expect(button('Ver más')).toBeDefined();
    expect(document.body.textContent).not.toContain('No hay eventos anteriores');
  });

  it('«Ver más» llama a onLoadMore', () => {
    const onLoadMore = jest.fn();
    render({ hasMore: true, onLoadMore });

    expect(button('Ver más')!.getAttribute('aria-label')).toBe('Ver más eventos');
    act(() => button('Ver más')!.click());

    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  it('cargando más: «Ver más» queda en el orden de Tab con aria-busy y aria-disabled', () => {
    render({ hasMore: true, loadingMore: true });

    const more = button('Cargando más eventos…')!;
    expect(more.textContent).toContain('Cargando más eventos…');
    expect(more.getAttribute('aria-busy')).toBe('true');
    expect(more.getAttribute('aria-label')).toBe('Cargando más eventos…');
    expect(more.getAttribute('aria-disabled')).toBe('true');
    expect(more.disabled).toBe(false);
  });

  it('al cargar más anuncia cuántos eventos llegaron y lleva el foco al primero nuevo', () => {
    render({ hasMore: true });
    render({ hasMore: true, loadingMore: true });
    const next: ActivityFeedDay = {
      ...earlier,
      events: [...earlier.events, event(4, { href: '/suscriptores/4' }), event(5)],
    };

    render({ days: [today, next], hasMore: true, loadingMore: false });

    expect(status().textContent).toBe('2 eventos más.');
    const link = rows()[3]!.querySelector('a')!;
    expect(document.activeElement).toBe(link);
  });

  it('sin enlace en el primer evento nuevo, el foco va a la fila', () => {
    render({ hasMore: true });
    render({ hasMore: true, loadingMore: true });
    const next: ActivityFeedDay = { ...earlier, events: [...earlier.events, event(4)] };

    render({ days: [today, next], hasMore: true });

    expect(document.activeElement).toBe(rows()[3]);
    expect(status().textContent).toBe('1 evento más.');
  });

  it('si «Ver más» falla conserva lo cargado, avisa con «Reintentar» y el foco vuelve al botón', () => {
    const onLoadMore = jest.fn();
    render({ hasMore: true, onLoadMore });
    render({ hasMore: true, loadingMore: true, onLoadMore });
    render({ hasMore: true, loadMoreFailed: true, onLoadMore });

    expect(rows()).toHaveLength(3);
    const region = document.querySelector('[role="alert"]')!;
    expect(region.textContent).toContain('No pudimos cargar más eventos');
    expect(region.textContent).toContain('Los eventos que ya ves siguen aquí');
    expect(document.activeElement).toBe(button('Ver más'));

    act(() =>
      [...region.querySelectorAll('button')].find((b) => b.textContent === 'Reintentar')!.click(),
    );
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  it('la región de alerta de «Ver más» está siempre en el árbol y vacía sin fallo', () => {
    render({ hasMore: true });

    const region = document.querySelector('[role="alert"]')!;
    expect(region.getAttribute('aria-atomic')).toBe('true');
    expect(region.childElementCount).toBe(0);
  });

  it('cargando: cinco esqueletos ocultos, aria-busy y «Cargando actividad…» en la región viva', () => {
    render({ days: [], status: 'loading' });

    expect(document.querySelectorAll('li[aria-hidden="true"]')).toHaveLength(5);
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(status().textContent).toBe('Cargando actividad…');
    expect(button('Ver más')).toBeUndefined();
  });

  it('vacío: «Aún no hay actividad» y nada de pie', () => {
    render({ days: [] });

    expect(document.body.textContent).toContain('Aún no hay actividad');
    expect(document.body.textContent).toContain('aparecerá aquí');
    expect(document.body.textContent).not.toContain('Mostrando');
  });

  it('error de carga: alerta con «Reintentar» que llama a onRetry', () => {
    const onRetry = jest.fn();
    render({ days: [], status: 'error', onRetry });

    const alert = document.querySelector('[role="alert"]')!;
    expect(alert.textContent).toContain('No pudimos cargar el historial');
    act(() => alert.querySelector('button')!.click());
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('con linkComponent los enlaces de las filas lo usan', () => {
    const Link = ({ href, children, ...rest }: React.ComponentProps<'a'>) => (
      <a data-app-link="" href={href} {...rest}>
        {children}
      </a>
    );
    render({ linkComponent: Link });

    expect(document.querySelector('a[data-app-link]')!.getAttribute('href')).toBe(
      '/suscriptores/1',
    );
  });
});
