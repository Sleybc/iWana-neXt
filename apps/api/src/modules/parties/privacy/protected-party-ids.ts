import type { EntityManager } from 'typeorm';
import type { IPrivacyMarksReadPort } from '../../privacy/ports/privacy-marks-read.port';

/**
 * Terceros con datos bloqueados (`DATOS_BLOQUEADOS` vigente). Sin el puerto de marcas no se puede
 * saber, así que cuentan todos.
 */
export async function blockedPartyIds(
  marks: IPrivacyMarksReadPort | undefined,
  manager: EntityManager,
  partyIds: string[],
): Promise<Set<string>> {
  if (!marks) return new Set(partyIds);
  if (partyIds.length === 0) return new Set();
  const byParty = await marks.activeMarks(partyIds, { manager });
  return new Set(partyIds.filter((id) => byParty[id]?.includes('DATOS_BLOQUEADOS')));
}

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
  const blocked = await blockedPartyIds(marks, manager, partyIds);
  return new Set([...(await anonymizedPartyIds(manager, partyIds)), ...blocked]);
}

/** De los ids dados, los suprimidos. Se comparan normalizados y se devuelven como se pidieron. */
export async function anonymizedPartyIds(
  manager: EntityManager,
  partyIds: string[],
): Promise<string[]> {
  const rows = (await manager.query(
    `SELECT id::text AS id FROM party WHERE id = ANY($1::uuid[]) AND anonymized_at IS NOT NULL`,
    [partyIds],
  )) as Array<{ id: string }>;
  const anonymized = new Set(rows.map((row) => row.id));
  return partyIds.filter((id) => anonymized.has(id.toLowerCase()));
}
