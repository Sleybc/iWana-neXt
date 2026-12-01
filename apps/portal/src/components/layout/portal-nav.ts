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
  UserCog,
  UserRound,
  Wallet,
} from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { usePermissions } from '@/components/access-control/permissions-context';

export interface NavItem {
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
        permission: AccessPermissionKey.CRM_EXPEDIENTES_READ,
      },
      {
        href: '/dashboard/crm/subscribers',
        label: 'Suscriptores',
        icon: UserRound,
        // Espejo del @Roles de `GET /crm/subscribers` (subscribers.controller.ts): auditor y técnico
        // tienen el permiso en sus perfiles, pero el listado los rechaza con 403.
        allowedRoles: [
          UserRole.ADMIN,
          UserRole.NOC,
          UserRole.SALES,
          UserRole.SUPPORT,
          UserRole.ACCOUNTANT,
        ],
        permission: AccessPermissionKey.CRM_SUBSCRIBERS_READ,
      },
      {
        href: '/dashboard/assurance',
        label: 'Mesa de ayuda',
        icon: LifeBuoy,
        permission: AccessPermissionKey.ASSURANCE_TICKETS_READ,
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
        permission: AccessPermissionKey.WFM_SCHEDULE_READ,
      },
      {
        href: '/dashboard/operations',
        label: 'Operaciones',
        icon: ClipboardList,
        allowedRoles: [
          UserRole.ADMIN,
          UserRole.NOC,
          UserRole.SUPPORT,
          UserRole.SALES,
          UserRole.TECHNICIAN,
          UserRole.CONTRACTOR,
        ],
        permission: [
          AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ,
          AccessPermissionKey.OPERATIONS_TASKS_READ,
          AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_EXECUTE,
        ],
      },
      {
        href: '/dashboard/inventory',
        label: 'Inventario',
        icon: Package,
        allowedRoles: [UserRole.ADMIN, UserRole.NOC, UserRole.SUPPORT],
        permission: AccessPermissionKey.INVENTORY_STOCK_READ,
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
        allowedRoles: [UserRole.ADMIN, UserRole.NOC],
        permission: AccessPermissionKey.NETWORK_PROVISIONING_READ,
      },
      {
        href: '/dashboard/network/routers',
        label: 'Routers',
        icon: Router,
        allowedRoles: [UserRole.ADMIN, UserRole.NOC],
        permission: AccessPermissionKey.NETWORK_CATALOG_READ,
      },
      {
        href: '/dashboard/network/ipv4-networks',
        label: 'Redes IPv4',
        icon: Network,
        allowedRoles: [UserRole.ADMIN, UserRole.NOC],
        permission: AccessPermissionKey.NETWORK_CATALOG_READ,
      },
      {
        href: '/dashboard/network/settings',
        label: 'Ajustes de red',
        icon: Settings2,
        allowedRoles: [UserRole.ADMIN, UserRole.NOC],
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
        // Espejo del @Roles de `GET /users` (users.controller.ts): soporte, talento humano y auditoría
        // tienen el permiso en sus perfiles, pero el listado solo lo abre el administrador.
        allowedRoles: [UserRole.ADMIN],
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
  const useStaticFiltering = status === 'degraded' || isTripwireActive;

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

    if (useStaticFiltering) {
      return 'visible';
    }

    if (status === 'loading') {
      return 'skeleton';
    }

    const required = Array.isArray(item.permission) ? item.permission : [item.permission];
    return hasAnyPermission(required) ? 'visible' : 'hidden';
  };
}

/** Atajos de la búsqueda global: los ítems del menú que el usuario ve ya, con sus mismas etiquetas. */
export function useVisibleNavLinks(): Array<Pick<NavItem, 'href' | 'label'>> {
  const resolveVisibility = useNavVisibility();

  return navGroups
    .flatMap((navGroup) => navGroup.items)
    .filter((item) => resolveVisibility(item) === 'visible')
    .map(({ href, label }) => ({ href, label }));
}
