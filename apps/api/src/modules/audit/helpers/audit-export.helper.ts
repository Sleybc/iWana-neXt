import { BadRequestException } from '@nestjs/common';
import type { ObjectLiteral, SelectQueryBuilder } from 'typeorm';
import { auditActionLabel, auditEntityTypeLabel } from '@iwana/shared';

/** Máximo de filas en export CSV sync (sin BullMQ). */
export const AUDIT_EXPORT_MAX_ROWS = 5000;

export const AUDIT_EXPORT_TRUNCATED_HEADER = 'X-Export-Truncated';

export interface AuditCsvRowInput {
  createdAt: Date;
  action: string;
  entityType: string;
  entityId: string | null;
  /** displayName del actor, o "Sistema" */
  actorLabel: string;
  requestId: string | null;
}

export interface PlatformAuditCsvRowInput extends AuditCsvRowInput {
  ipAddress: string | null;
}

export interface AuditCsvExportResult {
  csv: string;
  truncated: boolean;
  rowCount: number;
}

/** Colombia no tiene horario de verano: el desfase es fijo. */
const BOGOTA_OFFSET = '-05:00';
const DAY_MS = 24 * 60 * 60 * 1000;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const HAS_OFFSET = /(?:Z|[+-]\d{2}(?::?\d{2})?)$/i;

export interface AuditExportRange {
  from: Date | null;
  /** Límite superior; con `toExclusive` es el comienzo del día siguiente. */
  to: Date | null;
  toExclusive: boolean;
}

/**
 * Rango de la exportación de la empresa: una fecha sin hora es el día completo en Colombia y un
 * instante sin zona se lee en hora de Colombia.
 */
export function resolveAuditExportRange(fromDate?: string, toDate?: string): AuditExportRange {
  const parse = (value: string): Date => {
    const dateOnly = DATE_ONLY.test(value);
    const date = new Date(
      dateOnly
        ? `${value}T00:00:00${BOGOTA_OFFSET}`
        : HAS_OFFSET.test(value)
          ? value
          : `${value}${BOGOTA_OFFSET}`,
    );
    // El día 30 de febrero lo acepta el validador ISO y `Date` lo corre a marzo.
    const day = value.slice(0, 10);
    const rolled =
      DATE_ONLY.test(day) && new Date(`${day}T00:00:00Z`).toJSON()?.slice(0, 10) !== day;
    if (Number.isNaN(date.getTime()) || rolled) {
      throw new BadRequestException('Fecha del rango no válida.');
    }
    return date;
  };

  const from = fromDate ? parse(fromDate) : null;
  const toExclusive = Boolean(toDate && DATE_ONLY.test(toDate));
  const end = toDate ? parse(toDate) : null;
  const to = end && toExclusive ? new Date(end.getTime() + DAY_MS) : end;
  if (from && to && (toExclusive ? from >= to : from > to)) {
    throw new BadRequestException('La fecha inicial no puede ser posterior a la final.');
  }
  return { from, to, toExclusive };
}

export function applyAuditExportRange<T extends ObjectLiteral>(
  qb: SelectQueryBuilder<T>,
  alias: string,
  { from, to, toExclusive }: AuditExportRange,
): SelectQueryBuilder<T> {
  if (from) qb.andWhere(`${alias}.createdAt >= :exportFrom`, { exportFrom: from });
  if (to) {
    qb.andWhere(`${alias}.createdAt ${toExclusive ? '<' : '<='} :exportTo`, { exportTo: to });
  }
  return qb;
}

/**
 * Aplica filtro de rango de fechas `createdAt` sobre un QueryBuilder.
 *
 * Variante para QueryBuilder (a diferencia de `buildCreatedAtFilter` que
 * retorna `FindOperator` para `repo.find`). Usa predicados SQL escalares
 * (`>=`, `<=`, `BETWEEN`) con parámetros nombrados.
 *
 * @param qb — QueryBuilder sobre el que se aplica el filtro.
 * @param alias — Alias de la entidad (ej. 'audit').
 * @param fromDate — ISO inicio del rango (inclusivo).
 * @param toDate — ISO fin del rango (inclusivo).
 */
export function applyCreatedAtFilter(
  qb: SelectQueryBuilder<any>,
  alias: string,
  fromDate?: string,
  toDate?: string,
): void {
  if (fromDate && toDate) {
    qb.andWhere(`${alias}.createdAt BETWEEN :fromDate AND :toDate`, {
      fromDate: new Date(fromDate),
      toDate: new Date(toDate),
    });
  } else if (fromDate) {
    qb.andWhere(`${alias}.createdAt >= :fromDate`, {
      fromDate: new Date(fromDate),
    });
  } else if (toDate) {
    qb.andWhere(`${alias}.createdAt <= :toDate`, {
      toDate: new Date(toDate),
    });
  }
}

/**
 * Celda entre comillas. Un valor cuyo primer carácter visible es `=`, `+`, `-` o `@`, o que
 * empieza por tabulador o salto de línea, se antepone con `'` para que la hoja de cálculo no lo
 * ejecute como fórmula (inyección CSV, OWASP).
 */
function escapeCsvCell(raw: string): string {
  const value = /^(\s*[=+\-@]|[\t\r\n])/.test(raw) ? `'${raw}` : raw;
  return `"${value.replace(/"/g, '""')}"`;
}

const toCsv = (rows: string[][]): string =>
  rows.map((cells) => cells.map(escapeCsvCell).join(',')).join('\r\n');

const BOGOTA_DATE_TIME = new Intl.DateTimeFormat('es-CO', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
  timeZone: 'America/Bogota',
});

const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * CSV de la empresa: BOM UTF-8, hora de Colombia, nombres legibles y sin dirección IP. El aviso
 * de truncado va solo en la cabecera HTTP, para no romper las columnas.
 */
export function buildAuditCsv(rows: AuditCsvRowInput[]): string {
  return `\uFEFF${toCsv([
    ['Fecha', 'Acción', 'Entidad', 'ID de entidad', 'Actor', 'ID de solicitud'],
    ...rows.map((row) => [
      BOGOTA_DATE_TIME.format(row.createdAt),
      auditActionLabel(row.action),
      capitalize(auditEntityTypeLabel(row.entityType) || 'otro registro'),
      row.entityId ?? '',
      row.actorLabel,
      row.requestId ?? '',
    ]),
  ])}`;
}

/** CSV de plataforma: conserva columnas, códigos, fecha UTC y la fila de aviso. */
export function buildPlatformAuditCsv(
  rows: PlatformAuditCsvRowInput[],
  options?: { truncated?: boolean },
): string {
  return toCsv([
    ...(options?.truncated ? [[`Export limitado a ${AUDIT_EXPORT_MAX_ROWS} registros`]] : []),
    ['Fecha', 'Acción', 'Entidad', 'ID de entidad', 'Actor', 'IP', 'ID de solicitud'],
    ...rows.map((row) => [
      row.createdAt.toISOString(),
      row.action,
      row.entityType,
      row.entityId ?? '',
      row.actorLabel,
      row.ipAddress ?? '',
      row.requestId ?? '',
    ]),
  ]);
}
