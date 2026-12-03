// apps/portal/src/app/dashboard/crm/expedientes/[id]/layout.tsx
// Gate de la ficha de Oportunidades (ADR-120 ola 5): `crm.expedientes.read`. El listado,
// que exige `crm.expedientes.list`, se gatea en la página de la ruta padre.
import type { ReactNode } from 'react';
import { AccessPermissionKey } from '@iwana/shared';
import { PagePermissionGate } from '@/components/access-control/PagePermissionGate';

export default function CrmExpedienteDetailLayout({ children }: { children: ReactNode }) {
  return (
    <PagePermissionGate permission={AccessPermissionKey.CRM_EXPEDIENTES_READ}>
      {children}
    </PagePermissionGate>
  );
}
