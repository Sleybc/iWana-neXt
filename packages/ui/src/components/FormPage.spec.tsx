/** @jest-environment jsdom */
import { act, type MouseEvent } from 'react';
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

  const primary = () => bar().querySelector<HTMLButtonElement>('[type="submit"]')!;
  const submit = () =>
    act(() => {
      form().dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
  const shortScreen = () =>
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: (media: string) => ({
        matches: media.includes('max-height'),
        media,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }),
    });
  const reachStuck = () => {
    observe(form(), { isIntersecting: true });
    observe(bar().previousElementSibling!, {
      isIntersecting: false,
      boundingClientRect: { top: 900 } as DOMRectReadOnly,
    });
  };

  it('sin las props nuevas la barra no cambia: clases, estructura, envío y pantalla baja', () => {
    shortScreen();
    const onSubmit = jest.fn();
    // `preventDefault`: jsdom no implementa el envío nativo del formulario.
    const onClick = jest.fn((event: MouseEvent) => event.preventDefault());
    // `RegularizeProvisioningClient` ya pone `aria-disabled` a mano: no lo bloquea la barra.
    render(
      {
        primary: (
          <Button type="submit" aria-disabled onClick={onClick}>
            Regularizar
          </Button>
        ),
      },
      { onSubmit },
    );

    expect(bar().className).toContain('sticky bottom-0 z-(--z-sticky) -mx-4 border-t');
    expect(bar().children).toHaveLength(1);
    expect(bar().hasAttribute('data-blocked')).toBe(false);
    expect(primary().hasAttribute('aria-describedby')).toBe(false);
    reachStuck();
    expect(bar().getAttribute('data-stuck')).toBe('true');
    act(() => primary().click());
    expect(onClick).toHaveBeenCalledTimes(1);
    submit();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    delete (window as { matchMedia?: unknown }).matchMedia;
  });

  it('blocked con motivo: visible, enlazado, sin clic ni envío y sin perder el foco', () => {
    const onSubmit = jest.fn();
    const onClick = jest.fn();
    render(
      {
        blocked: 'No hay cambios para guardar',
        primary: (
          <Button type="submit" onClick={onClick}>
            Guardar cambios
          </Button>
        ),
      },
      { onSubmit },
    );

    expect(primary().getAttribute('aria-disabled')).toBe('true');
    expect(primary().disabled).toBe(false);
    const reason = document.getElementById(primary().getAttribute('aria-describedby')!)!;
    expect(reason.textContent).toBe('No hay cambios para guardar');
    expect(reason.className).not.toContain('sr-only');
    primary().focus();
    act(() => primary().click());
    submit();
    expect(onClick).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(primary());

    // Enter en un campo: ni envía ni mueve el foco.
    const field = container.querySelector<HTMLInputElement>('input')!;
    field.focus();
    submit();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(field);
  });

  it('blocked={true}: conserva el aria-describedby de la primaria y no repite el motivo', () => {
    render({
      blocked: true,
      primary: (
        <Button type="submit" aria-describedby="error-resumen">
          Guardar cambios
        </Button>
      ),
    });

    expect(primary().getAttribute('aria-describedby')).toBe('error-resumen');
    expect(bar().querySelectorAll('p')).toHaveLength(1);
  });

  it('summary va encima de los botones y --bar-h incluye su alto', () => {
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) {
        return this.querySelector('[data-resumen]') ? 200 : 72;
      },
    });
    render({ summary: <div data-resumen="">Resumen</div> });

    expect(bar().firstElementChild!.textContent).toBe('Resumen');
    reachStuck();
    expect(document.documentElement.style.getPropertyValue('--bar-h')).toBe('200px');
    delete (HTMLElement.prototype as { offsetHeight?: number }).offsetHeight;
  });

  it('pinned={false}: va en el flujo y no se fija', () => {
    render({ pinned: false });

    expect(bar().className).not.toContain('sticky');
    expect(observers).toHaveLength(0);
    expect(bar().getAttribute('data-stuck')).toBe('false');

    render({ pinned: true });
    reachStuck();
    expect(bar().getAttribute('data-stuck')).toBe('true');
    render({ pinned: false });
    expect(document.documentElement.style.getPropertyValue('--bar-h')).toBe('0px');
  });

  it('con menos de 480 px de alto, pinned o summary no fijan la barra', () => {
    shortScreen();
    render({ pinned: true });
    expect(bar().className).not.toContain('sticky');

    render({ summary: <p>Resumen</p> });
    expect(bar().className).not.toContain('sticky');
    delete (window as { matchMedia?: unknown }).matchMedia;
  });

  it('la columna deja su límite de 768 px solo dentro de SettingsLayout', () => {
    render();

    const column = form().firstElementChild!;
    expect(column.classList).toContain('max-w-3xl');
    expect(column.classList).toContain('in-data-settings-content:max-w-none');
  });

  it('dentro de SettingsLayout resumen, motivo y botones usan todo el ancho de la barra', () => {
    render({ summary: <p>Resumen</p>, blocked: 'No hay cambios para guardar' });

    expect(bar().children).toHaveLength(3);
    Array.from(bar().children).forEach((child) => {
      expect(child.classList).toContain('max-w-3xl');
      expect(child.classList).toContain('in-data-settings-content:max-w-none');
    });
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
