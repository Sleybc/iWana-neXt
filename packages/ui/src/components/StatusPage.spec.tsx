/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { StatusPage } from './StatusPage';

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
const link = () => container.querySelector<HTMLAnchorElement>('a');

describe('StatusPage (§3.17)', () => {
  it('error: h1 con foco, marca iW decorativa, Reintentar y Volver al inicio', () => {
    const onRetry = jest.fn();
    render(<StatusPage kind="error" onRetry={onRetry} homeHref="/dashboard" />);
    const h1 = container.querySelector('h1');
    expect(h1?.textContent).toBe('Algo salió mal');
    expect(h1?.tabIndex).toBe(-1);
    expect(document.activeElement).toBe(h1);
    expect(container.querySelector('[aria-hidden="true"]')?.textContent).toBe('iW');
    const retry = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === 'Reintentar',
    );
    act(() => retry?.click());
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(link()?.getAttribute('href')).toBe('/dashboard');
    expect(link()?.textContent).toBe('Volver al inicio');
    expect(link()?.className).toContain('border-iwana-primary-300'); // secundario junto a Reintentar
  });

  it('error sin onRetry solo ofrece volver al inicio como acción principal', () => {
    render(<StatusPage kind="error" homeHref="/" />);
    expect(container.querySelector('button')).toBeNull();
    expect(link()?.className).toContain('bg-iwana-primary');
  });

  it('no filtra el mensaje ni la traza del error', () => {
    render(<StatusPage kind="error" homeHref="/" />);
    expect(container.textContent).toContain('No pudimos cargar esta pantalla.');
    expect(container.textContent).not.toMatch(/digest|stack|undefined/i);
  });

  it('not-found: título, marca y un solo enlace', () => {
    render(<StatusPage kind="not-found" homeHref="/" />);
    expect(container.querySelector('h1')?.textContent).toBe('No encontramos esta página');
    expect(container.querySelector('[aria-hidden="true"]')?.textContent).toBe('iW');
    expect(container.querySelectorAll('a, button')).toHaveLength(1);
  });

  it('forbidden: icono de escudo decorativo en lugar de la marca', () => {
    render(<StatusPage kind="forbidden" homeHref="/" />);
    expect(container.querySelector('h1')?.textContent).toBe(
      'No tienes permiso para ver esta página',
    );
    expect(container.textContent).not.toContain('iW');
    expect(container.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
  });

  it('acepta el componente de enlace de la app y textos del módulo', () => {
    function AppLink({ href, children, ...rest }: { href: string; children: React.ReactNode }) {
      return (
        <a data-app-link="" href={href} {...rest}>
          {children}
        </a>
      );
    }
    render(
      <StatusPage
        kind="not-found"
        homeHref="/inicio"
        linkComponent={AppLink}
        title="Sin página"
        description="Otro texto"
      />,
    );
    expect(link()?.hasAttribute('data-app-link')).toBe(true);
    expect(container.querySelector('h1')?.textContent).toBe('Sin página');
    expect(container.textContent).toContain('Otro texto');
  });
});
