// apps/portal/src/app/dashboard/scheduling/pending-visits/layout.tsx
// Gate de Visitas pendientes (ADR-120 D2, H-11): wfm.visit_requests.read abre la bandeja sin la
// agenda completa; wfm.schedule.read conserva el acceso que ya tenía.
import type { ReactNode } from 'react';
import { PagePermissionGate } from '@/components/access-control/PagePermissionGate';
import { PENDING_VISITS_READ_PERMISSIONS } from '@/components/access-control/permission-groups';

export default function SchedulingPendingVisitsLayout({ children }: { children: ReactNode }) {
  return (
    <PagePermissionGate permission={PENDING_VISITS_READ_PERMISSIONS}>{children}</PagePermissionGate>
  );
}
