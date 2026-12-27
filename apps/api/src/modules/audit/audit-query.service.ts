import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, QueryRunner, SelectQueryBuilder } from 'typeorm';
import { AuditLog, runInTenantSchema, TenantContext } from '@iwana/db';
import {
  AUDIT_ACCESS_ACTIONS,
  AuditAction,
  auditEntityTypeLabel,
  PlatformRole,
} from '@iwana/shared';
import { QueryAuditLogsDto } from './dto/query-audit-logs.dto';
import { AuditActorResolver } from './audit-actor.resolver';
import { PlatformAuditService } from './platform-audit.service';
import { AuditService } from './audit.service';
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
  applyAuditExportRange,
  applyCreatedAtFilter,
  AuditCsvExportResult,
  buildAuditCsv,
  resolveAuditExportRange,
} from './helpers/audit-export.helper';
import {
  dateIdDescCursorParams,
  dateIdDescCursorWhere,
  encodeAuditCursor,
} from '../../common/pagination';

/** Quien descarga la exportación; IP y agente van al registro, nunca al archivo. */
export interface AuditExportActor {
  id: string;
  type: 'tenant' | 'platform';
  ipAddress: string | null;
  userAgent: string | null;
}

/** En el historial de la empresa (listado y archivo), el personal de plataforma sale por categoría, sin su nombre. */
const PLATFORM_ACTOR_LABELS: Record<PlatformRole, string> = {
  [PlatformRole.SYSTEM_ADMIN]: 'Administrador de plataforma',
  [PlatformRole.IWANA_SUPPORT]: 'Soporte iWana',
};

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
    private readonly auditService: AuditService,
    private readonly platformAuditService: PlatformAuditService,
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

      const actors = await this.resolveActors(
        items.map((entry) => entry.userId),
        qr,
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
   * Export CSV sync con los mismos filtros que `query` (sin cursor/limit), más reciente primero.
   * Máximo {@link AUDIT_EXPORT_MAX_ROWS} filas; `truncated=true` si hay más. La descarga queda
   * auditada en la misma transacción (también en plataforma si quien descarga es de plataforma):
   * si una auditoría falla, no sale el archivo.
   */
  async exportCsv(dto: ListAuditLogsDto, actor: AuditExportActor): Promise<AuditCsvExportResult> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();
    const range = resolveAuditExportRange(dto.fromDate, dto.toDate);
    // Las fechas las pone el rango de la exportación, en hora de Colombia.
    const filters = { ...dto };
    delete filters.fromDate;
    delete filters.toDate;

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const qb = this.applyFilters(qr.manager.createQueryBuilder(AuditLog, 'audit'), filters);
      const data = await applyAuditHistoryFilter(applyAuditExportRange(qb, 'audit', range), dto)
        .orderBy('audit.createdAt', 'DESC')
        .addOrderBy('audit.id', 'DESC')
        .take(AUDIT_EXPORT_MAX_ROWS + 1)
        .getMany();

      const truncated = data.length > AUDIT_EXPORT_MAX_ROWS;
      const rows = truncated ? data.slice(0, AUDIT_EXPORT_MAX_ROWS) : data;
      const actors = await this.resolveActors(
        rows.map((entry) => entry.userId),
        qr,
      );

      const csv = buildAuditCsv(
        rows.map((entry) => ({
          createdAt: entry.createdAt,
          action: entry.action,
          entityType: entry.entityType,
          entityId: entry.entityId,
          actorLabel: this.resolveActorLabel(entry.userId, actors),
          requestId: entry.requestId,
        })),
      );

      // La fila de la empresa la lee quien tiene `audit.logs.read`: del personal de plataforma,
      // IP y navegador quedan solo en la auditoría de plataforma.
      const fromPlatform = actor.type === 'platform';
      // Sin PII: `entityType` llega libre por query y solo se guarda si es un código conocido;
      // de los identificadores, solo que se filtró por ellos.
      const download = {
        action: AuditAction.LIST_ACCESS,
        entityType: 'AuditExport',
        entityId: 'N/A',
        userId: actor.id,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        tenantId,
        schemaName,
        newValue: {
          actorType: actor.type,
          totalServed: rows.length,
          truncated,
          fromDate: range.from?.toISOString() ?? null,
          toDate: range.to?.toISOString() ?? null,
          toDateExclusive: range.toExclusive,
          actionFilter: dto.action ?? null,
          entityTypeFilter:
            dto.entityType && auditEntityTypeLabel(dto.entityType) ? dto.entityType : null,
          entityTypeApplied: Boolean(dto.entityType),
          entityIdApplied: Boolean(dto.entityId),
          actorFilterApplied: Boolean(dto.userId),
          groupFilter: dto.group ?? null,
          partFilter: dto.part ?? null,
          accessEventsExcluded: Boolean(dto.excludeAccessEvents),
        },
      };
      await this.auditService.logWithin(
        fromPlatform ? { ...download, ipAddress: null, userAgent: null } : download,
        qr.manager,
      );
      if (fromPlatform) {
        await this.platformAuditService.logWithin({ ...download, entityId: tenantId }, qr.manager);
      }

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

  /**
   * Actores del historial de la empresa. Los ids que no son de la empresa se buscan en plataforma
   * (una consulta por lote) y salen solo con su categoría, sin nombre ni estado de la persona.
   */
  private async resolveActors(
    userIds: Array<string | null>,
    queryRunner: QueryRunner,
  ): Promise<Map<string, AuditLogResponseDto['actor']>> {
    const actors = await this.auditActorResolver.resolveMany(userIds, {
      source: 'tenant',
      queryRunner,
    });
    const unresolved = [...new Set(userIds)].filter(
      (id): id is string => id !== null && !actors.has(id),
    );
    if (unresolved.length === 0) return actors;

    const platform = await this.auditActorResolver.resolveMany(unresolved, { source: 'platform' });
    for (const [id, { role }] of platform) {
      const displayName = PLATFORM_ACTOR_LABELS[role as PlatformRole];
      if (displayName) actors.set(id, { id, type: 'platform', displayName });
    }
    return actors;
  }

  private resolveActorLabel(
    userId: string | null,
    actors: Map<string, AuditLogResponseDto['actor']>,
  ): string {
    if (!userId) {
      return this.auditActorResolver.systemActor().displayName;
    }
    return (actors.get(userId) ?? this.auditActorResolver.unknownActor(userId)).displayName;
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
