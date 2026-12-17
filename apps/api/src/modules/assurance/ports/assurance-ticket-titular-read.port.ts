import type { QueryRunner } from 'typeorm';
import type { TitularWriteReference } from '../../crm/ports/titular-write-reference';

/**
 * Puerto de lectura de Assurance: a qué titulares CRM apunta cada ticket (solicitante suscriptor,
 * asunto suscriptor, contrato o expediente). Solo referencias, sin datos del cliente. Lo usa la
 * búsqueda del portal para no servir una orden ligada a un ticket de un titular protegido
 * (ADR-119 D5). Corre con el `qr` del llamante y filtra por el tenant del contexto verificado.
 */
export abstract class AssuranceTicketTitularReadPort {
  /**
   * Un id que no es UUID, que no existe en el tenant o cuyo solicitante es un suscriptor sin
   * referencia (nula o en blanco: titular no comprobable) no aparece en el resultado.
   */
  abstract findTitularReferences(
    ticketIds: string[],
    qr: QueryRunner,
  ): Promise<Map<string, TitularWriteReference[]>>;
}
