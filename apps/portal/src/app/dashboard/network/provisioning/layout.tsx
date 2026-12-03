import type { ReactNode } from 'react';
import { AccessPermissionKey } from '@iwana/shared';
import { PagePermissionGate } from '@/components/access-control/PagePermissionGate';

export default function NetworkProvisioningLayout({ children }: { children: ReactNode }) {
  return (
    <PagePermissionGate permission={AccessPermissionKey.NETWORK_PROVISIONING_READ}>
      {children}
    </PagePermissionGate>
  );
}
