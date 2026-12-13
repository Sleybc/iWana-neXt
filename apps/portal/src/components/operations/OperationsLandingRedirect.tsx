// apps/portal/src/components/operations/OperationsLandingRedirect.tsx
// Caso sin parámetros de la raíz /dashboard/operations (spec 2026-09-13 §4.2):
// componente cliente SOLO para este caso, porque la elección de la primera
// pestaña permitida depende de `usePermissions()` (contexto cliente; el
// fallback SSR deniega por defecto — dictamen G3 §3.1).
//
// D-A7: si la query trajo alguna de las tres llaves reconocidas el despachador
// ya redirigió en servidor; cualquier otra query (parámetros no reconocidos)
// cae aquí y se comporta como landing sin parámetros.
//
// D-A5: cuando el usuario no tiene NINGUNA pestaña permitida se reutiliza el
// aviso de acceso restringido sobre `Card` del DS (ola 4).
'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Lock } from 'lucide-react';
import { Badge, Button, Card, CardContent, SkeletonBlock } from '@iwana/ui';
import {
  EXECUTION_ORDERS_READ_PERMISSIONS,
  TASKS_READ_PERMISSIONS,
  hasAnyOf,
} from '@/components/access-control/permission-groups';
import { usePermissions } from '@/components/access-control/permissions-context';

// Orden ratificado por AI-PROD-UX (UX spec §4.2, D1): Tareas primero.
const OPERATIONS_TAB_ORDER = [
  { href: '/dashboard/operations/tasks', permission: TASKS_READ_PERMISSIONS },
  {
    href: '/dashboard/operations/execution-orders',
    permission: EXECUTION_ORDERS_READ_PERMISSIONS,
  },
] as const;

export function OperationsLandingRedirect() {
  const router = useRouter();
  const { status, hasPermission } = usePermissions();

  useEffect(() => {
    if (status !== 'ready') {
      return;
    }
    const firstPermitted = OPERATIONS_TAB_ORDER.find((tab) =>
      hasAnyOf(hasPermission, tab.permission),
    );
    if (firstPermitted) {
      router.replace(firstPermitted.href);
    }
  }, [status, hasPermission, router]);

  if (status !== 'ready') {
    return (
      <div className="space-y-4" aria-busy="true">
        <SkeletonBlock className="h-16" />
        <SkeletonBlock className="h-48" />
      </div>
    );
  }

  const firstPermitted = OPERATIONS_TAB_ORDER.find((tab) =>
    hasAnyOf(hasPermission, tab.permission),
  );
  if (firstPermitted) {
    // Redirección en curso: el marco del módulo ya está pintado por el layout.
    return null;
  }

  return (
    <Card role="region" aria-labelledby="operations-landing-restricted-title">
      <CardContent className="flex flex-col items-start gap-4">
        <Badge variant="warning" className="gap-1.5">
          <Lock className="h-3.5 w-3.5" aria-hidden={true} />
          Acceso restringido
        </Badge>
        <h2
          id="operations-landing-restricted-title"
          className="text-xl font-semibold text-iwana-primary dark:text-white/90 md:text-2xl"
        >
          No tienes acceso a esta sección
        </h2>
        <p className="max-w-2xl text-sm leading-6 text-iwana-neutral-700 dark:text-iwana-neutral-400">
          Tu tipo de usuario y sus perfiles asignados no incluyen el acceso necesario para usar esta
          sección.
        </p>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <Button asChild variant="primary">
            <Link href="/dashboard">Volver a inicio</Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
