import { AccessPermissionKey } from '@iwana/shared';
import { PagePermissionGate } from '@/components/access-control/PagePermissionGate';
import { CreateContractPageClient } from '@/components/crm/subscribers/CreateContractPageClient';

export const metadata = {
  title: 'Nuevo servicio | Portal Empresarial',
  description: 'Alta de un servicio contratado para el suscriptor',
};

export default function NewSubscriberContractPage() {
  return (
    <PagePermissionGate permission={AccessPermissionKey.CRM_CONTRACTS_MANAGE}>
      <CreateContractPageClient />
    </PagePermissionGate>
  );
}
