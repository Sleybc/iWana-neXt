import type { ReactNode } from 'react';
import { AccessPermissionKey } from '@iwana/shared';
import { PagePermissionGate } from '@/components/access-control/PagePermissionGate';

/** Crear una red exige gestionar el catálogo (R9): sin el permiso la página no monta el formulario. */
export default function NewIpv4NetworkLayout({ children }: { children: ReactNode }) {
  return (
    <PagePermissionGate permission={AccessPermissionKey.NETWORK_CATALOG_MANAGE}>
      {children}
    </PagePermissionGate>
  );
}
