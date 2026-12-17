import { redirect } from 'next/navigation';
import { SchedulingHomeGate } from '@/components/scheduling/SchedulingHomeGate';
import { SchedulingClient } from '@/components/scheduling/SchedulingClient';
import { buildNewVisitRedirect } from '@/components/scheduling/new-visit-link';

export const metadata = {
  title: 'Programación | Portal Empresarial',
  description:
    'Resumen operativo para priorizar pendientes, revisar riesgos y coordinar la jornada de campo.',
};

export default async function SchedulingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Enlaces antiguos `?open=create` (Inicio, CRM): «Nueva visita» es una página (307).
  const newVisit = buildNewVisitRedirect(await searchParams);
  if (newVisit) redirect(newVisit);

  return (
    <SchedulingHomeGate>
      <SchedulingClient surface="dashboard" />
    </SchedulingHomeGate>
  );
}
