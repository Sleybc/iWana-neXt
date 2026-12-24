import type { EntityManager } from 'typeorm';
import type { IPrivacyMarksReadPort } from '../../privacy/ports/privacy-marks-read.port';

/**
 * Terceros suprimidos o bloqueados, cuyos contactos no salen de Parties.
 * Sin el puerto de marcas no se puede saber, así que se protegen todos.
 */
export async function protectedPartyIds(
  marks: IPrivacyMarksReadPort | undefined,
  manager: EntityManager,
  partyIds: string[],
): Promise<Set<string>> {
  if (!marks) return new Set(partyIds);
  if (partyIds.length === 0) return new Set();
  const byParty = await marks.activeMarks(partyIds, { manager });
  const anonymized = (await manager.query(
    `SELECT id::text AS id FROM party WHERE id = ANY($1::uuid[]) AND anonymized_at IS NOT NULL`,
    [partyIds],
  )) as Array<{ id: string }>;
  return new Set([
    ...anonymized.map((row) => row.id),
    ...partyIds.filter((id) => byParty[id]?.includes('DATOS_BLOQUEADOS')),
  ]);
}
