import { AccessPermissionKey } from '@iwana/shared';
import { PagePermissionGate } from '@/components/access-control/PagePermissionGate';
import { CutoffAgendaClient } from '@/components/crm/subscribers/CutoffAgendaClient';

export const metadata = {
  title: 'Agenda de corte | Suscriptores',
  description: 'Consulta los servicios con fecha de corte programada.',
};

// La agenda de corte exige `crm.billing_cycles.read` además del gate de Suscriptores (ADR-120 ola 5).
export default function CutoffAgendaPage() {
  return (
    <PagePermissionGate permission={AccessPermissionKey.CRM_BILLING_CYCLES_READ}>
      <CutoffAgendaClient />
    </PagePermissionGate>
  );
}
