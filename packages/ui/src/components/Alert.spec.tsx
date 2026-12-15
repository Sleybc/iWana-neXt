/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Alert, AlertTitle } from './Alert';
import { EmptyState } from './EmptyState';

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

const render = (node: React.ReactNode) => act(() => root.render(node));
const first = () => container.firstElementChild as HTMLElement;

describe('Alert placement="shell" (§3.4)', () => {
  it('franja sin radio, sin franja lateral y sin sombra, con borde inferior', () => {
    render(
      <Alert variant="warning" placement="shell" onClose={jest.fn()}>
        <AlertTitle>Sesión por expirar</AlertTitle>
      </Alert>,
    );
    const cls = first().className;
    expect(cls).toContain('rounded-none');
    expect(cls).toContain('border-x-0');
    expect(cls).toContain('border-t-0');
    expect(cls).toContain('md:px-6');
    expect(cls).not.toContain('border-l-4');
    expect(cls).not.toContain('border-l-warning-500');
    expect(cls).not.toContain('shadow');
  });

  it('entra sin role propio (el host es la región viva), salvo role explícito', () => {
    render(
      <Alert variant="primary" placement="shell">
        Mantenimiento
      </Alert>,
    );
    expect(first().hasAttribute('role')).toBe(false);
    render(
      <Alert variant="primary" placement="shell" role="status">
        Mantenimiento
      </Alert>,
    );
    expect(first().getAttribute('role')).toBe('status');
  });

  it('acción y cierre comparten el bloque de salida a la derecha', () => {
    const onClose = jest.fn();
    render(
      <Alert
        variant="warning"
        placement="shell"
        action={<button type="button">Extender sesión</button>}
        onClose={onClose}
      >
        Texto
      </Alert>,
    );
    const outlet = first().querySelector('.ml-auto');
    expect(outlet?.textContent).toBe('Extender sesión');
    const close = outlet?.querySelector<HTMLButtonElement>('[aria-label="Cerrar aviso"]');
    act(() => close?.click());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('inline y page siguen igual: role por tono y franja lateral', () => {
    render(<Alert variant="error">Falló</Alert>);
    expect(first().getAttribute('role')).toBe('alert');
    expect(first().className).toContain('border-l-error-500');
    render(
      <Alert variant="success" placement="page" action={<button type="button">Ver</button>}>
        Listo
      </Alert>,
    );
    expect(first().getAttribute('role')).toBe('status');
    expect(first().className).toContain('mb-4');
  });
});

describe('EmptyState variant (§3.17)', () => {
  it('sin modo heredado: ninguna clase gray-* (§3.41.7 CA-3)', () => {
    render(<EmptyState variant="block" message="Sin datos" title="Sin datos" className="x" />);
    expect(first().outerHTML).not.toMatch(/gray-/);
  });

  it('block: icono de 40 px decorativo, título, frase y una acción', () => {
    render(
      <EmptyState
        variant="block"
        icon={<svg data-testid="i" />}
        title="Aún no hay contactos"
        message="Agrega a la persona que atiende las llamadas."
        action={<button type="button">Agregar contacto</button>}
      />,
    );
    expect(first().className).toContain('py-10');
    expect(first().className).not.toContain('border-t');
    expect(first().querySelector('[aria-hidden="true"]')?.className).toContain('[&_svg]:size-10');
    expect(first().querySelector('p')?.textContent).toBe('Aún no hay contactos');
    expect(first().querySelector('button')?.textContent).toBe('Agregar contacto');
    expect(first().hasAttribute('role')).toBe(false);
  });

  it('compact (§3.41.7): en block baja a py-5, gap-2 e icono de 32 px sin cambiar la jerarquía', () => {
    render(
      <EmptyState
        variant="block"
        size="compact"
        icon={<svg />}
        title="Sin actividad"
        message="No hay movimientos."
      />,
    );
    expect(first().className).toContain('py-5');
    expect(first().className).toContain('gap-2');
    expect(first().className).not.toContain('py-10');
    expect(first().querySelector('[aria-hidden="true"]')?.className).toContain('[&_svg]:size-8');
    expect(first().querySelector('[aria-hidden="true"]')?.className).not.toContain('size-10');
    expect(Array.from(first().querySelectorAll('p')).map((p) => p.textContent)).toEqual([
      'Sin actividad',
      'No hay movimientos.',
    ]);
  });

  it('size por defecto no cambia el block', () => {
    render(<EmptyState variant="block" message="Vacío" />);
    expect(first().className).toContain('py-10');
    expect(first().className).toContain('gap-3');
  });

  it('embedded: baldosa de 48 px bajo una franja, sin borde propio de tarjeta', () => {
    render(<EmptyState variant="embedded" icon={<svg />} message="No encontramos accesos" />);
    expect(first().className).toContain('border-t');
    expect(first().className).toContain('py-12');
    expect(first().querySelector('[aria-hidden="true"]')?.className).toContain('size-12');
  });
});

describe('AlertTitle as (v2.39, D)', () => {
  it('por defecto es h3 y admite h2, h4 y p con el mismo peso y color', () => {
    render(<AlertTitle>Aviso</AlertTitle>);
    expect(container.querySelector('h3')?.className).toContain('text-sm font-semibold');
    for (const tag of ['h2', 'h4', 'p'] as const) {
      render(<AlertTitle as={tag}>Aviso</AlertTitle>);
      const node = container.querySelector(tag);
      expect(node?.textContent).toBe('Aviso');
      expect(node?.className).toContain('text-sm font-semibold');
      expect(container.querySelector('h3')).toBeNull();
    }
  });
});
