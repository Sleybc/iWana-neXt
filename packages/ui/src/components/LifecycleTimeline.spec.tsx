/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { LifecycleTimeline, LifecycleTimelineItem } from './LifecycleTimeline';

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

const icon = <svg data-icon="" />;
const render = (node: React.ReactNode) => act(() => root.render(node));

describe('LifecycleTimeline (§3.21, v2.35 E4e)', () => {
  it('es una lista ordenada con nombre y un solo conector de 2 px, sin el del último evento', () => {
    render(
      <LifecycleTimeline aria-label="Historia del equipo SN-1">
        <LifecycleTimelineItem icon={icon}>Compra</LifecycleTimelineItem>
        <LifecycleTimelineItem icon={icon}>Entrega</LifecycleTimelineItem>
      </LifecycleTimeline>,
    );

    const list = container.querySelector('ol')!;
    expect(list.getAttribute('aria-label')).toBe('Historia del equipo SN-1');
    expect(list.className).toContain('[&>li]:before:w-0.5');
    expect(list.className).toContain('[&>li:last-child]:before:hidden');
    expect(list.querySelectorAll('li')).toHaveLength(2);
  });

  it('la pastilla es decorativa, de 32 px y redonda, con el icono dentro', () => {
    render(
      <LifecycleTimeline aria-label="Historia">
        <LifecycleTimelineItem icon={icon}>Compra</LifecycleTimelineItem>
      </LifecycleTimeline>,
    );

    const pill = container.querySelector('li > span')!;
    expect(pill.getAttribute('aria-hidden')).toBe('true');
    expect(pill.className).toContain('size-8');
    expect(pill.className).toContain('rounded-full');
    expect(pill.querySelector('[data-icon]')).not.toBeNull();
  });

  it('reposo en primary-100, el evento actual relleno primary y tone usa el par de Badge', () => {
    render(
      <LifecycleTimeline aria-label="Historia">
        <LifecycleTimelineItem icon={icon} current>
          Actual
        </LifecycleTimelineItem>
        <LifecycleTimelineItem icon={icon}>Reposo</LifecycleTimelineItem>
        <LifecycleTimelineItem icon={icon} tone="warning" current>
          Con tono
        </LifecycleTimelineItem>
      </LifecycleTimeline>,
    );

    const [current, rest, toned] = [...container.querySelectorAll('li > span')] as HTMLElement[];
    expect(current!.className).toContain('bg-iwana-primary text-white');
    expect(current!.className).toContain('dark:bg-iwana-primary-300');
    expect(rest!.className).toContain('bg-iwana-primary-100 text-iwana-primary');
    expect(rest!.className).toContain('dark:bg-dark-surface-4');
    expect(toned!.className).toContain('bg-warning-50 text-warning-700');
    expect(toned!.className).not.toContain('bg-iwana-primary text-white');
  });

  it('sin limit muestra todo y no ofrece «Ver todo»', () => {
    render(
      <LifecycleTimeline aria-label="Historia">
        {Array.from({ length: 8 }, (_, i) => (
          <LifecycleTimelineItem key={i} icon={icon}>
            Evento {i + 1}
          </LifecycleTimelineItem>
        ))}
      </LifecycleTimeline>,
    );

    expect(container.querySelectorAll('li')).toHaveLength(8);
    expect(container.querySelector('button')).toBeNull();
  });

  it('con limit pliega los eventos de más y «Ver todo (N eventos)» los muestra, con aria-expanded y aria-controls', () => {
    render(
      <LifecycleTimeline aria-label="Historia" limit={5}>
        {Array.from({ length: 8 }, (_, i) => (
          <LifecycleTimelineItem key={i} icon={icon}>
            Evento {i + 1}
          </LifecycleTimelineItem>
        ))}
      </LifecycleTimeline>,
    );

    const toggle = () => container.querySelector('button')!;
    expect(container.querySelectorAll('li')).toHaveLength(5);
    expect(container.textContent).toContain('8 eventos · se muestran 5');
    expect(toggle().textContent).toBe('Ver todo (8 eventos)');
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(toggle().getAttribute('aria-controls')).toBe(container.querySelector('ol')!.id);

    act(() => toggle().click());
    expect(container.querySelectorAll('li')).toHaveLength(8);
    expect(toggle().textContent).toBe('Ver solo los últimos 5');
    expect(toggle().getAttribute('aria-expanded')).toBe('true');

    act(() => toggle().click());
    expect(container.querySelectorAll('li')).toHaveLength(5);
  });

  it('con limit y pocos eventos no ofrece el botón', () => {
    render(
      <LifecycleTimeline aria-label="Historia" limit={5}>
        <LifecycleTimelineItem icon={icon}>Uno</LifecycleTimelineItem>
      </LifecycleTimeline>,
    );

    expect(container.querySelector('button')).toBeNull();
  });
});
