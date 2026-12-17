import type { QueryRunner } from 'typeorm';
import { canonicalTitularId } from './canonical-titular-id';
import type { CrmSubscriberReadPort, CrmTicketPartyLookup } from './crm-subscriber-read.port';

/**
 * ADR-119 D5 para módulos que no son dueños de la parte: descarta las filas cuyo titular
 * (suscriptor, contrato o expediente referenciado) no se puede servir, resuelto por el puerto
 * del CRM con el `qr` del llamante (mismo tenant, misma transacción y mismo `statement_timeout`).
 *
 * Falla cerrado: se descartan los titulares bloqueados o anonimizados (sin excepción por
 * permiso, como el detalle del ticket) y también una referencia con forma de UUID que el CRM no
 * encuentra (borrada lógicamente o inexistente: no se puede comprobar su estado), con espacios,
 * mayúsculas o sin guiones incluidos. Una referencia que no es UUID es un identificador externo,
 * no una parte del CRM, y no oculta nada. Si el CRM no puede verificar las marcas, o responde con
 * menos referencias de las pedidas, lanza.
 */
export async function withoutProtectedTitulars<T>(
  rows: readonly T[],
  referencesOf: (row: T) => CrmTicketPartyLookup[],
  crm: Pick<CrmSubscriberReadPort, 'resolveTicketParties'>,
  qr: QueryRunner,
): Promise<T[]> {
  const perRow = rows.map(referencesOf);
  const references = perRow.flat();
  if (references.length === 0) return [...rows];
  const snapshots = await crm.resolveTicketParties(references, qr);
  // `resolveTicketParties` conserva el orden de entrada: una respuesta corta no se puede alinear.
  if (snapshots.length !== references.length) {
    throw new Error('El CRM devolvió menos titulares que los consultados.');
  }
  let cursor = 0;
  return rows.filter((_, index) => {
    const own = snapshots.slice(cursor, cursor + perRow[index]!.length);
    cursor += perRow[index]!.length;
    return own.every(
      (snapshot) =>
        snapshot.state === 'AVAILABLE' ||
        (snapshot.state === 'NOT_FOUND' && canonicalTitularId(snapshot.id) === null),
    );
  });
}
