/** @jest-environment node */
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from '@jest/globals';
import { Home } from 'lucide-react';
import { SidebarGroup, SidebarItem, SidebarNav, SidebarSubmenu } from './SidebarNav';

describe('SidebarNav en servidor', () => {
  it('renderiza expandido y sin cajón, sin tocar window ni document', () => {
    const html = renderToString(
      <SidebarNav
        open
        onOpenChange={() => undefined}
        logo={<span />}
        homeHref="/"
        homeLabel="Inicio"
      >
        <SidebarGroup id="g" label="Red">
          <SidebarItem href="/a" label="Equipos" icon={Home} />
          <SidebarSubmenu
            label="Usuarios"
            href="/u"
            icon={Home}
            items={[{ href: '/u/a', label: 'Internos' }]}
          />
        </SidebarGroup>
      </SidebarNav>,
    );
    expect(html).toContain('id="sidebar"');
    expect(html).toContain('href="/u"');
    expect(html).not.toContain('data-sidebar-veil');
    expect(html).not.toMatch(/<aside[^>]* inert/);
  });
});
