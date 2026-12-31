import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TenantContext } from '@iwana/db';
import type { QueryRunner } from 'typeorm';
import {
  anonymizeConfiguredTable,
  loadErasureKeys,
  normalizeErasureRows,
  readTenantColumns,
  selectErasureIds,
  tableExists,
} from '../../crm/privacy-adapters/titular-erasure/titular-erasure-sql';
import type {
  TitularErasureParticipant,
  TitularErasureScope,
  TitularErasureTableResult,
} from '../../crm/privacy-adapters/titular-erasure/titular-erasure.types';
import { erasureMobileUnitOpen } from '../../privacy/requests/erasure-errors';

/**
 * Notas y motivos de unidades móviles que una persona escribió o que hablan de ella (ADR-123 D10).
 * La persona se reconoce por su cuenta de usuario; vigencias, estados y eventos se conservan.
 */
@Injectable()
export class InventoryTitularErasureParticipant implements TitularErasureParticipant {
  constructor(private readonly config: ConfigService) {}

  plan(scope: TitularErasureScope, qr: QueryRunner): Promise<TitularErasureTableResult[]> {
    return this.apply(scope, qr, 'dry-run');
  }

  async apply(
    scope: TitularErasureScope,
    qr: QueryRunner,
    mode: 'dry-run' | 'apply',
  ): Promise<TitularErasureTableResult[]> {
    const columns = await readTenantColumns(qr);
    if (scope.userIds.length === 0 || !tableExists(columns, 'mobile_unit_confirmations')) return [];
    const { tenantId } = TenantContext.getOrThrow();
    if (mode === 'apply') await this.assertNothingOpen(tenantId, scope.userIds, qr);

    const keys = scope.cryptoKeys ?? loadErasureKeys(this.config);
    const results: TitularErasureTableResult[] = [];
    const facts = new Map<string, string[]>();
    for (const [table, people, reasons, related] of [
      [
        'mobile_unit_absences',
        [
          'user_id',
          'started_by_user_id',
          'end_requested_by_user_id',
          'ended_by_user_id',
          'voided_by_user_id',
        ],
        ['end_reason', 'void_reason'],
        [],
      ],
      [
        'mobile_unit_handovers',
        ['next_lead_user_id', 'opened_by_user_id', 'closed_by_user_id', 'cancelled_by_user_id'],
        ['cancel_reason'],
        // Quien salía, entraba o debía confirmar: el motivo puede hablar de esa persona.
        [
          `"id" IN (SELECT handover_id FROM mobile_unit_handover_lines
                     WHERE tenant_id = $2 AND user_id = ANY($1::uuid[])
                    UNION SELECT handover_id FROM mobile_unit_confirmations
                     WHERE tenant_id = $2 AND user_id = ANY($1::uuid[]) AND handover_id IS NOT NULL)`,
        ],
      ],
    ] as const) {
      const ids = await selectErasureIds(
        qr,
        table,
        columns,
        [...people.map((column) => `"${column}" = ANY($1::uuid[])`), ...related].map(
          (predicate) => `("tenant_id" = $2 AND ${predicate})`,
        ),
        [scope.userIds, tenantId],
      );
      facts.set(table, ids);
      const result = await anonymizeConfiguredTable(
        qr,
        table,
        ids,
        reasons.map((column) => ({ column, kind: 'marker' })),
        columns,
        keys,
        mode,
      );
      results.push({ table, category: 'OPERACION_CAMPO', ...result });
    }
    results.push(await this.eraseEventNotes(tenantId, scope.userIds, facts, qr, mode));
    return results;
  }

  /**
   * El trigger de los eventos solo admite vaciar la nota y fecharlo. El motivo de anular o cerrar
   * también quedó copiado en las confirmaciones de los demás.
   */
  private async eraseEventNotes(
    tenantId: string,
    userIds: string[],
    facts: ReadonlyMap<string, string[]>,
    qr: QueryRunner,
    mode: 'dry-run' | 'apply',
  ): Promise<TitularErasureTableResult> {
    const rows = (await qr.query(
      `SELECT e.id, e.note IS NOT NULL AS pending
         FROM mobile_unit_confirmation_events e
         JOIN mobile_unit_confirmations c ON c.tenant_id = $4 AND c.id = e.confirmation_id
        WHERE e.tenant_id = $4
          AND (e.actor_user_id = ANY($1::uuid[]) OR c.user_id = ANY($1::uuid[])
           OR (e.action IN ('VOID', 'CLOSE_WITHOUT') AND c.absence_id = ANY($2::uuid[]))
           OR (e.action = 'VOID' AND c.handover_id = ANY($3::uuid[])))
        ORDER BY e.id FOR UPDATE OF e`,
      [userIds, facts.get('mobile_unit_absences'), facts.get('mobile_unit_handovers'), tenantId],
    )) as Array<{ id: string; pending: boolean }>;
    const pending = rows.filter((row) => row.pending).map((row) => row.id);
    const changed =
      mode === 'apply' && pending.length > 0
        ? normalizeErasureRows(
            await qr.query(
              `UPDATE mobile_unit_confirmation_events
                  SET note = NULL, note_erased_at = clock_timestamp()
                WHERE tenant_id = $2 AND id = ANY($1::uuid[]) RETURNING id`,
              [pending, tenantId],
            ),
          ).length
        : 0;
    return {
      table: 'mobile_unit_confirmation_events',
      category: 'OPERACION_CAMPO',
      selected: rows.length,
      changed,
      residual: pending.length - changed,
    };
  }

  /** Las notas son la prueba de lo que aún se está resolviendo en sus unidades. */
  private async assertNothingOpen(
    tenantId: string,
    userIds: string[],
    qr: QueryRunner,
  ): Promise<void> {
    const [row] = (await qr.query(
      `WITH units AS (
         SELECT location_id AS id FROM mobile_unit_members
          WHERE tenant_id = $2 AND user_id = ANY($1::uuid[])
         UNION SELECT host_location_id FROM mobile_unit_absences
          WHERE tenant_id = $2 AND user_id = ANY($1::uuid[])
       )
       SELECT EXISTS (
                SELECT 1 FROM mobile_unit_confirmations c
                 WHERE c.tenant_id = $2 AND c.status = 'DIFFERENCE'
                   AND (c.user_id = ANY($1::uuid[]) OR c.location_id IN (SELECT id FROM units)))
           OR EXISTS (
                SELECT 1 FROM mobile_unit_handovers h
                 WHERE h.tenant_id = $2 AND h.status = 'OPEN'
                   AND (h.location_id IN (SELECT id FROM units)
                        OR h.next_lead_user_id = ANY($1::uuid[])
                        OR h.opened_by_user_id = ANY($1::uuid[])
                        OR EXISTS (SELECT 1 FROM mobile_unit_handover_lines line
                                    WHERE line.tenant_id = $2 AND line.handover_id = h.id
                                      AND line.user_id = ANY($1::uuid[]))))
           OR EXISTS (
                SELECT 1 FROM inventory_write_offs w
                 WHERE w.tenant_id = $2 AND w.status IN ('REQUESTED', 'PENDING_APPROVAL')
                   AND (w.location_id IN (SELECT id FROM units)
                        -- La de un equipo en tránsito no lleva ubicación.
                        OR EXISTS (SELECT 1 FROM jsonb_path_query(
                                     w.responders, '$.teams[*].people[*].userId') person(id)
                                    WHERE person.id #>> '{}' = ANY($1::text[])))) AS open`,
      [userIds, tenantId],
    )) as Array<{ open: boolean }>;
    if (row?.open) throw erasureMobileUnitOpen();
  }
}
