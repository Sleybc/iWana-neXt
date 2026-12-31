// apps/portal/src/components/layout/portal-nav.ts
import type { ComponentType } from 'react';
import { AccessPermissionKey, UserRole } from '@iwana/shared';
import {
  BriefcaseBusiness,
  CalendarClock,
  ClipboardList,
  LayoutDashboard,
  LifeBuoy,
  ListChecks,
  Network,
  Package,
  ReceiptText,
  Router,
  Settings,
  Settings2,
  ShieldCheck,
  Tags,
  Truck,
  UserCog,
  UserRound,
  Wallet,
} from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import {
  EXECUTION_ORDERS_READ_PERMISSIONS,
  PENDING_VISITS_READ_PERMISSIONS,
  TASKS_READ_PERMISSIONS,
  TICKETS_READ_PERMISSIONS,
} from '@/components/access-control/permission-groups';
import { usePermissions } from '@/components/access-control/permissions-context';

export interface NavItem {
  /** Ruta canónica y clave estable del ítem (estado activo, contador, búsqueda). */
  href: string;
  label: string;
  icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  allowedRoles?: UserRole[];
  /**
   * Permiso efectivo requerido — mapeo congelado (plan §2 / spec MOD00 §1.2).
   * Un array expresa semántica OR (ítem Operaciones). `undefined` = sin gate
   * (Inicio, siempre visible).
   */
  permission?: AccessPermissionKey | readonly AccessPermissionKey[];
  /** Destino del enlace para quien tiene `permission`; sin él, el enlace va a `href`. */
  landing?: { href: string; permission: AccessPermissionKey };
}

export interface NavGroup {
  /** Identificador estable del grupo (preferencia de plegado); Inicio no lo lleva. */
  id?: string;
  /** Sin encabezado = Inicio, que va solo arriba del menú. */
  group?: string;
  items: NavItem[];
}

export type ItemVisibility = 'visible' | 'hidden' | 'skeleton';

/**
 * Ítems de navegación del portal empresarial del tenant, agrupados por área de
 * trabajo (spec 2026-11-30 §2). Fuente única del menú lateral y de los atajos
 * de la búsqueda global.
 *
 * Visibilidad por ítem: (techo estático `allowedRoles`) AND (permisos
 * efectivos del contexto compartido). Mapeo congelado en el plan §2 y la
 * spec MOD00 §1.2; `crm.customers.*` (deprecadas) no aparecen.
 * HLD-MOD02-DASHBOARD-EMPRESA-v1.0 §4.3
 */
export const navGroups: NavGroup[] = [
  { items: [{ href: '/dashboard', label: 'Inicio', icon: LayoutDashboard }] },
  {
    id: 'ventas-atencion',
    group: 'Ventas y atención',
    items: [
      {
        href: '/dashboard/crm/expedientes',
        label: 'Oportunidades',
        icon: BriefcaseBusiness,
        permission: AccessPermissionKey.CRM_EXPEDIENTES_LIST,
      },
      {
        href: '/dashboard/crm/subscribers',
        label: 'Suscriptores',
        icon: UserRound,
        // Menú por permiso (ADR-120 D6): el listado exige `crm.subscribers.list`.
        permission: AccessPermissionKey.CRM_SUBSCRIBERS_LIST,
      },
      {
        href: '/dashboard/assurance',
        label: 'Mesa de ayuda',
        icon: LifeBuoy,
        permission: TICKETS_READ_PERMISSIONS,
        // El tablero lo lee `assurance.dashboard.read`; Técnico y Contratista entran a su bandeja.
        landing: {
          href: '/dashboard/assurance/tablero',
          permission: AccessPermissionKey.ASSURANCE_DASHBOARD_READ,
        },
      },
    ],
  },
  {
    id: 'campo',
    group: 'Campo',
    items: [
      {
        href: '/dashboard/scheduling',
        label: 'Programación',
        icon: CalendarClock,
        // H-11: quien solo lee solicitudes de visita entra por /dashboard/scheduling y el gate de la
        // raíz lo lleva a Visitas pendientes.
        permission: PENDING_VISITS_READ_PERMISSIONS,
      },
      {
        href: '/dashboard/operations',
        label: 'Operaciones',
        icon: ClipboardList,
        // Menú por permiso (ADR-120 ola 4): cualquier clave de lectura de tareas u OT, o ejecutar.
        permission: [
          ...EXECUTION_ORDERS_READ_PERMISSIONS,
          ...TASKS_READ_PERMISSIONS,
          AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_EXECUTE,
        ],
      },
      {
        href: '/dashboard/inventory',
        label: 'Inventario',
        icon: Package,
        permission: AccessPermissionKey.INVENTORY_STOCK_READ,
      },
      {
        href: '/dashboard/my-unit',
        label: 'Mi unidad',
        icon: Truck,
        permission: AccessPermissionKey.INVENTORY_OWN_UNIT_CONFIRM,
      },
    ],
  },
  {
    id: 'red',
    group: 'Red',
    items: [
      {
        href: '/dashboard/network/provisioning',
        label: 'Aprovisionamiento',
        icon: ListChecks,
        permission: AccessPermissionKey.NETWORK_PROVISIONING_READ,
      },
      {
        href: '/dashboard/network/routers',
        label: 'Routers',
        icon: Router,
        permission: AccessPermissionKey.NETWORK_CATALOG_READ,
      },
      {
        href: '/dashboard/network/ipv4-networks',
        label: 'Redes IPv4',
        icon: Network,
        permission: AccessPermissionKey.NETWORK_CATALOG_READ,
      },
      {
        href: '/dashboard/network/settings',
        label: 'Ajustes de red',
        icon: Settings2,
        permission: AccessPermissionKey.NETWORK_CATALOG_READ,
      },
    ],
  },
  {
    id: 'facturacion',
    group: 'Facturación',
    items: [
      {
        href: '/dashboard/billing/documents',
        label: 'Facturas',
        icon: ReceiptText,
        permission: AccessPermissionKey.BILLING_INVOICES_READ,
      },
      {
        href: '/dashboard/billing/payments',
        label: 'Pagos',
        icon: Wallet,
        permission: AccessPermissionKey.BILLING_PAYMENTS_READ,
      },
    ],
  },
  {
    id: 'administracion',
    group: 'Administración',
    items: [
      {
        href: '/dashboard/settings',
        label: 'Configuración',
        icon: Settings,
        permission: AccessPermissionKey.SETTINGS_READ,
      },
      {
        href: '/dashboard/users',
        label: 'Usuarios',
        icon: UserCog,
        // El listado lo decide `users.read` (ADR-120 ola 7, D-9): ya no hay techo de rol.
        permission: AccessPermissionKey.USERS_READ,
      },
      {
        href: '/dashboard/commercial',
        label: 'Comercial',
        icon: Tags,
        permission: AccessPermissionKey.COMMERCIAL_CATALOG_READ,
      },
      {
        href: '/dashboard/privacy',
        label: 'Privacidad',
        icon: ShieldCheck,
        permission: AccessPermissionKey.PRIVACY_READ,
      },
    ],
  },
];

