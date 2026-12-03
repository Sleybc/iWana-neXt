// apps/portal/src/app/dashboard/operations/execution-orders/layout.tsx
// Gate de la sub-ruta Órdenes de ejecución (spec 2026-09-13 §4.1): gate por
// sub-ruta, no por módulo. Precedente:
// apps/portal/src/app/dashboard/scheduling/layout.tsx.
import type { ReactNode } from 'react';
import { PagePermissionGate } from '@/components/access-control/PagePermissionGate';
import { EXECUTION_ORDERS_READ_PERMISSIONS } from '@/components/access-control/permission-groups';

export default function OperationsExecutionOrdersLayout({ children }: { children: ReactNode }) {
  return (
    <PagePermissionGate permission={EXECUTION_ORDERS_READ_PERMISSIONS}>
      {children}
    </PagePermissionGate>
  );
}
