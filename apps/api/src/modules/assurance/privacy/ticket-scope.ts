import { canonicalTitularIdSql } from '../../crm/ports/canonical-titular-id';
import type { TenantColumn } from '../../crm/privacy-adapters/titular-erasure/titular-erasure-sql';

export interface TicketTitularScope {
  subscriberIds: string[];
  contractIds: string[];
  expedienteIds: string[];
}

/**
 * La referencia de un ticket es uno de `ids` (expresión `text[]` con ids canónicos), en cualquier
 * forma del mismo id. La subconsulta reúne las formas guardadas recorriendo solo esa columna, y así
 * la fila se sigue buscando por índice. `ids` se repite fuera porque una edición simultánea puede
 * dejar la forma canónica después de reunirlas.
 */
export function ticketReferenceMatches(
  column: 'requester_ref_id' | 'subject_ref_id',
  ids: string,
  prefix = '',
): string {
  return (
    `(${prefix}${column} = ANY(${ids}) OR ${prefix}${column} = ANY(ARRAY(` +
    `SELECT forms.${column} FROM support_tickets forms WHERE forms.${column} IS NOT NULL ` +
    `AND ${canonicalTitularIdSql(`forms.${column}::text`)} = ANY(${ids}))))`
  );
}

/** D-BT-2: exige tipo y referencia del mismo id, como texto y sin convertir referencias externas a UUID. */
export function ticketScopePredicates(
  scope: TicketTitularScope,
  columns: Map<string, TenantColumn>,
  parameters: unknown[],
): string[] {
  const predicates: string[] = [];
  for (const [typeColumn, refColumn, type, ids] of [
    ['requester_type', 'requester_ref_id', 'SUBSCRIBER', scope.subscriberIds],
    ['subject_type', 'subject_ref_id', 'SUBSCRIBER', scope.subscriberIds],
    ['subject_type', 'subject_ref_id', 'CONTRACT', scope.contractIds],
    ['subject_type', 'subject_ref_id', 'EXPEDIENTE', scope.expedienteIds],
  ] as const) {
    if (
      !ids.length ||
      !columns.has(`support_tickets.${typeColumn}`) ||
      !columns.has(`support_tickets.${refColumn}`)
    )
      continue;
    parameters.push(ids);
    predicates.push(
      `("${typeColumn}"::text = '${type}' AND ${ticketReferenceMatches(refColumn, `$${parameters.length}::text[]`)})`,
    );
  }
  return predicates;
}
