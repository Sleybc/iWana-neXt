import type { QueryRunner } from 'typeorm';
import type { TitularWriteReference } from '../../crm/ports/titular-write-reference';

/** A quién y a qué ticket apunta un evento de agenda. Solo referencias. */
export interface ScheduleEventTitularLinks {
  references: TitularWriteReference[];
  ticketId: string | null;
  /** Fuera de la agenda (borrado lógico): cancelada o devuelta a pendientes. */
  removed: boolean;
}

/**
 * Puerto de lectura de WFM: titulares y ticket a los que apunta un evento de agenda. Lo usa la
 * búsqueda del portal porque la orden de un evento directo no guarda el contrato ni, a veces, el
 * expediente, el suscriptor o el ticket del evento (ADR-119 D5). Corre con el `qr` del llamante y
 * filtra por el tenant del contexto. Incluye los eventos borrados lógicamente: el titular no
 * deja de serlo.
 */
export abstract class WfmScheduleEventTitularReadPort {
  /** Un evento inexistente o con id que no es UUID no aparece en el resultado. */
  abstract findLinks(
    eventIds: string[],
    qr: QueryRunner,
  ): Promise<Map<string, ScheduleEventTitularLinks>>;
}
