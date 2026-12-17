import type { ReactNode } from 'react';
import { AccessPermissionKey } from '@iwana/shared';
import { PagePermissionGate } from '@/components/access-control/PagePermissionGate';

/**
 * Agendar una visita exige las tres claves a la vez (B4: solicitud de visita, alta y gestión de
 * tareas), además de leer la agenda (layout padre). Cada clave tiene su compuerta: el permiso de
 * página admite varias claves como alternativas, no como suma.
 */
export default function NewVisitLayout({ children }: { children: ReactNode }) {
  return (
    <PagePermissionGate permission={AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE}>
      <PagePermissionGate permission={AccessPermissionKey.OPERATIONS_TASKS_CREATE}>
        <PagePermissionGate permission={AccessPermissionKey.OPERATIONS_TASKS_MANAGE}>
          {children}
        </PagePermissionGate>
      </PagePermissionGate>
    </PagePermissionGate>
  );
}
