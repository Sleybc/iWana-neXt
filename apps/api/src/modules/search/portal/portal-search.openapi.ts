import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import {
  AcquisitionChannel,
  BILLING_DOCUMENT_STATUSES,
  ContractResponseSchema,
  ExecutionOrderStatus,
  ExpedienteStatus,
  PersonType,
  PORTAL_SEARCH_DEFAULT_LIMIT,
  PORTAL_SEARCH_CONTRACT_MATCHED_FIELDS,
  PORTAL_SEARCH_GROUP_STATUSES,
  PORTAL_SEARCH_GROUP_TYPES,
  PORTAL_SEARCH_IDENTIFIER_KINDS,
  PORTAL_SEARCH_MAX_LIMIT,
  PORTAL_SEARCH_MAX_QUERY_LENGTH,
  PORTAL_SEARCH_PRIVACY_STATES,
  PORTAL_SEARCH_QUERY_KINDS,
  PORTAL_SEARCH_RATE_LIMIT_WINDOWS,
  SerializedAssetStatus,
  SubscriberStatus,
  TicketStatus,
  TicketType,
  UserRole,
  UserStatus,
  WfmWorkType,
} from '@iwana/shared';

/**
 * Espejo OpenAPI del contrato Zod congelado v3 (`@iwana/shared`, portal-search.contract).
 * `portal-search.controller.http.spec.ts` compara con el esquema Zod las claves, `required`,
 * `nullable` y los enums de cada objeto.
 */
const id: SchemaObject = { type: 'string', format: 'uuid' };
const shortText: SchemaObject = { type: 'string', minLength: 1, maxLength: 200 };
const nullableText: SchemaObject = { ...shortText, nullable: true };
const privacy: SchemaObject = { type: 'string', enum: [...PORTAL_SEARCH_PRIVACY_STATES] };
const matchedBy: SchemaObject = {
  type: 'string',
  // OpenAPI 3.0: con `nullable` el enum debe incluir null.
  enum: [...PORTAL_SEARCH_IDENTIFIER_KINDS, null],
  nullable: true,
  description: 'Identificador por el que coincidió; null si coincidió como texto.',
};

const isoDate: SchemaObject = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' };
const dateTime: SchemaObject = { type: 'string', format: 'date-time' };

/** `title` admite null salvo en los ítems cuyo título es el identificador buscado (`required`). */
function item(
  type: string,
  properties: Record<string, SchemaObject>,
  title: SchemaObject = nullableText,
  optional: readonly string[] = [],
): SchemaObject {
  const all: Record<string, SchemaObject> = {
    type: { type: 'string', enum: [type] },
    id,
    title,
    ...properties,
    matchedBy,
  };
  return {
    type: 'object',
    additionalProperties: false,
    required: Object.keys(all).filter((key) => !optional.includes(key)),
    properties: all,
  };
}

export const PORTAL_SEARCH_ITEM_OPENAPI_SCHEMAS: Record<string, SchemaObject> = {
  // v3 (ADR-120 RF-ACC-33): con `matchedBy` la fila trae solo id y nombre visible; `status`,
  // `municipality` y `maskedDocument` llegan en null.
  subscriber: item('subscriber', {
    privacy,
    status: {
      type: 'string',
      enum: [...Object.values(SubscriberStatus), null],
      nullable: true,
      description: 'Null en la fila que coincide por identificador (v3).',
    },
    personType: { type: 'string', enum: Object.values(PersonType) },
    municipality: {
      ...nullableText,
      description: 'Municipio del servicio; null si está protegido o coincide por identificador.',
    },
    maskedDocument: {
      type: 'string',
      nullable: true,
      maxLength: 60,
      pattern: '^•+[^•]{0,4}$',
      description:
        'Documento enmascarado: solo los últimos 4 caracteres visibles; null si coincide por identificador (v3).',
    },
  }),
  contract: item('contract', {
    privacy,
    subscriberId: id,
    status: { type: 'string', enum: [...ContractResponseSchema.shape.status.options] },
    planName: nullableText,
    municipality: nullableText,
    matchedField: {
      type: 'string',
      enum: [...PORTAL_SEARCH_CONTRACT_MATCHED_FIELDS, null],
      nullable: true,
      description:
        'Campo del contrato por el que coincidió el texto; null si el titular está protegido.',
    },
  }),
  opportunity: item('opportunity', {
    privacy,
    status: { type: 'string', enum: Object.values(ExpedienteStatus) },
    channel: { type: 'string', enum: Object.values(AcquisitionChannel) },
    municipality: nullableText,
    createdAt: { type: 'string', format: 'date-time' },
  }),
  ticket: item(
    'ticket',
    {
      category: { type: 'string', enum: Object.values(TicketType) },
      status: { type: 'string', enum: Object.values(TicketStatus) },
      filedAt: dateTime,
    },
    shortText,
  ),
  execution_order: item(
    'execution_order',
    {
      orderType: { type: 'string', enum: Object.values(WfmWorkType) },
      status: { type: 'string', enum: Object.values(ExecutionOrderStatus) },
      scheduledAt: { ...dateTime, nullable: true },
      municipality: nullableText,
    },
    shortText,
  ),
  invoice: item(
    'invoice',
    {
      status: { type: 'string', enum: [...BILLING_DOCUMENT_STATUSES] },
      periodStart: isoDate,
      periodEnd: isoDate,
      dueDate: isoDate,
    },
    shortText,
  ),
  equipment: item(
    'equipment',
    {
      brand: nullableText,
      model: nullableText,
      status: { type: 'string', enum: Object.values(SerializedAssetStatus) },
      warehouse: nullableText,
    },
    shortText,
  ),
  // `role` es un campo de seguridad: solo con `users.security.read` (ADR-120 D-3).
  user: item(
    'user',
    {
      role: { type: 'string', enum: Object.values(UserRole) },
      status: { type: 'string', enum: Object.values(UserStatus) },
    },
    nullableText,
    ['role'],
  ),
};

