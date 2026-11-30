import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { bogotaYear, composePqrCun, isValidPqrOperatorCode, MAX_PQR_CUN_SEQ } from '@iwana/shared';
import { AssuranceTenantSettingsReadPort } from '../ports/assurance-tenant-settings-read.port';

export interface PqrCunReservation {
  year: number;
  seq: number;
  cun: string | null;
}

/**
 * CUN de la PQR (spec 2026-11-29 §3.1; Circular SIC 5 de 2022, 3.1.1). Corre siempre con el
 * manager de la transacción tenant, cuyo `search_path` resuelve las tablas.
 */
@Injectable()
export class PqrCunService {
  constructor(private readonly tenantSettings: AssuranceTenantSettingsReadPort) {}

  /**
   * Reserva el consecutivo del año en la misma transacción que crea la PQR: si la creación se
   * revierte, el contador también (sin huecos que parezcan CUN anulados). El bloqueo de la fila
   * del contador serializa las creaciones simultáneas de la empresa y el año. Sin IO, el CUN
   * queda pendiente (G0-5). Con IO, compone los pendientes después del contador: quien lo tenía
   * ya confirmó, así que su PQR con el IO vacío se repara en esta misma creación (§3.1.5).
   * El IO llega leído por quien llama, antes de abrir la transacción: no se consulta con el
   * contador bloqueado.
   */
  async reserve(
    manager: EntityManager,
    tenantId: string,
    ticketId: string,
    radicadaAt: Date,
    operatorCode: string | null,
  ): Promise<PqrCunReservation> {
    const year = bogotaYear(radicadaAt);
    const rows = (await manager.query(
      `INSERT INTO pqr_cun_counters (tenant_id, year, last_seq) VALUES ($1, $2, 1)
       ON CONFLICT (tenant_id, year) DO UPDATE
         SET last_seq = pqr_cun_counters.last_seq + 1, updated_at = now()
       RETURNING last_seq`,
      [tenantId, year],
    )) as Array<{ last_seq: string | number }>;
    const seq = Number(rows[0]?.last_seq);
    if (operatorCode) await this.composePendingWith(manager, tenantId, operatorCode);
    const cun = operatorCode ? composePqrCun(operatorCode, year, seq) : null;
    await manager.query(
      `UPDATE support_tickets SET pqr_cun_year = $1, pqr_cun_seq = $2, pqr_cun = $3
        WHERE id = $4 AND tenant_id = $5`,
      [year, seq, cun, ticketId, tenantId],
    );
    return { year, seq, cun };
  }

  /** IO vigente de la empresa; se lee fuera de toda transacción tenant. */
  operatorCode(tenantId: string): Promise<string | null> {
    return this.tenantSettings.getPqrOperatorCode(tenantId);
  }

  /** Compone los CUN pendientes con el IO actual. Los ya emitidos no cambian (§3.1.4 y §3.1.6). */
  async composePending(manager: EntityManager, tenantId: string): Promise<number> {
    const operatorCode = await this.tenantSettings.getPqrOperatorCode(tenantId);
    return operatorCode ? this.composePendingWith(manager, tenantId, operatorCode) : 0;
  }

  /** Un solo UPDATE por conjuntos; el formato replica `composePqrCun` (IO + AA + CR). */
  private async composePendingWith(
    manager: EntityManager,
    tenantId: string,
    operatorCode: string,
  ): Promise<number> {
    if (!isValidPqrOperatorCode(operatorCode)) throw new Error('IO del CUN inválido: 4 dígitos.');
    // El oyente y una reserva de la misma empresa nunca componen a la vez; se libera al confirmar.
    await manager.query(`SELECT pg_advisory_xact_lock(hashtext('pqr_cun:' || $1))`, [tenantId]);
    // CTE con SELECT: el driver devuelve las filas del conteo, no la tupla [filas, afectadas].
    const rows = (await manager.query(
      `WITH composed AS (
         UPDATE support_tickets
            SET pqr_cun = $2 || lpad((pqr_cun_year % 100)::text, 2, '0')
                             || lpad(pqr_cun_seq::text, 10, '0')
          WHERE tenant_id = $1 AND pqr_cun IS NULL
            AND pqr_cun_seq BETWEEN 1 AND ${MAX_PQR_CUN_SEQ}
          RETURNING 1
       )
       SELECT COUNT(*)::int AS total FROM composed`,
      [tenantId, operatorCode],
    )) as Array<{ total: number | string }>;
    return Number(rows[0]?.total ?? 0);
  }
}
