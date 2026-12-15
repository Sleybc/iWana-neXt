/** @jest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { act, useState } from 'react';
import { installViewport, mount, type Mounted } from '../lib/sidebar-testing';
import { ShellHeader } from './ShellHeader';
import { SidebarGroup, SidebarItem, SidebarNav } from './SidebarNav';
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle } from './Dialog';
import { ConfirmDialog } from './ConfirmDialog';
import { OperationalSidePeek } from './OperationalSidePeek';
import { ShellLayout } from './ShellLayout';

// §3.16: bajo un Dialog u OperationalSidePeek el contenido del shell (cabecera y main) queda inert,
// sin que cada pantalla lo cablee. Con capas apiladas, cerrar la superior no lo libera.

function Shell({ dialog, peek }: { dialog: boolean; peek: boolean }) {
  return (
    <ShellLayout sidebar={<aside>menú</aside>} header={<header>cabecera</header>}>
      <p>pantalla</p>
      <Dialog open={dialog} onOpenChange={() => undefined}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>Confirmar</DialogTitle>
          </DialogHeader>
          <DialogBody>cuerpo</DialogBody>
        </DialogContent>
      </Dialog>
      <OperationalSidePeek open={peek} onOpenChange={() => undefined} title="Ficha">
        detalle
      </OperationalSidePeek>
    </ShellLayout>
  );
}

let view: Mounted;
beforeEach(() => {
  view = mount();
});
afterEach(() => view.unmount());

const content = () => document.querySelector('main')!.parentElement as HTMLElement;
const dialogEl = () => document.querySelector<HTMLElement>('[role="dialog"]');
const show = (dialog: boolean, peek: boolean) => view.render(<Shell dialog={dialog} peek={peek} />);

describe('ShellLayout · capas del DS aíslan el exterior', () => {
  it('Dialog abierto vuelve inert la cabecera y el main, y los libera al cerrar', () => {
    show(false, false);
    expect(content().hasAttribute('inert')).toBe(false);
    show(true, false);
    expect(content().hasAttribute('inert')).toBe(true);
    expect(dialogEl()).not.toBeNull();
    show(false, false);
    expect(content().hasAttribute('inert')).toBe(false);
  });

  it('OperationalSidePeek abierto vuelve inert el contenido', () => {
    show(false, false);
    show(false, true);
    expect(content().hasAttribute('inert')).toBe(true);
    show(false, false);
    expect(content().hasAttribute('inert')).toBe(false);
  });

  it('con un Dialog sobre un side peek, cerrar el diálogo no libera el contenido', () => {
    show(true, true);
    show(false, true);
    expect(content().hasAttribute('inert')).toBe(true);
    show(false, false);
    expect(content().hasAttribute('inert')).toBe(false);
  });

  it('Tab no sale del Dialog', () => {
    show(true, false);
    const dialog = dialogEl()!;
    const buttons = dialog.querySelectorAll('button');
    const last = buttons[buttons.length - 1]!;
    last.focus();
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }),
    );
    expect(dialog.contains(document.activeElement)).toBe(true);
  });
});

function MenuShell({ dialog, peek = false }: { dialog: boolean; peek?: boolean }) {
  const [menu, setMenu] = useState(false);
  return (
    <ShellLayout
      sidebar={
        <SidebarNav
          open={menu}
          onOpenChange={setMenu}
          logo={<span />}
          homeHref="/"
          homeLabel="Inicio"
        >
          <SidebarGroup id="g">
            <SidebarItem href="/a" label="Clientes" icon={() => <svg />} />
          </SidebarGroup>
        </SidebarNav>
      }
      header={<ShellHeader menuOpen={menu} onMenuOpenChange={setMenu} />}
    >
      <nav aria-label="Subnavegación del módulo">subnav</nav>
      <Dialog open={dialog} onOpenChange={() => undefined}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>Confirmar</DialogTitle>
          </DialogHeader>
        </DialogContent>
      </Dialog>
      <OperationalSidePeek open={peek} onOpenChange={() => undefined} title="Ficha">
        detalle
      </OperationalSidePeek>
    </ShellLayout>
  );
}

describe('ShellLayout · el menú y el subnav bajo una capa modal (§3.16 req. 4, §3.6)', () => {
  const aside = () => document.querySelector('aside')!;
  let viewport: ReturnType<typeof installViewport>;
  beforeEach(() => {
    viewport = installViewport(true);
  });
  afterEach(() => viewport.restore());

  it('el aside de escritorio queda inert bajo un Dialog y se libera al cerrar', () => {
    view.render(<MenuShell dialog={false} />);
    expect(aside().hasAttribute('inert')).toBe(false);
    view.render(<MenuShell dialog />);
    expect(aside().hasAttribute('inert')).toBe(true);
    view.render(<MenuShell dialog={false} />);
    expect(aside().hasAttribute('inert')).toBe(false);
  });

  it('un OperationalSidePeek vuelve inert el aside y la cabecera de escritorio y los libera al cerrar', () => {
    view.render(<MenuShell dialog={false} peek={false} />);
    const header = document.querySelector('header')!;
    expect(aside().hasAttribute('inert')).toBe(false);
    expect(header.closest('[inert]')).toBeNull();
    view.render(<MenuShell dialog={false} peek />);
    expect(aside().hasAttribute('inert')).toBe(true);
    expect(aside().getAttribute('aria-hidden')).toBe('true');
    expect(header.closest('[inert]')).not.toBeNull();
    view.render(<MenuShell dialog={false} peek={false} />);
    expect(aside().hasAttribute('inert')).toBe(false);
    expect(header.closest('[inert]')).toBeNull();
  });

  it('el subnav del módulo (dentro del main) queda inert bajo un Dialog', () => {
    view.render(<MenuShell dialog />);
    const subnav = document.querySelector('nav[aria-label="Subnavegación del módulo"]')!;
    expect(subnav.closest('[inert]')).not.toBeNull();
  });

  it('el cajón móvil abierto solo no se vuelve inert a sí mismo', async () => {
    viewport.set(false);
    view.render(<MenuShell dialog={false} />);
    const button = document.querySelector<HTMLButtonElement>(
      'header button[aria-label="Abrir menú de navegación"]',
    )!;
    await act(async () => button.click());
    expect(aside().getAttribute('data-open')).toBe('true');
    expect(aside().hasAttribute('inert')).toBe(false);
    expect(content().hasAttribute('inert')).toBe(true);
  });
});

function NestedShell({ open, confirm = false }: { open: boolean; confirm?: boolean }) {
  return (
    <ShellLayout sidebar={<aside>menú</aside>} header={<header>cabecera</header>}>
      <button type="button">Crear cuenta</button>
      {open ? (
        <Dialog open onOpenChange={() => undefined}>
          <DialogContent size="sm">
            <DialogHeader>
              <DialogTitle>Cuenta creada</DialogTitle>
            </DialogHeader>
            <button type="button">Cerrar</button>
            <ConfirmDialog
              open={confirm}
              title="Cerrar"
              description="Se pierde la clave"
              cancelLabel="Seguir"
              confirmLabel="Cerrar definitivamente"
              onOpenChange={() => undefined}
              onConfirm={() => undefined}
            />
          </DialogContent>
        </Dialog>
      ) : null}
    </ShellLayout>
  );
}

// jsdom enfoca nodos inertes; el navegador no: se reproduce su regla.
function withInertFocusRule(run: () => void): void {
  const nativeFocus = HTMLElement.prototype.focus;
  HTMLElement.prototype.focus = function focus(this: HTMLElement, options?: FocusOptions) {
    if (this.closest('[inert]')) return;
    nativeFocus.call(this, options);
  };
  try {
    run();
  } finally {
    HTMLElement.prototype.focus = nativeFocus;
  }
}

describe('ShellLayout · capas anidadas que se cierran juntas (§3.16 req. 4)', () => {
  it('el foco vuelve al disparador original y el contenido deja de ser inert', () => {
    withInertFocusRule(() => {
      view.render(<NestedShell open={false} />);
      const trigger = document.querySelector<HTMLButtonElement>('main button')!;
      trigger.focus();
      view.render(<NestedShell open />);
      // La confirmación se abre desde un control del diálogo, que se desmonta con él.
      const closeButton = document.querySelector<HTMLButtonElement>('[role="dialog"] button')!;
      closeButton.focus();
      view.render(<NestedShell open confirm />);
      expect(content().hasAttribute('inert')).toBe(true);
      view.render(<NestedShell open={false} />);
      expect(content().hasAttribute('inert')).toBe(false);
      expect(document.activeElement).toBe(trigger);
    });
  });

  it('cerrar primero la confirmación y luego el diálogo devuelve el foco al disparador del main', () => {
    withInertFocusRule(() => {
      view.render(<NestedShell open={false} />);
      const trigger = document.querySelector<HTMLButtonElement>('main button')!;
      trigger.focus();
      view.render(<NestedShell open />);
      const closeButton = document.querySelector<HTMLButtonElement>('[role="dialog"] button')!;
      closeButton.focus();
      view.render(<NestedShell open confirm />);
      view.render(<NestedShell open />);
      expect(content().hasAttribute('inert')).toBe(true);
      expect(document.activeElement).toBe(closeButton);
      view.render(<NestedShell open={false} />);
      expect(content().hasAttribute('inert')).toBe(false);
      expect(document.activeElement).toBe(trigger);
    });
  });
});
