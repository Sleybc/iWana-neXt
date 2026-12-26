import { Controller, Get, Header, Query, Res, StreamableFile, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProduces, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { AuditQueryService } from './audit-query.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Permissions } from '../access-control/decorators/permissions.decorator';
import { RequestPermissions } from '../access-control/decorators/request-permissions.decorator';
import { documentRoutePermissions } from '../access-control/decorators/document-route-permissions';
import { PermissionsGuard } from '../access-control/guards/permissions.guard';
import { SkipAudit } from './decorators/skip-audit.decorator';
import { AccessPermissionKey, PlatformRole } from '@iwana/shared';
import { AuditLogListResponseDto } from './dto/audit-log-response.dto';
import { AUDIT_EXPORT_TRUNCATED_HEADER } from './helpers/audit-export.helper';
import {
  AuditHistorySummaryDto,
  AuditLogsSummaryQueryDto,
  ListAuditLogsDto,
} from './dto/audit-history.dto';
import { AudienceGuard } from '../auth/guards/audience.guard';
import { TenantAudience } from '../auth/decorators/audience.decorator';

/**
 * Controlador de consulta del audit log del tenant.
 *
 * Listado: `audit.logs.read` (plantillas ADMIN y AUDITOR) y SYSTEM_ADMIN (plataforma, por audiencia).
 * Export: `audit.logs.export` (plantilla ADMIN) y SYSTEM_ADMIN — AUDITOR no exporta (delta home / SEC-REVIEW).
 * ADR-120 ola 7: el permiso es la única autoridad dentro del tenant; `@Roles` ya no es techo.
 * Schema/tenant solo desde JWT vía TenantContext (SYSTEM_ADMIN: X-Tenant-Slug en middleware
 * de plataforma; roles tenant no amplían schema por header).
 *
 * Los registros son de solo lectura — la escritura es append-only via AuditService.
 *
 * Prefijo: /api/v1/audit-logs
 * HLD-MOD01-ARQUITECTURA-v1.0 Seccion 4 (GET /api/v1/audit-logs)
 * PROMPT-MOD02-DASHBOARD-PORTAL-DELTA-UX A-3 / D-SEC-01
 */
@Controller('audit-logs')
@UseGuards(JwtAuthGuard, AudienceGuard, RolesGuard, PermissionsGuard)
@SkipAudit()
@ApiTags('audit-logs')
@ApiBearerAuth('access-token')
@TenantAudience(PlatformRole.SYSTEM_ADMIN)
export class AuditController {
  constructor(private readonly auditQueryService: AuditQueryService) {}

  /**
   * Consulta el audit log del tenant con filtros opcionales y paginacion cursor-based.
   *
   * GET /api/v1/audit-logs?cursor=uuid&limit=50&action=LOGIN&entityType=User
   */
  @Get()
  @Permissions(AccessPermissionKey.AUDIT_LOGS_READ)
  @ApiOperation({
    summary: 'Consultar audit log del tenant con filtros y paginacion cursor-based',
    description:
      'Filtros: action, entityType, entityId, userId, fromDate, toDate (ISO 8601), group, part. Paginación cursor-based. ' +
      'AUDITOR: solo lectura del listado (sin export). Sin `inventory.costs.read`, los costos de ' +
      'inventario se omiten de `oldValue`, `newValue` y `changedFields`, también en registros ' +
      'anteriores; los precios de compra se ven además con `inventory.purchasing.read`.',
  })
  @ApiResponse({
    status: 200,
    description: 'Lista de entradas de audit.',
    type: AuditLogListResponseDto,
  })
  async findAll(
    @Query() dto: ListAuditLogsDto,
    @RequestPermissions() permissions: readonly AccessPermissionKey[] | undefined,
  ): Promise<AuditLogListResponseDto> {
    return this.auditQueryService.query(dto, permissions);
  }

  @Get('summary')
  @Permissions(AccessPermissionKey.AUDIT_LOGS_READ)
  @ApiOperation({
    summary: 'Conteos del historial por grupo y parte',
    description:
      'Mismos filtros que el listado, sin group, part, cursor ni limit. `from` y `to` (inclusivos) ' +
      'son el intervalo que se pide al listado y a la exportación. Rango inválido: 400.',
  })
  @ApiResponse({ status: 200, description: 'Conteos.', type: AuditHistorySummaryDto })
  async summary(@Query() dto: AuditLogsSummaryQueryDto): Promise<AuditHistorySummaryDto> {
    return this.auditQueryService.summary(dto);
  }

  /**
   * Export CSV acotado: ADMIN + SYSTEM_ADMIN únicamente.
   * AUDITOR queda fuera a propósito (home solo necesita listado reciente).
   */
  @Get('export')
  @Permissions(AccessPermissionKey.AUDIT_LOGS_EXPORT)
  @ApiOperation({
    summary: 'Exportar audit log del tenant a CSV',
    description:
      'Mismos filtros que el listado, incluidos group y part (sin cursor/limit). Máximo 5000 filas. ' +
      'Si se trunca, responde con header X-Export-Truncated: true y una fila comentario en el CSV. ' +
      'SYSTEM_ADMIN debe enviar X-Tenant-Slug. No disponible para AUDITOR.',
  })
  @ApiProduces('text/csv')
  @ApiResponse({
    status: 200,
    description: 'Archivo CSV (text/csv). Header X-Export-Truncated si aplica.',
  })
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async export(
    @Query() dto: ListAuditLogsDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const result = await this.auditQueryService.exportCsv(dto);
    const filename = `audit-logs-${new Date().toISOString().slice(0, 10)}.csv`;
    const headers: Record<string, string> = {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
    };
    if (result.truncated) {
      headers[AUDIT_EXPORT_TRUNCATED_HEADER] = 'true';
    }
    response.set(headers);
    return new StreamableFile(Buffer.from(result.csv, 'utf-8'));
  }
}

documentRoutePermissions(AuditController);
