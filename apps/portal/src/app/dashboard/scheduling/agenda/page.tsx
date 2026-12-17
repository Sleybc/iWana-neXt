import { redirect } from 'next/navigation';
import { SchedulingClient } from '@/components/scheduling/SchedulingClient';
import { buildNewVisitRedirect } from '@/components/scheduling/new-visit-link';

export const metadata = {
  title: 'Agenda | Portal Empresarial',
  description:
    'Agenda operativa para consultar, crear y reajustar tareas con contexto de ejecución.',
};

export default async function SchedulingAgendaPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Enlaces antiguos `?open=create` (CRM, Inicio, favoritos): «Nueva visita» es una página (307).
  const newVisit = buildNewVisitRedirect(await searchParams);
  if (newVisit) redirect(newVisit);

  return <SchedulingClient surface="agenda" />;
}
