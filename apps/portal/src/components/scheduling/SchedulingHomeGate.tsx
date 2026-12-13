'use client';

import { useEffect, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { AccessPermissionKey } from '@iwana/shared';
import { SkeletonBlock } from '@iwana/ui';
import { PagePermissionGate } from '@/components/access-control/PagePermissionGate';
import { usePermissions } from '@/components/access-control/permissions-context';

const PENDING_VISITS_HREF = '/dashboard/scheduling/pending-visits';

/**
 * Gate de la raíz de Programación (ADR-120 D2, H-11): exige `wfm.schedule.read`. Quien solo tiene
 * `wfm.visit_requests.read` (ventas) entra por el menú a esta ruta y pasa a Visitas pendientes.
 */
export function SchedulingHomeGate({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { status, hasPermission } = usePermissions();
  const onlyVisitRequests =
    status === 'ready' &&
    !hasPermission(AccessPermissionKey.WFM_SCHEDULE_READ) &&
    hasPermission(AccessPermissionKey.WFM_VISIT_REQUESTS_READ);

  useEffect(() => {
    if (onlyVisitRequests) router.replace(PENDING_VISITS_HREF);
  }, [onlyVisitRequests, router]);

  if (onlyVisitRequests) {
    return <SkeletonBlock className="h-80" />;
  }

  return (
    <PagePermissionGate permission={AccessPermissionKey.WFM_SCHEDULE_READ}>
      {children}
    </PagePermissionGate>
  );
}
