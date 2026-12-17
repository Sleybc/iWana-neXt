import { WorkOrderSourceContext } from '@iwana/shared';
import {
  emptyReference,
  normalizeReference,
  textMembership,
  type TenantColumn,
} from '../../crm/privacy-adapters/titular-erasure/titular-erasure-sql';

const TABLE = 'visit_requests';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

/**
 * Regla única de lo que declara el origen de una solicitud de visita: en CRM, `origin_ref` es el
 * expediente; en Mesa de ayuda, el ticket. Cualquier otro origen no declara titular, y ni la
 * etiqueta ni el código corto lo identifican.
 *
 * Leer y suprimir la aplican distinto a propósito. La lectura protege: usa el origen cuando falta
 * `expediente_id` (CRM) o `ticket_id` (Mesa de ayuda), aunque haya otros vínculos. La supresión es
 * irreversible: solo vale el origen CRM, y si es el único vínculo.
 */
export interface VisitRequestOrigin {
  originContext: string;
  originRef: string | null;
}

export function originExpedienteId(visit: VisitRequestOrigin): string | null {
  const reference = originReference(visit, WorkOrderSourceContext.CRM);
  return reference !== null && UUID_PATTERN.test(reference) ? reference : null;
}

export function originTicketId(visit: VisitRequestOrigin): string | null {
  return originReference(visit, WorkOrderSourceContext.ASSURANCE);
}

function originReference(visit: VisitRequestOrigin, context: string): string | null {
  return visit.originContext === context && typeof visit.originRef === 'string'
    ? normalizeReference(visit.originRef)
    : null;
}

/**
 * Solicitudes cuyo único vínculo con el titular es su expediente de origen. Un ticket de origen no
 * basta para suprimir: su asunto puede ser el titular y su solicitante, otro.
 */
export function visitRequestOriginPredicate(
  expedienteIds: readonly string[],
  columns: Map<string, TenantColumn>,
  parameters: unknown[],
): string | undefined {
  if (!columns.has(`${TABLE}.origin_context`)) return undefined;
  const reference = textMembership(TABLE, 'origin_ref', expedienteIds, columns, parameters);
  if (!reference) return undefined;
  return `(${[
    `"origin_context"::text = '${WorkOrderSourceContext.CRM}'`,
    ...['expediente_id', 'subscriber_id', 'contract_id', 'ticket_id'].map((column) =>
      emptyReference(TABLE, column, columns),
    ),
    reference,
  ].join(' AND ')})`;
}
