/** @jest-environment jsdom */
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { Badge } from './Badge';
import { Button } from './Button';
import { EntityHeader, type EntityHeaderProps } from './EntityHeader';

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

function render(props: Partial<EntityHeaderProps> = {}) {
  act(() =>
    root.render(
      <EntityHeader
        name="María del Carmen Ruiz"
        status={<Badge variant="success">Activo</Badge>}
        subtitle="Persona natural · Residencial"
        breadcrumbs={[
          { label: 'Suscriptores', href: '/suscriptores' },
          { label: 'María del Carmen Ruiz' },
        ]}
        meta={<Badge size="md">Prioritario</Badge>}
        actions={<Button>Registrar</Button>}
        {...props}
      />,
    ),
  );
}

describe('EntityHeader (§3.14)', () => {
  it('el nombre es el h1 de la página, enfocable por código, y lleva el estado al lado', () => {
    const headingRef = createRef<HTMLHeadingElement>();
    render({ headingRef });

    const h1 = container.querySelector('h1')!;
    expect(h1.textContent).toBe('María del Carmen Ruiz');
    expect(h1.getAttribute('tabindex')).toBe('-1');
    expect(headingRef.current).toBe(h1);
    expect(h1.parentElement!.textContent).toContain('Activo');
  });

  it('migas: nav con nombre, enlaces anteriores y la última con aria-current="page" sin enlace', () => {
    render();

    const nav = container.querySelector('nav')!;
    expect(nav.getAttribute('aria-label')).toBe('Ruta de navegación');
    const links = nav.querySelectorAll('a');
    expect(links).toHaveLength(1);
    expect(links[0]!.getAttribute('href')).toBe('/suscriptores');
    const current = nav.querySelector('[aria-current="page"]')!;
    expect(current.tagName).toBe('SPAN');
    expect(nav.querySelectorAll('svg[aria-hidden="true"]')).toHaveLength(1);
  });

  it('la baldosa es decorativa (aria-hidden) con las iniciales del nombre', () => {
    render();

    const avatar = container.querySelector('header div[aria-hidden="true"]')!;
    expect(avatar.textContent).toBe('MR');
    expect(avatar.className).toContain('rounded-2xl');
    expect(avatar.className).toContain('size-12');
  });

  it('muestra subtítulo, metadatos y acciones', () => {
    render();

    expect(container.textContent).toContain('Persona natural · Residencial');
    expect(container.textContent).toContain('Prioritario');
    expect(container.querySelector('button')!.textContent).toBe('Registrar');
  });

  it('compact: sin migas, subtítulo ni metadatos; baldosa menor y nombre text-lg en h2', () => {
    render({ compact: true });

    expect(container.querySelector('nav')).toBeNull();
    expect(container.textContent).not.toContain('Persona natural');
    expect(container.textContent).not.toContain('Prioritario');
    const heading = container.querySelector('h2')!;
    expect(heading.className).toContain('text-lg');
    expect(container.querySelector('h1')).toBeNull();
    expect(container.querySelector('header div[aria-hidden="true"]')!.className).toContain(
      'size-9',
    );
    expect(container.querySelector('button')!.textContent).toBe('Registrar');
  });

  it('headingLevel cambia el nivel sin tocar el aspecto', () => {
    render({ headingLevel: 3 });

    expect(container.querySelector('h3')!.className).toContain('text-2xl');
  });

  it('usa el linkComponent de la app en las migas', () => {
    function AppLink({ href, ...rest }: { href: string; children?: React.ReactNode }) {
      return <a data-app-link="" href={href} {...rest} />;
    }
    render({ linkComponent: AppLink });

    expect(container.querySelector('a[data-app-link]')!.getAttribute('href')).toBe('/suscriptores');
  });

  it('loading pinta un skeleton con status y sin nombre inventado', () => {
    render({ loading: true });

    expect(container.querySelector('[role="status"]')!.textContent).toBe('Cargando…');
    expect(container.querySelector('h1')).toBeNull();
    expect(container.textContent).not.toContain('María');
  });

  it('v2.35 E3a: el subtítulo va en la fila del nombre y el estado, sin mt-1', () => {
    render();

    const row = container.querySelector('h1')!.parentElement!;
    const subtitle = Array.from(row.querySelectorAll('p')).find((p) =>
      p.textContent?.includes('Persona natural'),
    )!;
    expect(subtitle).toBeDefined();
    expect(row.className).toContain('flex-wrap');
    expect(subtitle.className).not.toContain('mt-1');
  });

  it('v2.35 E3b: el contenedor de acciones envuelve, para que ninguna salga del viewport', () => {
    render();

    const actions = container.querySelector('button')!.parentElement!;
    expect(actions.className).toContain('flex-wrap');
  });

  it('v2.35 E3c: el enlace de miga tiene objetivo táctil de 44 px con puntero grueso', () => {
    render();

    const link = container.querySelector('nav a')!;
    expect(link.className).toContain('inline-flex');
    expect(link.className).toContain('pointer-coarse:min-h-11');
  });
});
