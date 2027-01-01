import { ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import type { QueryRunner, SelectQueryBuilder } from 'typeorm';
import type { OperationalTask } from '@iwana/db';
import {
  foldTaskSearchText,
  TASK_SEARCH_ERROR_CODES,
  TaskOriginContext,
  TaskRecipientType,
} from '@iwana/shared';
import { canonicalTitularId, canonicalTitularIdSql } from '../../crm/ports/canonical-titular-id';
import type {
  CrmSubscriberReadPort,
  CrmTicketPartyLookup,
} from '../../crm/ports/crm-subscriber-read.port';
import { withoutProtectedTitulars } from '../../crm/ports/without-protected-titulars';
import { escapeLikePattern } from './execution-order-queues';

/**
 * Titulares distintos cuyo estado se comprueba en una búsqueda. El CRM los resuelve en una
 * consulta por tipo sobre la clave primaria: mil caben de sobra en el corte por tiempo, y un texto
 * que toca más clientes no identifica nada. Al superarlo se pide precisar (422), nunca se recorta.
 */
export const TASK_SEARCH_MAX_TITULARS = 1000;

/** Corte por sentencia de la transacción de búsqueda (`SET LOCAL statement_timeout`). */
// atajo: 3 s por sentencia, no por petición (0,4 s con 20 000 tareas); poner plazo total si el volumen crece.
export const TASK_SEARCH_STATEMENT_TIMEOUT_MS = 3000;

const UUID_SQL = '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
const RECIPIENT_ID = canonicalTitularIdSql('task.recipient_ref_id');
const ORIGIN_ID = canonicalTitularIdSql('task.origin_ref_id');

const NUMBER_MATCH = "task.task_number ILIKE :searchPattern ESCAPE '\\'";
/** `foldTaskSearchText` en SQL, sin extensiones (PostgreSQL 13 o superior, base en UTF8). */
const folded = (column: string): string =>
  `regexp_replace(normalize(${column}, NFD), '[\\u0300-\\u036f]', '', 'g')`;

/** Única para la obtención de titulares y para el predicado: si divergieran, habría un hueco. */
const TEXT_MATCH =
  `(${folded('task.title')} ILIKE :searchTextPattern ESCAPE '\\'` +
  ` OR ${folded('task.recipient_label')} ILIKE :searchTextPattern ESCAPE '\\')`;

/**
 * Referencia servible: la que no es un UUID (no es una parte del CRM) o está entre las que el CRM
 * dio por disponibles. Es una lista de permitidos: una referencia no comprobada (una tarea creada
 * entre las dos consultas) no coincide por texto.
 */
const servable = (idSql: string, param: string): string =>
  `COALESCE(${idSql} !~ '${UUID_SQL}' OR ${idSql} = ANY(CAST(:${param} AS text[])), true)`;

export const sqlStateOf = (error: unknown): string | undefined => {
  const failure = error as { code?: string; driverError?: { code?: string } } | null;
  return failure?.driverError?.code ?? failure?.code;
};

/**
 * Añade la búsqueda a la consulta ya acotada (tenant, alcance y filtros), antes de los conteos:
 * coincide el número, o el título o destinatario si ningún titular de la tarea está protegido.
 * Titular: el destinatario cliente o prospecto (expediente) y el expediente de origen CRM.
 */
export async function applyTaskSearch(
  qb: SelectQueryBuilder<OperationalTask>,
  term: string,
  crm: CrmSubscriberReadPort | undefined,
  qr: QueryRunner,
): Promise<void> {
  qb.setParameters({
    searchPattern: `%${escapeLikePattern(term)}%`,
    // Se pliega antes de escapar.
    searchTextPattern: `%${escapeLikePattern(foldTaskSearchText(term))}%`,
    searchSubscriberType: TaskRecipientType.SUBSCRIBER,
    searchProspectType: TaskRecipientType.PROSPECT,
    searchCrmOrigin: TaskOriginContext.CRM,
  });
  const allowed = await servableTitulars(qb, crm, qr);
  const idsOf = (type: CrmTicketPartyLookup['type']) =>
    allowed.filter((reference) => reference.type === type).map((reference) => reference.id);

  qb.andWhere(
    `(${NUMBER_MATCH} OR (${TEXT_MATCH}` +
      ' AND CASE task.recipient_type::text' +
      ` WHEN :searchSubscriberType THEN ${servable(RECIPIENT_ID, 'searchSubscribers')}` +
      ` WHEN :searchProspectType THEN ${servable(RECIPIENT_ID, 'searchExpedientes')}` +
      ' ELSE true END' +
      ` AND (task.origin_context <> :searchCrmOrigin OR ${servable(ORIGIN_ID, 'searchExpedientes')})))`,
    { searchSubscribers: idsOf('SUBSCRIBER'), searchExpedientes: idsOf('EXPEDIENTE') },
  );
}

/** Titulares, entre las tareas que coinciden por texto, que el CRM permite servir. */
async function servableTitulars(
  qb: SelectQueryBuilder<OperationalTask>,
  crm: CrmSubscriberReadPort | undefined,
  qr: QueryRunner,
): Promise<CrmTicketPartyLookup[]> {
  const candidates = (typeSql: string, idSql: string, condition: string) =>
    qb
      .clone()
      .orderBy()
      .select(typeSql, 'type')
      .addSelect(idSql, 'id')
      .distinct(true)
      .andWhere(TEXT_MATCH)
      .andWhere(condition)
      .limit(TASK_SEARCH_MAX_TITULARS + 1)
      .getRawMany<{ type: string; id: string | null }>();

  // En serie: las dos comparten la conexión de la transacción.
  const recipients = await candidates(
    'task.recipient_type::text',
    RECIPIENT_ID,
    'task.recipient_type IN (:searchSubscriberType, :searchProspectType) AND task.recipient_ref_id IS NOT NULL',
  );
  const origins = await candidates(
    'task.origin_context::text',
    ORIGIN_ID,
    'task.origin_context = :searchCrmOrigin AND task.origin_ref_id IS NOT NULL',
  );

  const references = new Map<string, CrmTicketPartyLookup>();
  for (const { type, id } of [...recipients, ...origins]) {
    if (!id || !canonicalTitularId(id)) continue;
    const party = type === TaskRecipientType.SUBSCRIBER ? 'SUBSCRIBER' : 'EXPEDIENTE';
    references.set(`${party}:${id}`, { type: party, id });
  }

  if (Math.max(recipients.length, origins.length, references.size) > TASK_SEARCH_MAX_TITULARS) {
    throw new UnprocessableEntityException({
      code: TASK_SEARCH_ERROR_CODES.TOO_BROAD,
      message: 'La búsqueda abarca demasiados clientes. Escribe un texto más preciso.',
    });
  }
  if (references.size === 0) return [];

  try {
    if (!crm) throw new Error('Sin puerto de CRM.');
    return await withoutProtectedTitulars([...references.values()], (row) => [row], crm, qr);
  } catch (error) {
    if (sqlStateOf(error) === '57014') throw error;
    throw new ServiceUnavailableException({
      code: TASK_SEARCH_ERROR_CODES.HOLDER_CHECK_UNAVAILABLE,
      message: 'No fue posible comprobar los datos de los clientes. Intenta de nuevo.',
    });
  }
}
