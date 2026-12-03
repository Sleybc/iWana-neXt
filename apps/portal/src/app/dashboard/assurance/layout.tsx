// apps/portal/src/app/dashboard/assurance/layout.tsx
// Gate de página Mesa de ayuda (spec MOD00 §2.2 #3): assurance.tickets.read o read_assigned.
import type { ReactNode } from 'react';
import { PagePermissionGate } from '@/components/access-control/PagePermissionGate';
import { TICKETS_READ_PERMISSIONS } from '@/components/access-control/permission-groups';

export default function AssuranceLayout({ children }: { children: ReactNode }) {
  return <PagePermissionGate permission={TICKETS_READ_PERMISSIONS}>{children}</PagePermissionGate>;
}