/** Resolutor de visibilidad por ítem: techo de rol, permisos efectivos, tripwire y carga. */
export function useNavVisibility(): (item: NavItem) => ItemVisibility {
  const { user } = useAuth();
  const { status, effectivePermissions, hasAnyPermission } = usePermissions();

  // Tripwire anti-nav vacía (spec MOD00 §1.5 / CA-DEP-02): fetch exitoso con
  // set vacío en no-ADMIN ("tenant sin corte") → filtrado estático. La nav
  // vacía para no-ADMIN es inaceptable en cualquier estado.
  const isTripwireActive =
    status === 'ready' && effectivePermissions.size === 0 && user?.role !== UserRole.ADMIN;
  // Degradado (el refetch falló) con permisos ya confirmados antes: se decide por ese último
  // conjunto, sin mostrar a nadie lo que su perfil no incluye. Si nunca hubo uno no hay claves con
  // qué decidir: menú mínimo (solo ítems sin gate) para no ofrecer enlaces que den 403 (CA-NAV-05).
  const neverConfirmed = status === 'degraded' && effectivePermissions.size === 0;

  return (item) => {
    if (!item.permission) {
      return 'visible';
    }

    // Techo estático (espejo del @Roles estructural): un permiso efectivo
    // jamás muestra un ítem cuyo techo de rol no lo contempla.
    if (item.allowedRoles) {
      if (!user?.role || !item.allowedRoles.includes(user.role as UserRole)) {
        return 'hidden';
      }
    }

    if (neverConfirmed) {
      return 'hidden';
    }

    if (isTripwireActive) {
      return 'visible';
    }

    if (status === 'loading') {
      return 'skeleton';
    }

    const required = Array.isArray(item.permission) ? item.permission : [item.permission];
    return hasAnyPermission(required) ? 'visible' : 'hidden';
  };
}

/** Destino del enlace de un ítem según los permisos del usuario (`landing`, si aplica). */
export function useNavHref(): (item: NavItem) => string {
  const { hasPermission } = usePermissions();
  return (item) =>
    item.landing && hasPermission(item.landing.permission) ? item.landing.href : item.href;
}

/** Atajos de la búsqueda global: los ítems del menú que el usuario ve ya, con sus mismas etiquetas. */
export function useVisibleNavLinks(): Array<Pick<NavItem, 'href' | 'label'>> {
  const resolveVisibility = useNavVisibility();

  return navGroups
    .flatMap((navGroup) => navGroup.items)
    .filter((item) => resolveVisibility(item) === 'visible')
    .map(({ href, label }) => ({ href, label }));
}
