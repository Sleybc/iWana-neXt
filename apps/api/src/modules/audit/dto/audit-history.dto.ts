import { ApiProperty, ApiPropertyOptional, IntersectionType, OmitType } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import {
  AUDIT_HISTORY_GROUPS,
  AUDIT_HISTORY_PARTS,
  AUDIT_HISTORY_WINDOWS,
  type AuditHistoryGroup,
  type AuditHistoryPart,
  type AuditHistorySummary,
  type AuditHistoryWindow,
} from '@iwana/shared';
import { QueryAuditLogsDto } from './query-audit-logs.dto';
import { QueryPlatformAuditLogsDto } from './query-platform-audit-logs.dto';

const ALL_PARTS = [...new Set(Object.values(AUDIT_HISTORY_PARTS).flat())];

/** Filtro por tarjeta: lo admiten el listado y la exportación. */
export class AuditHistoryFilterDto {
  @ApiPropertyOptional({
    enum: AUDIT_HISTORY_GROUPS,
    description: 'Grupo del historial. Sin él, todo.',
  })
  @IsOptional()
  @IsIn(AUDIT_HISTORY_GROUPS)
  group?: AuditHistoryGroup;

  @ApiPropertyOptional({
    enum: ALL_PARTS,
    description:
      'Parte del grupo. Sin `group`: critical, medium o normal. Una combinación inválida responde 400.',
  })
  @IsOptional()
  @IsIn(ALL_PARTS)
  part?: AuditHistoryPart;
}

export class AuditHistoryWindowDto {
  @ApiPropertyOptional({
    enum: AUDIT_HISTORY_WINDOWS,
    default: '24h',
    description: 'Ventana móvil hasta ahora. Se ignora si llega `fromDate` o `toDate`.',
  })
  @IsOptional()
  @IsIn(AUDIT_HISTORY_WINDOWS)
  window?: AuditHistoryWindow;
}

export class ListAuditLogsDto extends IntersectionType(QueryAuditLogsDto, AuditHistoryFilterDto) {}

export class ListPlatformAuditLogsDto extends IntersectionType(
  QueryPlatformAuditLogsDto,
  AuditHistoryFilterDto,
) {}

export class AuditLogsSummaryQueryDto extends IntersectionType(
  OmitType(QueryAuditLogsDto, ['cursor', 'limit'] as const),
  AuditHistoryWindowDto,
) {}

export class PlatformAuditLogsSummaryQueryDto extends IntersectionType(
  OmitType(QueryPlatformAuditLogsDto, ['cursor', 'limit'] as const),
  AuditHistoryWindowDto,
) {}

const countsSchema = (keys: readonly string[]) => ({
  type: 'object' as const,
  required: [...keys],
  properties: Object.fromEntries(keys.map((key) => [key, { type: 'integer' as const }])),
});

export class AuditHistorySummaryDto implements AuditHistorySummary {
  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'Inicio inclusivo; `null` si solo se envió `toDate`.',
  })
  from: string | null;

  @ApiProperty({ type: String, format: 'date-time', description: 'Fin inclusivo.' })
  to: string;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'Inicio inclusivo del periodo anterior, que acaba justo antes de `from`.',
  })
  previousFrom: string | null;

  @ApiProperty({ type: 'integer' })
  total: number;

  @ApiProperty(countsSchema(AUDIT_HISTORY_GROUPS))
  groups: AuditHistorySummary['groups'];

  @ApiProperty({
    type: 'object',
    required: Object.keys(AUDIT_HISTORY_PARTS),
    properties: Object.fromEntries(
      Object.entries(AUDIT_HISTORY_PARTS).map(([name, parts]) => [name, countsSchema(parts)]),
    ),
  })
  parts: AuditHistorySummary['parts'];

  @ApiProperty({
    ...countsSchema(['total', ...AUDIT_HISTORY_GROUPS]),
    nullable: true,
    description: '`null` cuando el rango no tiene inicio.',
  })
  previous: AuditHistorySummary['previous'];
}
