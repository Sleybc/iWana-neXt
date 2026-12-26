import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { And, DataSource, Equal, In, Not, SelectQueryBuilder } from 'typeorm';
import { AuditLog, runInTenantSchema, TenantContext } from '@iwana/db';
import { AUDIT_ACCESS_ACTIONS } from '@iwana/shared';
import { QueryAuditLogsDto } from './dto/query-audit-logs.dto';
import { AuditActorResolver } from './audit-actor.resolver';
import {
  applyAuditHistoryFilter,
  resolveAuditHistoryRange,
  summarizeAuditHistory,
} from './audit-history.query';
import type { AccessPermissionKey, AuditHistorySummary } from '@iwana/shared';
import type { AuditLogsSummaryQueryDto, ListAuditLogsDto } from './dto/audit-history.dto';
import { hideInventoryCosts } from './audit-inventory-costs.policy';
import { sanitizeAuditPayload } from './audit-sanitize.policy';
import { splitChangedFields } from './audit-changed-fields.storage';
import { AuditLogListResponseDto, AuditLogResponseDto } from './dto/audit-log-response.dto';
import {
  AUDIT_EXPORT_MAX_ROWS,
  applyCreatedAtFilter,
  AuditCsvExportResult,
  buildAuditCsv,
  buildCreatedAtFilter,
} from './helpers/audit-export.helper';
import {
  dateIdDescCursorParams,
  dateIdDescCursorWhere,
  encodeAuditCursor,
} from '../../common/pagination';

/**
 * Servicio de consulta de audit logs del tenant.
 *
 * Solo lectura — los writes pasan por AuditService.
 * Usa paginación cursor-based compuesta (createdAt, id) para evitar saltos
 * y repeticiones de registros (DEF-3, ADR-065 §Decisión 12).
 *
 * HLD-MOD01-ARQUITECTURA-v1.0 Seccion 4 (@iwana/audit)
 */
