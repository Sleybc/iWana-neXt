// apps/portal/src/app/dashboard/crm/subscribers/layout.tsx
// Gate de página Suscriptores (spec MOD00 §2.2 #1; ADR-120 ola 1): el listado exige
// `crm.subscribers.list` y la ficha `read` o `read_assigned` (técnico, solo asignados).
// La ruta padre gatea y las subrutas (/new, /[id]) heredan; /dashboard/subscribers
// es redirect a esta ruta y hereda el gate tras el redirect.
import type { ReactNode } from 'react';
import { AccessPermissionKey } from '@iwana/shared';
import { PagePermissionGate } from '@/components/access-control/PagePermissionGate';

const SUBSCRIBERS_PAGE_PERMISSIONS = [
  AccessPermissionKey.CRM_SUBSCRIBERS_LIST,
  AccessPermissionKey.CRM_SUBSCRIBERS_READ,
  AccessPermissionKey.CRM_SUBSCRIBERS_READ_ASSIGNED,
] as const;

export default function CrmSubscribersLayout({ children }: { children: ReactNode }) {
  return (
    <PagePermissionGate permission={SUBSCRIBERS_PAGE_PERMISSIONS}>{children}</PagePermissionGate>
  );
}
