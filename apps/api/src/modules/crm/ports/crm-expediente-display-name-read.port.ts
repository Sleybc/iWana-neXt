import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

/**
 * Puerto de lectura CRM: nombre visible de un expediente, para módulos que lo muestran junto a su
 * propio registro (hoy WFM, en las solicitudes de visita). Solo devuelve el nombre; quien lo
 * expone decide con los grupos `crm.subscribers.*` del actor si se lo entrega (ADR-120, SR8-11).
 * `findDisplayNameById` y `findDisplayNameByShortCode` corren en el schema del tenant del contexto;
 * `findDisplayNamesByIds` corre en el schema del `manager` recibido.
 */
@Injectable()
export abstract class CrmExpedienteDisplayNameReadPort {
  abstract findDisplayNameById(id: string): Promise<string | null>;

  /** Resolución por lote con el `manager` del llamante: no abre conexiones nuevas. */
  abstract findDisplayNamesByIds(
    manager: EntityManager,
    ids: string[],
  ): Promise<Map<string, string | null>>;

  /** Por los 8 primeros caracteres del id (código corto de «Oportunidad XXXXXXXX»). */
  abstract findDisplayNameByShortCode(code: string): Promise<string | null>;
}
