import { ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import type { QueryRunner } from 'typeorm';

/** Referencia mínima de un ticket para enlazarlo desde otro módulo: sin datos del cliente. */
export interface AssuranceTicketReference {
  id: string;
  number: string;
}

/**
 * Puerto de lectura de Assurance para enlazar un ticket por su id (MOD11 consola,
 * spec 2026-11-18 §4). Corre con el `qr` del llamante (su transacción y su
 * `search_path`); filtra por el tenant del contexto verificado.
 */
export abstract class AssuranceTicketReferenceReadPort {
  /** `null` si el id no es UUID o el ticket no existe en el tenant. */
  abstract findTicketReference(
    ticketId: string,
    qr: QueryRunner,
  ): Promise<AssuranceTicketReference | null>;

  /** Como la anterior, y `null` además si el ticket no está asignado a `userId` (MOD11). */
  abstract findAssignedTicketReference(
    ticketId: string,
    userId: string,
    qr: QueryRunner,
  ): Promise<AssuranceTicketReference | null>;
}

/**
 * Id canónico del ticket de la empresa que nombra una referencia escrita por el llamante; si no
 * es uno, 422 sin repetir lo recibido (el portal muestra el mensaje). Sin puerto, falla cerrado.
 */
export async function requireTicketId(
  port: AssuranceTicketReferenceReadPort | undefined,
  reference: string,
  qr: QueryRunner,
): Promise<string> {
  if (!port) {
    throw new ServiceUnavailableException('No fue posible comprobar el ticket. Intenta de nuevo.');
  }
  const ticket = await port.findTicketReference(reference.trim(), qr);
  if (!ticket) {
    throw new UnprocessableEntityException({
      code: 'TICKET_REFERENCE_NOT_FOUND',
      message: 'No encontramos un ticket con esa referencia. Revísala antes de continuar.',
    });
  }
  return ticket.id;
}
