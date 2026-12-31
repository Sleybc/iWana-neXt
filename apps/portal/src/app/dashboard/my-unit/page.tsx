import { AccessPermissionKey } from '@iwana/shared';
import { PagePermissionGate } from '@/components/access-control/PagePermissionGate';
import { MyUnit } from '@/components/inventory/mobile-units/MyUnit';

export const metadata = {
  title: 'Mi unidad | Portal Empresarial',
};

export default function MyUnitPage() {
  return (
    <PagePermissionGate permission={AccessPermissionKey.INVENTORY_OWN_UNIT_CONFIRM}>
      <MyUnit />
    </PagePermissionGate>
  );
}
