/**
 * Traducción a SQL de la clasificación del historial (`@iwana/shared`): el filtro `group` / `part`
 * y el resumen usan las mismas condiciones, así la tarjeta cuadra con su lista y su exportación.
 */
import { BadRequestException } from '@nestjs/common';
import type { ObjectLiteral, SelectQueryBuilder } from 'typeorm';
import {
  AUDIT_AUTH_ACTIONS,
  AUDIT_CRITICAL_ACTIONS,
  AUDIT_CRITICAL_UPDATE_FIELDS,
  AUDIT_HISTORY_GROUPS,
  AUDIT_HISTORY_PARTS,
  AUDIT_MEDIUM_ACTIONS,
  AUDIT_MEDIUM_UPDATE_FIELDS,
  AUDIT_SECURITY_ACTIONS,
  AUDIT_TENANT_ACTIONS,
  AuditAction,
  isAuditHistoryFilter,
  type AuditHistoryGroup,
  type AuditHistoryPart,
  type AuditHistorySummary,
  type AuditHistoryWindow,
} from '@iwana/shared';
import { AUDIT_CHANGED_FIELDS_KEY } from './audit-changed-fields.storage';
import { isAuditSecretEntry } from './audit-sanitize.policy';

const PARAMS: Record<string, AuditAction[]> = {};

/** `audit.action IN (…)` con las acciones enlazadas como parámetro. */
function actionIn(name: string, actions: readonly AuditAction[]): string {
  PARAMS[name] = [...actions];
  return `audit.action IN (:...${name})`;
}

/**
 * El campo cambió, con la semántica de `computeDiff` sobre lo que ve el cliente: clave ausente
 * distinta de `null`, y sin los valores que el saneado de lectura retira.
 */
function fieldChanged(field: string): string {
  const hidden = [
    ...(isAuditSecretEntry(field, '') ? ["'string'"] : []),
    ...(isAuditSecretEntry(field, 0) ? ["'number'"] : []),
  ];
  const value = (column: string): string => {
    const json = `audit.${column} -> '${field}'`;
    return hidden.length
      ? `CASE WHEN jsonb_typeof(${json}) IN (${hidden.join(', ')}) THEN NULL ELSE ${json} END`
      : json;
  };
  return `(${value('old_value')}) IS DISTINCT FROM (${value('new_value')})`;
}

const CHANGED_LIST = `audit.new_value -> '${AUDIT_CHANGED_FIELDS_KEY}'`;

/** La lista guardada manda; una fila sin ella se sigue comparando campo a campo. */
const anyChanged = (fields: readonly string[]): string =>
  `(CASE WHEN jsonb_typeof(${CHANGED_LIST}) = 'array' ` +
  `THEN jsonb_exists_any(${CHANGED_LIST}, ARRAY[${fields.map((f) => `'${f}'`).join(', ')}]) ` +
  `ELSE ${fields.map(fieldChanged).join(' OR ')} END)`;

const isUpdate = actionIn('histUpdate', [AuditAction.UPDATE]);
const criticalChange = anyChanged(AUDIT_CRITICAL_UPDATE_FIELDS);
const sensitiveUpdate = `(${isUpdate} AND ${criticalChange})`;
const critical = `(${actionIn('histCritical', AUDIT_CRITICAL_ACTIONS)} OR ${sensitiveUpdate})`;
const medium = `(${actionIn('histMedium', AUDIT_MEDIUM_ACTIONS)} OR (${isUpdate} AND NOT ${criticalChange} AND ${anyChanged(AUDIT_MEDIUM_UPDATE_FIELDS)}))`;

const GROUP_SQL: Record<AuditHistoryGroup, string> = {
  critical,
  access: actionIn('histAccess', AUDIT_AUTH_ACTIONS),
  security: actionIn('histSecurity', [...AUDIT_SECURITY_ACTIONS, ...AUDIT_TENANT_ACTIONS]),
};

type PartSql = {
  [K in keyof typeof AUDIT_HISTORY_PARTS]: Record<(typeof AUDIT_HISTORY_PARTS)[K][number], string>;
};

const PART_SQL: PartSql = {
  critical: {
    failedLogins: actionIn('histFailedLogins', [AuditAction.LOGIN_FAILED]),
    deletions: actionIn('histDeletions', [AuditAction.DELETE]),
    sensitiveChanges: sensitiveUpdate,
    other: actionIn('histCriticalOther', [
      AuditAction.ACCOUNT_LOCKED,
      AuditAction.MFA_DISABLED,
      AuditAction.TENANT_SUSPENDED,
    ]),
  },
  access: {
    successful: actionIn('histSuccessful', [AuditAction.LOGIN]),
    failed: actionIn('histFailed', [AuditAction.LOGIN_FAILED]),
    other: actionIn('histAccessOther', [
      AuditAction.LOGOUT,
      AuditAction.REFRESH,
      AuditAction.ACCOUNT_LOCKED,
      AuditAction.EMAIL_VERIFIED,
    ]),
  },
  security: {
    passwords: actionIn('histPasswords', [
      AuditAction.PASSWORD_CHANGED,
      AuditAction.PASSWORD_RESET_REQUESTED,
      AuditAction.PASSWORD_RESET_COMPLETED,
    ]),
    twoStep: actionIn('histTwoStep', [
      AuditAction.MFA_ENABLED,
      AuditAction.MFA_DISABLED,
      AuditAction.MFA_SETUP_INITIATED,
    ]),
    companies: actionIn('histCompanies', AUDIT_TENANT_ACTIONS),
  },
  total: { critical, medium, normal: `(NOT ${critical} AND NOT ${medium})` },
};

