/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Badge } from './Badge';
import { ListboxOption, type ListboxOptionProps } from './ListboxOption';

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

const base: ListboxOptionProps = {
  id: 'opt-1',
  href: '/suscriptores/1042',
  icon: <svg data-testid="icono" />,
  title: 'María Gómez',
  type: 'Suscriptor',
};

const mount = (props: Partial<ListboxOptionProps> = {}) =>
  act(() => root.render(<ListboxOption {...base} {...props} />));
const option = () => container.querySelector<HTMLAnchorElement>('[role="option"]')!;

describe('ListboxOption', () => {
  it('es un enlace con rol option, fuera del orden de tabulación y sin controles dentro', () => {
    mount();

    expect(option().tagName).toBe('A');
    expect(option().getAttribute('href')).toBe('/suscriptores/1042');
    expect(option().getAttribute('tabindex')).toBe('-1');
    expect(option().id).toBe('opt-1');
    expect(option().querySelector('button, a, input')).toBeNull();
    expect(option().className).toContain('min-h-11');
  });

  it('el nombre sigue el orden título, tipo, estado, detalle, coincidencia con separadores', () => {
    mount({
      status: <Badge variant="success">Activo</Badge>,
      detail: ['Plan Hogar 100', 'Cali'],
      matchLabel: 'Coincide el documento',
    });

    expect(option().textContent).toBe(
      'María Gómez, Suscriptor, Activo, Plan Hogar 100 · , Cali, Coincide el documento',
    );
  });

  it('oculta la pastilla de icono y el separador visual a los lectores', () => {
    mount({ detail: ['Plan', 'Cali'] });

    expect(
      option().querySelector('[data-testid="icono"]')?.parentElement?.getAttribute('aria-hidden'),
    ).toBe('true');
    const separators = Array.from(option().querySelectorAll('[aria-hidden="true"]')).filter(
      (node) => node.textContent?.trim() === '·',
    );
    expect(separators).toHaveLength(1);
  });

  it('resalta solo el título y deja plano el detalle', () => {
    mount({ titleSnippet: 'María <mark>Gómez</mark>', detail: ['Plan <mark>Hogar</mark>'] });

    const marks = option().querySelectorAll('mark');
    expect(marks).toHaveLength(1);
    expect(marks[0]?.textContent).toBe('Gómez');
    expect(option().textContent).toContain('Plan <mark>Hogar</mark>');
    expect(option().textContent).toContain('María Gómez');
  });

  it('activa: aria-selected, barra lima y anillo de foco; inactiva: sin barra', () => {
    mount({ active: true });
    expect(option().getAttribute('aria-selected')).toBe('true');
    expect(option().className).toContain('aria-selected:ring-focus');
    expect(option().querySelector('.bg-iwana-secondary')).not.toBeNull();
    // Barra pegada al borde izquierdo: solo se redondea el lado derecho.
    expect(option().querySelector('.bg-iwana-secondary')?.className).toContain('rounded-r-full');
    expect(option().querySelector('.bg-iwana-secondary')?.className).not.toMatch(
      /(^| )rounded-full/,
    );

    mount({ active: false });
    expect(option().getAttribute('aria-selected')).toBe('false');
    expect(option().querySelector('.bg-iwana-secondary')).toBeNull();
    expect(option().className).toContain('hover:bg-iwana-neutral-100');
  });

  it('deshabilitada: aria-disabled, opacity-60 y el clic no navega ni llega al consumidor', () => {
    const onClick = jest.fn();
    mount({ disabled: true, onClick });
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });

    act(() => {
      option().dispatchEvent(click);
    });
    expect(option().getAttribute('aria-disabled')).toBe('true');
    expect(option().className).toContain('opacity-60');
    expect(click.defaultPrevented).toBe(true);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('habilitada deja pasar el clic al consumidor', () => {
    const onClick = jest.fn();
    mount({ onClick });

    act(() => option().click());
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('sin href también sirve como opción (p. ej. elegir un destinatario)', () => {
    mount({ href: undefined });

    expect(option().hasAttribute('href')).toBe(false);
    expect(option().getAttribute('role')).toBe('option');
  });
});
