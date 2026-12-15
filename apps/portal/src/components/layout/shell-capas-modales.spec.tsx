import React, { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { AccessPermissionKey, UserRole } from '@iwana/shared';
import { OperationalSidePeek, ShellLayout, TooltipProvider } from '@iwana/ui';
import { Sidebar } from './Sidebar';
import { TopHeader } from './TopHeader';

// §3.16 req. 4 y §3.6: bajo un peek (el panel lateral de los cajones del portal) el menú lateral y la
// cabecera quedan `inert`. Antes lo hacía el evento `PORTAL_MODAL_DRAWER_STATE_EVENT`; hoy lo hace el
// registro de capas del DS, y esta spec monta el marco real con el menú y la cabecera reales del portal.

jest.mock('next/navigation', () => ({ usePathname: () => '/dashboard' }));
jest.mock('./nav-counters', () => ({ useNavCounters: () => ({}) }));
jest.mock('@/components/auth/AuthProvider', () => {
  // Referencia estable: el hook real devuelve la misma identidad entre renders (guarda jest-context-mocks-stable).
  const auth = { user: { role: UserRole.SUPPORT } };
  return { useAuth: () => auth };
});
jest.mock('@/components/access-control/permissions-context', () => {
  const permissions = new Set<string>(['portal.search.use']);
  const context = {
    status: 'ready',
    effectivePermissions: permissions,
    hasPermission: (permission: string) => permissions.has(permission),
    hasAnyPermission: () => true,
    retry: () => undefined,
  };
  return { usePermissions: () => context };
});
jest.mock('next/link', () => {
  return function MockLink({
    children,
    href,
    ...props
  }: React.PropsWithChildren<{ href: string }>) {
    return (
      <a href={href} {...props}>
        {children}
      </a>
    );
  };
});
jest.mock('./TenantSeal', () => ({ TenantSeal: () => <span /> }));
jest.mock('@/components/search/GlobalSearch', () => ({
  GlobalSearch: () => <button type="button">Buscar en el portal</button>,
}));
jest.mock('./NotificationBell', () => ({
  NotificationBell: () => <button type="button">Notificaciones</button>,
}));
jest.mock('./DropdownUser', () => ({
  DropdownUser: () => <button type="button">Cuenta</button>,
}));
jest.mock('./ThemeToggle', () => ({
  ThemeToggle: () => <button type="button">Tema</button>,
}));

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

/** Escritorio (≥ lg): el menú es columna de la rejilla, no cajón. */
function mockDesktop() {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: jest.fn().mockImplementation((query: string) => ({
      matches: query.includes('min-width'),
      media: query,
      onchange: null,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      addListener: jest.fn(),
      removeListener: jest.fn(),
      dispatchEvent: jest.fn(),
    })),
  });
}

// jsdom enfoca nodos inertes; el navegador no: se reproduce su regla.
const nativeFocus = HTMLElement.prototype.focus;
function applyInertFocusRule() {
  HTMLElement.prototype.focus = function focus(this: HTMLElement, options?: FocusOptions) {
    if (this.closest('[inert]')) return;
    nativeFocus.call(this, options);
  };
}

function Portal() {
  const [menu, setMenu] = useState(false);
  const [peek, setPeek] = useState(false);
  return (
    <TooltipProvider>
      <ShellLayout
        sidebar={<Sidebar mobileOpen={menu} setMobileOpen={setMenu} profile={null} />}
        header={<TopHeader mobileOpen={menu} setMobileOpen={setMenu} />}
      >
        <button type="button" onClick={() => setPeek(true)}>
          Abrir ficha
        </button>
        <OperationalSidePeek open={peek} onOpenChange={setPeek} title="Ficha del ticket">
          Detalle
        </OperationalSidePeek>
      </ShellLayout>
    </TooltipProvider>
  );
}

const aside = () => document.querySelector<HTMLElement>('aside#sidebar')!;
const header = () => document.querySelector<HTMLElement>('header')!;
const focusables = (root: HTMLElement) =>
  Array.from(root.querySelectorAll<HTMLElement>('a[href], button, input, [tabindex]'));

describe('Shell del portal · menú y cabecera bajo un peek', () => {
  beforeEach(() => {
    localStorage.clear();
    mockDesktop();
    applyInertFocusRule();
  });
  afterEach(() => {
    HTMLElement.prototype.focus = nativeFocus;
  });

  it('con el peek abierto el menú y la cabecera no son enfocables ni accionables; al cerrar se liberan y el foco vuelve al disparador', () => {
    render(<Portal />);
    const trigger = screen.getByRole('button', { name: 'Abrir ficha' });

    expect(focusables(aside()).length).toBeGreaterThan(0);
    expect(focusables(header()).length).toBeGreaterThan(0);
    expect(aside()).not.toHaveAttribute('inert');
    expect(header().closest('[inert]')).toBeNull();

    fireEvent.click(trigger);
    expect(screen.getByRole('dialog', { name: 'Ficha del ticket' })).toBeInTheDocument();

    expect(aside()).toHaveAttribute('inert');
    expect(aside()).toHaveAttribute('aria-hidden', 'true');
    expect(header().closest('[inert]')).not.toBeNull();
    expect(trigger.closest('[inert]')).not.toBeNull();
    // Ningún control del menú ni de la cabecera queda fuera de una rama inerte.
    for (const control of [...focusables(aside()), ...focusables(header())]) {
      expect(control.closest('[inert]')).not.toBeNull();
    }
    // El peek, en cambio, queda fuera de toda rama inerte.
    expect(screen.getByRole('dialog').closest('[inert]')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Cerrar Ficha del ticket' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    expect(aside()).not.toHaveAttribute('inert');
    expect(header().closest('[inert]')).toBeNull();
    expect(trigger.closest('[inert]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});