export const PORTAL_SEARCH_REQUEST_OPENAPI_SCHEMA: SchemaObject = {
  type: 'object',
  additionalProperties: false,
  required: ['q'],
  properties: {
    q: { type: 'string', minLength: 1, maxLength: PORTAL_SEARCH_MAX_QUERY_LENGTH },
    limit: {
      type: 'integer',
      minimum: 1,
      maximum: PORTAL_SEARCH_MAX_LIMIT,
      default: PORTAL_SEARCH_DEFAULT_LIMIT,
    },
    groups: {
      type: 'array',
      minItems: 1,
      maxItems: PORTAL_SEARCH_GROUP_TYPES.length,
      uniqueItems: true,
      items: { type: 'string', enum: [...PORTAL_SEARCH_GROUP_TYPES] },
      description:
        'Opcional: restringe la búsqueda a esos grupos. Solo cuenta la intersección con los que el actor puede leer.',
    },
  },
};

export const PORTAL_SEARCH_RESPONSE_OPENAPI_SCHEMA: SchemaObject = {
  type: 'object',
  additionalProperties: false,
  required: ['data'],
  properties: {
    data: {
      type: 'object',
      additionalProperties: false,
      required: ['q', 'queryKind', 'exactMatch', 'groups'],
      properties: {
        q: { type: 'string', maxLength: PORTAL_SEARCH_MAX_QUERY_LENGTH },
        queryKind: { type: 'string', enum: [...PORTAL_SEARCH_QUERY_KINDS] },
        exactMatch: {
          type: 'object',
          nullable: true,
          additionalProperties: false,
          required: ['type', 'id', 'matchedBy'],
          properties: {
            type: { type: 'string', enum: [...PORTAL_SEARCH_GROUP_TYPES] },
            id,
            matchedBy: { type: 'string', enum: [...PORTAL_SEARCH_IDENTIFIER_KINDS] },
          },
        },
        groups: {
          type: 'array',
          maxItems: PORTAL_SEARCH_GROUP_TYPES.length,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['type', 'status', 'total', 'items'],
            properties: {
              type: { type: 'string', enum: [...PORTAL_SEARCH_GROUP_TYPES] },
              status: { type: 'string', enum: [...PORTAL_SEARCH_GROUP_STATUSES] },
              total: { type: 'integer', minimum: 0, nullable: true },
              items: {
                type: 'array',
                maxItems: PORTAL_SEARCH_MAX_LIMIT,
                items: { oneOf: Object.values(PORTAL_SEARCH_ITEM_OPENAPI_SCHEMAS) },
              },
            },
          },
        },
      },
    },
  },
};

export const PORTAL_SEARCH_RATE_LIMITED_OPENAPI_SCHEMA: SchemaObject = {
  type: 'object',
  additionalProperties: false,
  required: ['code', 'message', 'window', 'retryAfterSeconds'],
  properties: {
    code: { type: 'string', enum: ['PORTAL_SEARCH_RATE_LIMITED'] },
    message: { type: 'string' },
    window: { type: 'string', enum: [...PORTAL_SEARCH_RATE_LIMIT_WINDOWS] },
    retryAfterSeconds: { type: 'integer', minimum: 1, maximum: 3600 },
  },
};