@Injectable()
export class AuditQueryService {
  private readonly logger = new Logger(AuditQueryService.name);

  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly auditActorResolver: AuditActorResolver,
  ) {}

  /**
   * Consulta el audit log del tenant activo con filtros opcionales y paginacion cursor.
   *
   * Estrategia cursor (DEF-3): el cursor codifica `{ d: createdAt ISO, i: id }`.
   * Predicado común `dateIdDescCursorWhere`, ordenado por created_at DESC, id DESC.
   *
   * `permissions`: los de quien consulta; sin ellos no salen costos de inventario.
   */
  async query(
    dto: ListAuditLogsDto,
    permissions?: readonly AccessPermissionKey[],
  ): Promise<AuditLogListResponseDto> {
    const { schemaName } = TenantContext.getOrThrow();
    const limit = dto.limit ?? 50;

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const qb = qr.manager
        .createQueryBuilder(AuditLog, 'audit')
        .orderBy('audit.createdAt', 'DESC')
        .addOrderBy('audit.id', 'DESC')
        .take(limit + 1); // +1 para saber si hay pagina siguiente

      applyAuditHistoryFilter(this.applyFilters(qb, dto), dto);

      // Cursor compuesto (DEF-3)
      if (dto.cursor) {
        qb.andWhere(
          dateIdDescCursorWhere('audit_logs', 'audit', 'created_at'),
          dateIdDescCursorParams(dto.cursor),
        );
      }

      const data = await qb.getMany();

      // Total sin cursor (el COUNT se computa sin el predicado de cursor)
      const countQb = this.applyFilters(qr.manager.createQueryBuilder(AuditLog, 'audit'), dto);
      applyAuditHistoryFilter(countQb, dto);
      const total = await countQb.getCount();

      const hasNext = data.length > limit;
      const items = hasNext ? data.slice(0, limit) : data;
      const lastItem = items[items.length - 1];
      const nextCursor =
        hasNext && lastItem ? encodeAuditCursor(lastItem.createdAt, lastItem.id) : null;

      const actors = await this.auditActorResolver.resolveMany(
        items.map((entry) => entry.userId),
        { source: 'tenant', queryRunner: qr },
      );

      return {
        data: items.map((entry) => this.toResponseDto(entry, actors, permissions)),
        nextCursor,
        total,
      };
    });
  }

  /** Conteos de las tarjetas del historial, con los filtros del listado. */
  async summary(dto: AuditLogsSummaryQueryDto): Promise<AuditHistorySummary> {
    const { schemaName } = TenantContext.getOrThrow();
    const range = resolveAuditHistoryRange(dto);
    // Las fechas las aplica el resumen sobre su intervalo, que abarca también el periodo anterior.
    const filters = { ...dto };
    delete filters.fromDate;
    delete filters.toDate;

    return runInTenantSchema(this.dataSource, schemaName, (qr) =>
      summarizeAuditHistory(
        this.applyFilters(qr.manager.createQueryBuilder(AuditLog, 'audit'), filters),
        range,
      ),
    );
  }

  /**
   * Export CSV sync con los mismos filtros que `query` (sin cursor/limit).
   * Máximo {@link AUDIT_EXPORT_MAX_ROWS} filas; `truncated=true` si hay más.
   */
  async exportCsv(dto: ListAuditLogsDto): Promise<AuditCsvExportResult> {
    const { schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      // El filtro por tarjeta solo existe en SQL: con él se exporta con la consulta del listado.
      const data =
        dto.group || dto.part
          ? await applyAuditHistoryFilter(
              this.applyFilters(qr.manager.createQueryBuilder(AuditLog, 'audit'), dto),
              dto,
            )
              .orderBy('audit.createdAt', 'DESC')
              .addOrderBy('audit.id', 'DESC')
              .take(AUDIT_EXPORT_MAX_ROWS + 1)
              .getMany()
          : await qr.manager.getRepository(AuditLog).find({
              where: this.buildExportWhere(dto),
              order: { createdAt: 'DESC', id: 'DESC' },
              take: AUDIT_EXPORT_MAX_ROWS + 1,
            });

      const truncated = data.length > AUDIT_EXPORT_MAX_ROWS;
      const rows = truncated ? data.slice(0, AUDIT_EXPORT_MAX_ROWS) : data;
      const actors = await this.auditActorResolver.resolveMany(
        rows.map((entry) => entry.userId),
        { source: 'tenant', queryRunner: qr },
      );

      const csv = buildAuditCsv(
        rows.map((entry) => ({
          createdAt: entry.createdAt,
          action: entry.action,
          entityType: entry.entityType,
          entityId: entry.entityId,
          actorLabel: this.resolveActorLabel(entry.userId, actors),
          ipAddress: entry.ipAddress,
          requestId: entry.requestId,
        })),
        { truncated, maxRows: AUDIT_EXPORT_MAX_ROWS },
      );

      return { csv, truncated, rowCount: rows.length };
    });
  }

  /** Filtros de la consulta: los comparten el listado y su total. Cursor y límite no son filtros. */
  private applyFilters(
    qb: SelectQueryBuilder<AuditLog>,
    dto: QueryAuditLogsDto,
  ): SelectQueryBuilder<AuditLog> {
    if (dto.action) qb.andWhere('audit.action = :action', { action: dto.action });
    if (dto.entityType)
      qb.andWhere('audit.entityType = :entityType', { entityType: dto.entityType });
    if (dto.entityId) qb.andWhere('audit.entityId = :entityId', { entityId: dto.entityId });
    if (dto.userId) qb.andWhere('audit.userId = :userId', { userId: dto.userId });
    if (dto.excludeAccessEvents) {
      qb.andWhere('audit.action NOT IN (:...accessActions)', {
        accessActions: [...AUDIT_ACCESS_ACTIONS],
      });
    }
    applyCreatedAtFilter(qb, 'audit', dto.fromDate, dto.toDate);
    return qb;
  }

  private buildExportWhere(dto: QueryAuditLogsDto): Record<string, unknown> {
    const where: Record<string, unknown> = {};

    const accessActions = Not(In([...AUDIT_ACCESS_ACTIONS]));
    if (dto.action) {
      where['action'] = dto.excludeAccessEvents
        ? And(Equal(dto.action), accessActions)
        : dto.action;
    } else if (dto.excludeAccessEvents) {
      where['action'] = accessActions;
    }
    if (dto.entityType) where['entityType'] = dto.entityType;
    if (dto.entityId) where['entityId'] = dto.entityId;
    if (dto.userId) where['userId'] = dto.userId;

    const createdAt = buildCreatedAtFilter(dto.fromDate, dto.toDate);
    if (createdAt) where['createdAt'] = createdAt;

    return where;
  }

  private resolveActorLabel(
    userId: string | null,
    actors: Map<string, AuditLogResponseDto['actor']>,
  ): string {
    if (!userId) {
      return this.auditActorResolver.systemActor().displayName;
    }
    return actors.get(userId)?.displayName ?? userId;
  }

  private toResponseDto(
    entry: AuditLog,
    actors: Map<string, AuditLogResponseDto['actor']>,
    permissions: readonly AccessPermissionKey[] | undefined,
  ): AuditLogResponseDto {
    const actor = entry.userId
      ? (actors.get(entry.userId) ?? this.auditActorResolver.unknownActor(entry.userId))
      : this.auditActorResolver.systemActor();

    // Defensa en profundidad: re-sanitizar en lectura por registros legacy pre-política.
    return {
      id: entry.id,
      tenantId: entry.tenantId,
      userId: entry.userId,
      actor,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      ...hideInventoryCosts(
        entry.entityType,
        {
          oldValue: sanitizeAuditPayload(entry.oldValue),
          ...splitChangedFields(sanitizeAuditPayload(entry.newValue)),
        },
        permissions,
      ),
      ipAddress: entry.ipAddress,
      userAgent: entry.userAgent,
      requestId: entry.requestId,
      createdAt: entry.createdAt,
    };
  }
}
