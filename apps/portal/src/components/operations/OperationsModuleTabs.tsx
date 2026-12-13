// apps/portal/src/components/operations/OperationsModuleTabs.tsx
// Pestañas de ruta del módulo Operaciones (spec 2026-09-13 §4.3): enlaces
// reales `<Link>`, no Tabs de Radix — cada pestaña es una ruta que debe poder
// abrirse en pestaña nueva, compartirse y prerenderizarse.
//
// Receta subrayada del DS (`TabsNav`, §3.8); `aria-current` y el estado activo los pone
// el primitive a partir de `active`.
//
// Una pestaña que el usuario no puede abrir no se pinta (no se pinta
// deshabilitada); la activa lleva `aria-current="page"`.
'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { TabsNav, TabsNavLink } from '@iwana/ui';
import type { AccessPermissionKey } from '@iwana/shared';
import {
  EXECUTION_ORDERS_READ_PERMISSIONS,
  TASKS_READ_PERMISSIONS,
  hasAnyOf,
} from '@/components/access-control/permission-groups';
import { usePermissions } from '@/components/access-control/permissions-context';

interface OperationsModuleTab {
  href: string;
  label: string;
  permission: readonly AccessPermissionKey[];
}

// Etiquetas y orden ratificados por AI-PROD-UX (UX spec §4.2, D1).
const OPERATIONS_MODULE_TABS: readonly OperationsModuleTab[] = [
  {
    href: '/dashboard/operations/tasks',
    label: 'Tareas',
    permission: TASKS_READ_PERMISSIONS,
  },
  {
    href: '/dashboard/operations/execution-orders',
    label: 'Órdenes de ejecución',
    permission: EXECUTION_ORDERS_READ_PERMISSIONS,
  },
];

export function OperationsModuleTabs() {
  // Fuera del contexto de router `usePathname()` devuelve null; '' mantiene
  // inactiva la detección de pestaña activa sin romper el render.
  const pathname = usePathname() ?? '';
  const { status, hasPermission } = usePermissions();

  // Sin permisos resueltos no se pinta ninguna pestaña; el gate de cada
  // sub-ruta mantiene su propio skeleton de verificación (D-A8).
  if (status !== 'ready') {
    return null;
  }

  const permittedTabs = OPERATIONS_MODULE_TABS.filter((tab) =>
    hasAnyOf(hasPermission, tab.permission),
  );
  if (permittedTabs.length === 0) {
    return null;
  }

  return (
    <TabsNav aria-label="Secciones de Operaciones">
      {permittedTabs.map((tab) => (
        <TabsNavLink
          key={tab.href}
          asChild
          active={pathname === tab.href || pathname.startsWith(`${tab.href}/`)}
        >
          <Link href={tab.href}>{tab.label}</Link>
        </TabsNavLink>
      ))}
    </TabsNav>
  );
}
