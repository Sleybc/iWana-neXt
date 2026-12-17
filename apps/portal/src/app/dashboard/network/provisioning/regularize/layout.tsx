import type { ReactNode } from 'react';
import { AccessPermissionKey } from '@iwana/shared';
import { PagePermissionGate } from '@/components/access-control/PagePermissionGate';

/** Regularizar exige su propio permiso (R9): sin él la página no monta el formulario. */
export default function RegularizeProvisioningLayout({ children }: { children: ReactNode }) {
  return (
    <PagePermissionGate permission={AccessPermissionKey.NETWORK_PROVISIONING_REGULARIZE}>
      {children}
    </PagePermissionGate>
  );
}
