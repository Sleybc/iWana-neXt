// apps/web/src/components/layout/Sidebar.tsx
'use client';
import { Suspense } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { APP_VERSION } from '@iwana/shared';
import { Badge, SidebarGroup, SidebarItem, SidebarNav } from '@iwana/ui';
import { usePlatformBrandingAssets } from '@/components/branding/PlatformBrandingProvider';
import { PLATFORM_UI_COPY } from '@/lib/platform-ui-copy';
import { PlatformBrandMark } from './PlatformBrandMark';
import { useVisiblePlatformNavItems } from './platform-nav';

interface SidebarProps {
  /** Cajón bajo `lg` (§3.6): lo abre el botón de menú de la cabecera. */
  mobileOpen: boolean;
  setMobileOpen: (v: boolean) => void;
}

const isItemActive = (pathname: string, href: string) =>
  pathname === href || pathname.startsWith(`${href}/`);

/** Aislado porque usa `usePathname()`: va dentro de `<Suspense>` (Next.js 15+). */
const NavItems = () => {
  const pathname = usePathname();
  const items = useVisiblePlatformNavItems();

  return (
    <SidebarGroup id="plataforma">
      {items.map((item) => (
        <SidebarItem
          key={item.href}
          href={item.href}
          label={item.label}
          icon={item.icon}
          current={isItemActive(pathname, item.href)}
        />
      ))}
    </SidebarGroup>
  );
};

/**
 * Menú lateral de la consola (§3.6 y §3.37): `SidebarNav` con la etiqueta «Plataforma» en su ranura
 * `badge`. El plegado en escritorio vive en `data-nav` de `<html>`: aquí no hay estado.
 */
export const Sidebar = ({ mobileOpen, setMobileOpen }: SidebarProps) => {
  const { branding, logoUrl } = usePlatformBrandingAssets();

  return (
    <SidebarNav
      open={mobileOpen}
      onOpenChange={setMobileOpen}
      linkComponent={Link}
      homeHref="/dashboard"
      homeLabel={PLATFORM_UI_COPY.shell.goHome}
      logo={<PlatformBrandMark logoUrl={logoUrl} density="compact" />}
      brandName={branding.productName}
      badge={<Badge variant="primary">Plataforma</Badge>}
      footer={
        // Versión del sistema, discreta; contraído solo `v{versión}`.
        <p className="flex min-h-11 items-center gap-1 px-3 text-xs text-iwana-neutral-700 lg:in-data-[nav=collapsed]:justify-center lg:in-data-[nav=collapsed]:px-0 dark:text-iwana-neutral-400">
          <span className="lg:in-data-[nav=collapsed]:sr-only">iWana neXt </span>v{APP_VERSION}
        </p>
      }
    >
      <Suspense fallback={null}>
        <NavItems />
      </Suspense>
    </SidebarNav>
  );
};
