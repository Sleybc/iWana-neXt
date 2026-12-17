import { wfmApi } from '@/lib/api-client';
import type { EligibleAssignee } from '@/lib/api-client';

/** Responsables que la agenda puede asignar; una respuesta que no es lista se trata como vacía. */
export async function loadSchedulableUsers(): Promise<EligibleAssignee[]> {
  const response = await wfmApi.eligibleAssignees.list();
  return Array.isArray(response) ? response : [];
}
