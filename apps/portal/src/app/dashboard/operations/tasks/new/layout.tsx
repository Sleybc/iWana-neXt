import type { ReactNode } from 'react';
import { PagePermissionGate } from '@/components/access-control/PagePermissionGate';
import { TASKS_CREATE_PERMISSIONS } from '@/components/access-control/permission-groups';

/** Crear una tarea exige alguna clave de alta (R9): sin ella la página no monta el formulario. */
export default function NewTaskLayout({ children }: { children: ReactNode }) {
  return <PagePermissionGate permission={TASKS_CREATE_PERMISSIONS}>{children}</PagePermissionGate>;
}
