/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Button } from './Button';
import { FormActionBar, FormPage, FormPageSection, type FormActionBarProps } from './FormPage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type ObserverCallback = (entries: Array<Partial<IntersectionObserverEntry>>) => void;
const observers: Array<{ target: Element; callback: ObserverCallback }> = [];

class FakeIntersectionObserver {
  private callback: ObserverCallback;
  constructor(callback: ObserverCallback) {
    this.callback = callback;
  }
  observe(target: Element) {
    observers.push({ target, callback: this.callback });
  }
  disconnect() {}
  unobserve() {}
  takeRecords() {
    return [];
  }
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  observers.length = 0;
  (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver =
    FakeIntersectionObserver;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  delete (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver;
  document.documentElement.style.removeProperty('--bar-h');
});

function render(
  bar: Partial<FormActionBarProps> = {},
  page: { busy?: boolean; dirty?: boolean; onSubmit?: () => void } = {},
) {
  act(() =>
    root.render(
      <>
        <h1 id="titulo">Registrar suscriptor</h1>
        <FormPage
          labelledBy="titulo"
          busy={page.busy ?? false}
          dirty={page.dirty ?? false}
          {...(page.onSubmit ? { onSubmit: page.onSubmit } : {})}
          actions={
            <FormActionBar
              message=""
              secondary={<Button variant="secondary">Cancelar</Button>}
              primary={<Button type="submit">Crear suscriptor</Button>}
              {...bar}
            />
          }
        >
          <FormPageSection title="Titular" description="Datos de la persona.">
            <input aria-label="Nombre" />
          </FormPageSection>
        </FormPage>
      </>,
    ),
  );
}

const form = () => container.querySelector('form')!;
const bar = () => container.querySelector<HTMLElement>('[data-form-action-bar]')!;
const observe = (target: Element, entry: Partial<IntersectionObserverEntry>) =>
  act(() => {
    observers.filter((item) => item.target === target).forEach((item) => item.callback([entry]));
  });

describe('FormPage, FormPageSection y FormActionBar (§3.13)', () => {
  it('es un form noValidate nombrado por el título, con la columna a 768 px y una Card por sección', () => {
    render();

    expect(form().noValidate).toBe(true);
    expect(form().getAttribute('aria-labelledby')).toBe('titulo');
    expect(form().firstElementChild!.className).toContain('max-w-3xl');
    const section = container.querySelector('[role="group"]')!;
    expect(section.getAttribute('aria-labelledby')).toBe(section.querySelector('h3')!.id);
    expect(section.querySelector('h3')!.textContent).toBe('Titular');
    expect(section.textContent).toContain('Datos de la persona.');
  });

  it('el centinela va justo antes de la barra y es decorativo', () => {
    render();

    const sentinel = bar().previousElementSibling!;
    expect(sentinel.getAttribute('aria-hidden')).toBe('true');
    expect(sentinel.className).toContain('h-px');
  });

  it('la barra es la receta del contrato: sticky, borde y sombra de reposo, sin fijar', () => {
    render();

    expect(bar().className).toContain('sticky bottom-0 z-(--z-sticky)');
    expect(bar().className).toContain('shadow-iwana-rest');
    expect(bar().getAttribute('data-stuck')).toBe('false');
    expect(bar().firstElementChild!.className).toContain('max-w-3xl');
  });

  it('el mensaje es un status siempre en el árbol, también vacío', () => {
    render({ message: '' });
    const status = () => bar().querySelector('[role="status"]')!;
    expect(status().textContent).toBe('');

    render({ message: 'Cambios sin guardar' });
    expect(status().textContent).toBe('Cambios sin guardar');
  });

  it('la acción destructiva va a la izquierda con nombre accesible y rótulo sr-only bajo sm', () => {
    const onClick = jest.fn();
    render({ destructive: { label: 'Eliminar etiqueta', onClick } });

    const destructive = bar().querySelector('button')!;
    expect(destructive.getAttribute('aria-label')).toBe('Eliminar etiqueta');
    expect(destructive.className).toContain('sm:mr-auto');
    expect(destructive.className).toContain('max-sm:w-11');
    expect(destructive.querySelector('span')!.className).toContain('max-sm:sr-only');
    act(() => destructive.click());
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('se fija cuando el formulario está en pantalla y su final queda debajo; publica --bar-h', () => {
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, value: 72 });
    render();

    observe(form(), { isIntersecting: true });
    observe(bar().previousElementSibling!, {
      isIntersecting: false,
      boundingClientRect: { top: 900 } as DOMRectReadOnly,
    });

    expect(bar().getAttribute('data-stuck')).toBe('true');
    expect(document.documentElement.style.getPropertyValue('--bar-h')).toBe('72px');

    // Llegó al final: el centinela entra en pantalla.
    observe(bar().previousElementSibling!, { isIntersecting: true });
    expect(bar().getAttribute('data-stuck')).toBe('false');
    expect(document.documentElement.style.getPropertyValue('--bar-h')).toBe('0px');
    delete (HTMLElement.prototype as { offsetHeight?: number }).offsetHeight;
  });

  it('un formulario que cabe en pantalla no se fija nunca', () => {
    render();

    observe(form(), { isIntersecting: true });
    observe(bar().previousElementSibling!, { isIntersecting: true });

    expect(bar().getAttribute('data-stuck')).toBe('false');
  });

  it('busy: form aria-busy, columna inert y el reenvío se ignora', () => {
    const onSubmit = jest.fn();
    render({}, { busy: true, onSubmit });

    expect(form().getAttribute('aria-busy')).toBe('true');
    expect(form().firstElementChild!.hasAttribute('inert')).toBe(true);
    act(() => {
      form().dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('Enter en un campo pasa el foco al botón de envío de la barra antes de enviar', () => {
    const onSubmit = jest.fn();
    render({}, { onSubmit });
    container.querySelector<HTMLInputElement>('input')!.focus();

    act(() => {
      form().dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    expect(document.activeElement).toBe(bar().querySelector('[type="submit"]'));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('dirty (§3.41.6): activa la guardia de salida y sin dirty no hay aviso ni diálogo', () => {
    render({}, { dirty: false });
    const calm = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(calm);
    expect(calm.defaultPrevented).toBe(false);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();

    render({}, { dirty: true });
    const guarded = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(guarded);
    expect(guarded.defaultPrevented).toBe(true);
  });

  it('FormPageSection: el título es h3 por defecto y titleAs lo cambia', () => {
    act(() =>
      root.render(
        <>
          <FormPageSection title="Uno">
            <input aria-label="a" />
          </FormPageSection>
          <FormPageSection title="Dos" titleAs="h2">
            <input aria-label="b" />
          </FormPageSection>
        </>,
      ),
    );

    expect(container.querySelector('h3')?.textContent).toBe('Uno');
    expect(container.querySelector('h2')?.textContent).toBe('Dos');
  });
});
