// apps/web/src/components/layout/platform-nav.ts
import type { ComponentType } from 'react';
import {
  Building2,
  ClipboardList,
  ContactRound,
  LayoutDashboard,
  Settings,
  Users,
} from 'lucide-react';
import { PLATFORM_USERS_SEARCH_SECTION, PlatformRole } from '@iwana/shared';
import { useAuth } from '@/components/auth/AuthProvider';
import { PLATFORM_UI_COPY } from '@/lib/platform-ui-copy';

export interface PlatformNavItem {
  href: string;
  label: string;
  icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  /** Área que nombra «Ir a» en la búsqueda (§3.38); el menú de la consola es plano. */
  area: string;
  systemAdminOnly?: boolean;
}

/**
 * Menú de la consola: fuente única del menú lateral y de «Ir a» de la búsqueda global (§3.38).
 * Los rótulos son los de hoy; renombrarlos es una decisión del dueño pendiente (riesgo 233).
 */
export const platformNavItems: readonly PlatformNavItem[] = [
  {
    href: '/dashboard',
    label: PLATFORM_UI_COPY.navigation.home,
    icon: LayoutDashboard,
    area: 'Página principal',
  },
  {
    href: '/tenants',
    label: PLATFORM_UI_COPY.navigation.tenants,
    icon: Building2,
    area: 'Plataforma',
  },
  {
    href: PLATFORM_USERS_SEARCH_SECTION.route,
    label: PLATFORM_UI_COPY.navigation.users,
    icon: Users,
    area: 'Plataforma',
  },
  {
    href: '/users',
    label: PLATFORM_UI_COPY.users.title,
    icon: ContactRound,
    area: 'Plataforma',
    systemAdminOnly: true,
  },
  {
    href: '/audit-logs',
    label: PLATFORM_UI_COPY.navigation.audit,
    icon: ClipboardList,
    area: 'Plataforma',
  },
  {
    href: '/settings',
    label: PLATFORM_UI_COPY.navigation.settings,
    icon: Settings,
    area: 'Plataforma',
  },
];

/** Ítems que el rol ve; mientras la sesión se resuelve no aparece lo exclusivo de administradores. */
export function useVisiblePlatformNavItems(): PlatformNavItem[] {
  const { user } = useAuth();
  return platformNavItems.filter(
    (item) => !item.systemAdminOnly || user?.role === PlatformRole.SYSTEM_ADMIN,
  );
}
