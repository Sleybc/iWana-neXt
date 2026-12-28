'use client';

import { Suspense, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { SettingsLayout, StatusPage } from '@iwana/ui';
import { usePermissions } from '@/components/access-control/permissions-context';
import { getActiveSettingsTab, isSettingsRouteDenied } from './settings-active';
import { getSettingsTabs, getVisibleSettingsAreas } from './settings-map';
import { RULES_SETTINGS_PATH } from './rules/rules-settings-params';
import { useArrivalFocus } from './use-arrival-focus';

/** Tablas y editores que usan toda la columna; el resto se queda en 768 px (spec §13, «Ancho»). */
const WIDE_ROUTES = [
  '/dashboard/settings/access',
  '/dashboard/settings/branding',
  '/dashboard/settings/calendar',
  RULES_SETTINGS_PATH,
];

/** Ancla de la URL en la ruta actual; `null` mientras no se haya leído. */
function useLocationHash(pathname: string) {
  const [location, setLocation] = useState<{ pathname: string; hash: string } | null>(null);

  useEffect(() => {
    const read = () => setLocation({ pathname, hash: window.location.hash });
    read();
    window.addEventListener('hashchange', read);
    window.addEventListener('popstate', read);
    return () => {
      window.removeEventListener('hashchange', read);
      window.removeEventListener('popstate', read);
    };
  }, [pathname]);

  // Dentro de la misma ruta el router cambia el ancla sin emitir evento: se toma del enlace.
  const onClick = (event: MouseEvent) => {
    const anchor = (event.target as Element).closest('a[href]');
    if (anchor instanceof HTMLAnchorElement && anchor.pathname === pathname) {
      setLocation({ pathname, hash: anchor.hash });
    }
  };

  return [location?.pathname === pathname ? location.hash : null, onClick] as const;
}

function SettingsFrame({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const tab = useSearchParams().get('tab');
  const { status, hasPermission } = usePermissions();
  const [hash, onClick] = useLocationHash(pathname);
  const contentRef = useRef<HTMLDivElement>(null);
  const areas = getVisibleSettingsAreas(hasPermission);
  // Solo con los permisos confirmados; cargando o degradado deciden la pantalla y el API.
  const denied = status === 'ready' && isSettingsRouteDenied(pathname, hasPermission);

  useArrivalFocus(contentRef, `${pathname}?${tab ?? ''}`, hash);

  return (
    <div onClick={onClick}>
      <SettingsLayout
        areas={getSettingsTabs(areas)}
        activeItemId={denied ? undefined : getActiveSettingsTab(areas, pathname, tab)}
        homeHref="/dashboard/settings"
        linkComponent={Link}
        contentWidth={WIDE_ROUTES.includes(pathname) ? 'wide' : 'form'}
      >
        <div ref={contentRef} className="min-w-0">
          {denied ? (
            <StatusPage kind="forbidden" homeHref="/dashboard" linkComponent={Link} />
          ) : (
            children
          )}
        </div>
      </SettingsLayout>
    </div>
  );
}

/** Marco de las subpantallas de Configuración: navegación, permisos y foco (spec §5 y §16). */
export function SettingsShell({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={null}>
      <SettingsFrame>{children}</SettingsFrame>
    </Suspense>
  );
}
