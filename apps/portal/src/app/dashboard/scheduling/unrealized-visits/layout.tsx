// apps/portal/src/app/dashboard/scheduling/unrealized-visits/layout.tsx
// Gate por subruta de Programación (ADR-120 D2, H-11): esta subruta exige wfm.schedule.read.
import type { ReactNode } from 'react';
import { AccessPermissionKey } from '@iwana/shared';
import { PagePermissionGate } from '@/components/access-control/PagePermissionGate';

export default function SchedulingunrealizedvisitsLayout({ children }: { children: ReactNode }) {
  return (
    <PagePermissionGate permission={AccessPermissionKey.WFM_SCHEDULE_READ}>
      {children}
    </PagePermissionGate>
  );
}
