// apps/portal/src/app/dashboard/operations/tasks/layout.tsx
// Gate de la sub-ruta Tareas (spec 2026-09-13 §4.1): gate por sub-ruta, no por
// módulo — quien lee órdenes
// de ejecución y no tiene ninguna clave de lectura de tareas ve OT y no ve tareas. Precedente:
// apps/portal/src/app/dashboard/scheduling/layout.tsx.
import type { ReactNode } from 'react';
import { PagePermissionGate } from '@/components/access-control/PagePermissionGate';
import { TASKS_READ_PERMISSIONS } from '@/components/access-control/permission-groups';

export default function OperationsTasksLayout({ children }: { children: ReactNode }) {
  return <PagePermissionGate permission={TASKS_READ_PERMISSIONS}>{children}</PagePermissionGate>;
}
