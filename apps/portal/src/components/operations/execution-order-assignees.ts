// Personas que pueden recibir una orden (spec 2027-01-01 §1 «Elegir persona»):
// la misma fuente de la agenda, con los recursos operativos primero.
import { loadSchedulableUsers } from '@/components/scheduling/scheduling-users';
import {
  filterOperationalTechnicians,
  filterSchedulableUsers,
  getTechnicianDisplayName,
} from '@/components/scheduling/scheduling-ui';

export interface ExecutionOrderAssignee {
  id: string;
  name: string;
  /** Nombre con su cargo, para la lista. */
  label: string;
}

export async function loadExecutionOrderAssignees(): Promise<ExecutionOrderAssignee[]> {
  const people = filterSchedulableUsers(await loadSchedulableUsers());
  const operational = filterOperationalTechnicians(people);
  const operationalIds = new Set(operational.map((person) => person.id));
  return [...operational, ...people.filter((person) => !operationalIds.has(person.id))].map(
    (person) => {
      const name = getTechnicianDisplayName(person);
      const jobTitle = person.jobTitle?.trim();
      return { id: person.id, name, label: jobTitle ? `${name} · ${jobTitle}` : name };
    },
  );
}
