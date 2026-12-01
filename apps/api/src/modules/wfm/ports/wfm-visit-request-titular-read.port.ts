import type { QueryRunner } from 'typeorm';
import type { TitularWriteReference } from '../../crm/ports/titular-write-reference';

/** A quién y a qué ticket apunta una solicitud de visita. Solo referencias. */
export interface VisitRequestTitularLinks {
  references: TitularWriteReference[];
  /** Ticket de origen (campo propio o, en origen Mesa de ayuda, la referencia de origen). */
  ticketId: string | null;
  /** Origen declarado de la visita, para que quien consulta decida si un origen sin ids se resuelve. */
  originContext: string;
  originRef: string | null;
}

/**
 * Puerto de lectura de WFM: titulares y ticket a los que apunta una solicitud de visita. Lo usa
 * la búsqueda del portal para no servir una orden de ejecución ligada a una visita de un titular
 * protegido (ADR-119 D5). Corre con el `qr` del llamante y filtra por el tenant del contexto.
 */
export abstract class WfmVisitRequestTitularReadPort {
  /** Una solicitud inexistente o con id que no es UUID no aparece en el resultado. */
  abstract findLinks(
    visitRequestIds: string[],
    qr: QueryRunner,
  ): Promise<Map<string, VisitRequestTitularLinks>>;
}