/** Filtro de tarjeta sobre un QueryBuilder de auditoría con alias `audit`. */
export function applyAuditHistoryFilter<T extends ObjectLiteral>(
  qb: SelectQueryBuilder<T>,
  { group, part }: { group?: AuditHistoryGroup; part?: AuditHistoryPart },
): SelectQueryBuilder<T> {
  if (!isAuditHistoryFilter(group, part)) {
    throw new BadRequestException('La parte no pertenece al grupo del historial.');
  }
  if (part) {
    const parts: Record<string, string> = PART_SQL[group ?? 'total'];
    qb.andWhere(`(${parts[part]})`, PARAMS);
  } else if (group) {
    qb.andWhere(`(${GROUP_SQL[group]})`, PARAMS);
  }
  return qb;
}

export interface AuditHistoryRange {
  from: Date | null;
  to: Date;
  previousFrom: Date | null;
}

const WINDOW_MS: Record<AuditHistoryWindow, number> = {
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
};

/** Las fechas mandan sobre `window`. Sin inicio no hay periodo anterior. */
export function resolveAuditHistoryRange(
  query: { window?: AuditHistoryWindow; fromDate?: string; toDate?: string },
  now: Date = new Date(),
): AuditHistoryRange {
  const explicit = Boolean(query.fromDate || query.toDate);
  const to = query.toDate ? new Date(query.toDate) : now;
  const from = !explicit
    ? new Date(now.getTime() - WINDOW_MS[query.window ?? '24h'])
    : query.fromDate
      ? new Date(query.fromDate)
      : null;

  if (Number.isNaN(to.getTime()) || (from && Number.isNaN(from.getTime()))) {
    throw new BadRequestException('Fecha del rango no válida.');
  }
  if (from && from > to) {
    throw new BadRequestException('El inicio del rango es posterior a su fin.');
  }

  const previous = from ? new Date(2 * from.getTime() - to.getTime()) : null;
  // Antes del año 1 PostgreSQL no admite el literal ISO: no hay periodo anterior que comparar.
  return { from, to, previousFrom: previous && previous.getUTCFullYear() >= 1 ? previous : null };
}

/**
 * Resumen en una sola consulta agregada. `qb` trae los filtros del listado sin fechas; los límites
 * `from` y `to` son inclusivos, igual que en el listado, y el periodo anterior excluye `from`.
 */
export async function summarizeAuditHistory<T extends ObjectLiteral>(
  qb: SelectQueryBuilder<T>,
  { from, to, previousFrom }: AuditHistoryRange,
): Promise<AuditHistorySummary> {
  const current = from ? 'audit.createdAt >= :histFrom' : 'TRUE';
  const count = (...conditions: string[]): string =>
    `COUNT(*) FILTER (WHERE ${conditions.join(' AND ')})`;

  qb.select(count(current), 'total');
  for (const group of AUDIT_HISTORY_GROUPS) {
    qb.addSelect(count(current, GROUP_SQL[group]), `group_${group}`);
  }
  for (const [name, parts] of Object.entries(PART_SQL)) {
    for (const [part, sql] of Object.entries(parts)) {
      qb.addSelect(count(current, sql), `part_${name}_${part}`);
    }
  }
  if (previousFrom) {
    qb.addSelect(count('audit.createdAt < :histFrom'), 'previous_total');
    for (const group of AUDIT_HISTORY_GROUPS) {
      qb.addSelect(count('audit.createdAt < :histFrom', GROUP_SQL[group]), `previous_${group}`);
    }
  }

  const lowerBound = previousFrom ?? from;
  qb.andWhere('audit.createdAt <= :histTo');
  if (lowerBound) qb.andWhere('audit.createdAt >= :histLowerBound');
  qb.setParameters({ ...PARAMS, histFrom: from, histTo: to, histLowerBound: lowerBound });

  const row = (await qb.getRawOne<Record<string, string>>()) ?? {};
  const read = (key: string): number => Number(row[key] ?? 0);
  const groups = (prefix: string): AuditHistorySummary['groups'] => ({
    critical: read(`${prefix}_critical`),
    access: read(`${prefix}_access`),
    security: read(`${prefix}_security`),
  });
  const parts = Object.fromEntries(
    Object.entries(AUDIT_HISTORY_PARTS).map(([name, keys]) => [
      name,
      Object.fromEntries(keys.map((key) => [key, read(`part_${name}_${key}`)])),
    ]),
  ) as AuditHistorySummary['parts'];

  return {
    from: from?.toISOString() ?? null,
    to: to.toISOString(),
    previousFrom: previousFrom?.toISOString() ?? null,
    total: read('total'),
    groups: groups('group'),
    parts,
    previous: previousFrom ? { total: read('previous_total'), ...groups('previous') } : null,
  };
}
