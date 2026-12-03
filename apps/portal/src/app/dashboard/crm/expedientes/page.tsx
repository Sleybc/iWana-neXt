import { AccessPermissionKey } from '@iwana/shared';
import { PagePermissionGate } from '@/components/access-control/PagePermissionGate';
import { ExpedientesLandingClient } from '@/components/crm/expedientes/ExpedientesLandingClient';

export const metadata = {
  title: 'Oportunidades | Portal Empresarial',
  description: 'Captación, calificación y cierre comercial de la empresa',
};

// Gate de página Oportunidades (spec MOD00 §2.2 #2; ADR-120 ola 5): el listado exige `crm.expedientes.list`.
export default function ExpedientesPage() {
  return (
    <PagePermissionGate permission={AccessPermissionKey.CRM_EXPEDIENTES_LIST}>
      <ExpedientesLandingClient />
    </PagePermissionGate>
  );
}
