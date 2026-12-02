import { z } from 'zod';
import { TicketStatus } from '../../enums/assurance/ticket-status.enum';
import { TicketType } from '../../enums/assurance/ticket-type.enum';
import { ExpedienteStatus } from '../../enums/crm/expediente-status.enum';
import { SerializedAssetStatus } from '../../enums/inventory/serialized-asset-status.enum';
import { ExecutionOrderStatus } from '../../enums/operations/execution-order-status.enum';
import { AcquisitionChannel } from '../../enums/crm/acquisition-channel.enum';
import { PersonType } from '../../enums/person-type.enum';
import { SubscriberStatus } from '../../enums/subscriber-status.enum';
import { WfmWorkType } from '../../enums/wfm/wfm-work-type.enum';
import { ContractResponseSchema } from '../../schemas/contract.schema';
import { BILLING_DOCUMENT_STATUSES } from '../billing/billing-constants';
import { UserRole } from '../../enums/user-role.enum';
import { UserStatus } from '../../enums/user-status.enum';

/**
 * Contrato congelado v2 de `POST /api/v1/portal/search` (ADR-119 D1, D4, D6, D8 y §2.1).
 * Después de congelado, cualquier cambio sube la versión y se notifica a fe-platform y sr-qa.
 * Lo usan el controlador (validación de entrada y salida) y el portal.
 *
 * v2 (B5): suma, sin tocar los cuatro ítems de v1, los ítems `ticket`, `execution_order`,
 * `invoice` y `equipment`. La revisión B7 se absorbió en v2 antes de su primer consumidor (el
 * portal aún no lo usa): `subscriberId` y `matchedField` en `contract`, vocabularios cerrados de
 * estado y canal, `groups` en la petición, `exactMatch` dentro de su grupo y el orden de §6.1.
 * `ip_assignment` queda fuera de la fase 1 (AI-EM-ARCH, 2026-11-30):
 * sigue siendo un tipo de grupo, pero ningún proveedor lo produce.
 *
 * v3 (ADR-120 ola 1, RF-ACC-33 y SR-12): un suscriptor que coincide por identificador responde
 * solo id y nombre visible. En esa fila `status`, `municipality` y `maskedDocument` llegan en
 * null y `matchedBy` dice por qué identificador coincidió; `status` pasa a admitir null.
 */
export const PORTAL_SEARCH_CONTRACT_VERSION = '3' as const;
/** Ruta bajo el prefijo global `api/v1`. El término viaja solo en el cuerpo, nunca en la URL. */
export const PORTAL_SEARCH_PATH = 'portal/search' as const;

export const PORTAL_SEARCH_MAX_QUERY_LENGTH = 100;
export const PORTAL_SEARCH_MAX_LIMIT = 10;
export const PORTAL_SEARCH_DEFAULT_LIMIT = 5;
/** Texto libre desde 3 caracteres (D4); los identificadores se reconocen por su forma. */
export const PORTAL_SEARCH_MIN_TEXT_LENGTH = 3;
/** Valores de partida de D1, a recalibrar con dos semanas de telemetría. */
export const PORTAL_SEARCH_RATE_LIMITS = { perMinute: 30, personalIdentifierPerHour: 120 } as const;

export const PORTAL_SEARCH_IDENTIFIER_KINDS = [
  'document',
  'phone',
  'email',
  'cun',
  'ticket_number',
  'order_number',
  'invoice_number',
  'serial',
  'mac',
  'ip',
] as const;
export type PortalSearchIdentifierKind = (typeof PORTAL_SEARCH_IDENTIFIER_KINDS)[number];

/** Identificadores personales: cuentan contra el sublímite por hora de D1. */
export const PORTAL_SEARCH_PERSONAL_IDENTIFIER_KINDS = [
  'document',
  'phone',
  'email',
] as const satisfies readonly PortalSearchIdentifierKind[];

/** Clase de la consulta: identificador, texto libre, o `none` si no alcanza ninguno. */
export const PORTAL_SEARCH_QUERY_KINDS = [
  ...PORTAL_SEARCH_IDENTIFIER_KINDS,
  'text',
  'none',
] as const;
export type PortalSearchQueryKind = (typeof PORTAL_SEARCH_QUERY_KINDS)[number];

/** Orden canónico de los grupos en la respuesta: el de la spec UX §6.1. */
export const PORTAL_SEARCH_GROUP_TYPES = [
  'subscriber',
  'ticket',
  'contract',
  'invoice',
  'opportunity',
  'execution_order',
  'equipment',
  'ip_assignment',
  'user',
] as const;
export type PortalSearchGroupType = (typeof PORTAL_SEARCH_GROUP_TYPES)[number];

/**
 * Roles de tenant que pueden buscar cada grupo (ADR-119 D5): única fuente para los proveedores del
 * API y para el portal. `ip_assignment` no figura: ningún proveedor lo produce en la fase 1.
 * `subscriber` tampoco: su grupo lo decide el permiso `crm.subscribers.list` (ADR-120 D4, ola 1).
 */
export const PORTAL_SEARCH_REQUIRED_ROLES_BY_GROUP = {
  ticket: [
    UserRole.ADMIN,
    UserRole.NOC,
    UserRole.SUPPORT,
    UserRole.TECHNICIAN,
    UserRole.CONTRACTOR,
    UserRole.AUDITOR,
  ],
  contract: [UserRole.ADMIN, UserRole.SALES, UserRole.SUPPORT, UserRole.AUDITOR],
  invoice: [
    UserRole.ADMIN,
    UserRole.ACCOUNTANT,
    UserRole.SUPPORT,
    UserRole.SALES,
    UserRole.AUDITOR,
  ],
  opportunity: [UserRole.ADMIN, UserRole.NOC, UserRole.SALES, UserRole.SUPPORT, UserRole.AUDITOR],
  execution_order: [
    UserRole.ADMIN,
    UserRole.NOC,
    UserRole.SUPPORT,
    UserRole.TECHNICIAN,
    UserRole.CONTRACTOR,
  ],
  equipment: [
    UserRole.ADMIN,
    UserRole.NOC,
    UserRole.SUPPORT,
    UserRole.TECHNICIAN,
    UserRole.AUDITOR,
  ],
  user: [UserRole.ADMIN],
} as const satisfies Partial<Record<PortalSearchGroupType, readonly UserRole[]>>;

export const PORTAL_SEARCH_GROUP_STATUSES = ['ok', 'error', 'timeout'] as const;
export type PortalSearchGroupStatus = (typeof PORTAL_SEARCH_GROUP_STATUSES)[number];

/**
 * Restricción de privacidad del titular servido. Sin `canSeeBlocked` los bloqueados y
 * anonimizados no llegan; con él llegan marcados y sin municipio ni alias (D5, §2.1).
 */
export const PORTAL_SEARCH_PRIVACY_STATES = ['none', 'blocked', 'anonymized'] as const;

/** Campos prohibidos en toda la respuesta (D6). La prueba de contrato los busca en profundidad. */
export const PORTAL_SEARCH_FORBIDDEN_KEYS = [
  'email',
  'phone',
  'documentNumber',
  'address',
] as const;

export const PortalSearchRequestSchema = z
  .object({
    q: z.string().trim().min(1).max(PORTAL_SEARCH_MAX_QUERY_LENGTH),
    limit: z
      .number()
      .int()
      .min(1)
      .max(PORTAL_SEARCH_MAX_LIMIT)
      .default(PORTAL_SEARCH_DEFAULT_LIMIT),
    /**
     * Opcional: restringe la búsqueda a esos grupos (alcance de la capa 2). Solo cuenta la
     * intersección con los grupos que el actor puede leer; el límite de uso se consume igual.
     */
    groups: z
      .array(z.enum(PORTAL_SEARCH_GROUP_TYPES))
      .min(1)
      .max(PORTAL_SEARCH_GROUP_TYPES.length)
      .refine((groups) => new Set(groups).size === groups.length, {
        message: 'Los grupos no pueden repetirse.',
      })
      .optional(),
  })
  .strict();
export type PortalSearchRequest = z.infer<typeof PortalSearchRequestSchema>;
export type PortalSearchRequestInput = z.input<typeof PortalSearchRequestSchema>;

/** Campos del contrato por los que se busca texto (la dirección no se devuelve). */
export const PORTAL_SEARCH_CONTRACT_MATCHED_FIELDS = ['alias', 'address'] as const;

const idSchema = z.string().guid();
const shortTextSchema = z.string().min(1).max(200);
/** Vocabularios existentes: estado del contrato (`ContractResponseSchema`), canal y estado de factura. */
const contractStatusSchema = ContractResponseSchema.shape.status;
const invoiceStatusSchema = z.enum(BILLING_DOCUMENT_STATUSES);
const matchedBySchema = z.enum(PORTAL_SEARCH_IDENTIFIER_KINDS).nullable();
const privacySchema = z.enum(PORTAL_SEARCH_PRIVACY_STATES);
/** Salida de `maskDocumentNumber`: «•» y a lo sumo los últimos 4 caracteres visibles. */
const maskedDocumentSchema = z
  .string()
  .max(60)
  .regex(/^•+[^•]{0,4}$/u);

export const PortalSearchSubscriberItemSchema = z
  .object({
    type: z.literal('subscriber'),
    id: idSchema,
    /** Nombre o razón social; null si el titular está anonimizado («Suscriptor anonimizado»). */
    title: shortTextSchema.nullable(),
    privacy: privacySchema,
    /** Estado; null en la fila que coincide por identificador (v3, RF-ACC-33). */
    status: z.nativeEnum(SubscriberStatus).nullable(),
    personType: z.nativeEnum(PersonType),
    /**
     * Municipio del servicio principal; null si está bloqueado o anonimizado, o si la fila
     * coincide por identificador (v3).
     */
    municipality: shortTextSchema.nullable(),
    /** Últimos 4 caracteres del documento; null si coincide por identificador (v3). */
    maskedDocument: maskedDocumentSchema.nullable(),
    /** Identificador por el que coincidió; con él la fila trae solo id y nombre (v3). */
    matchedBy: matchedBySchema,
  })
  .strict();

export const PortalSearchContractItemSchema = z
  .object({
    type: z.literal('contract'),
    id: idSchema,
    /** Alias del contrato; null si el titular está bloqueado o anonimizado. */
    title: shortTextSchema.nullable(),
    privacy: privacySchema,
    /** Suscriptor titular: el portal arma la ruta `/crm/subscribers/{subscriberId}/services/{id}`. */
    subscriberId: idSchema,
    status: contractStatusSchema,
    planName: shortTextSchema.nullable(),
    municipality: shortTextSchema.nullable(),
    /** Campo por el que coincidió el texto; null si el titular está protegido (no se revela). */
    matchedField: z.enum(PORTAL_SEARCH_CONTRACT_MATCHED_FIELDS).nullable(),
    matchedBy: matchedBySchema,
  })
  .strict();

/** Oportunidad comercial = expediente de CRM (ADR-067 cl. 4). */
export const PortalSearchOpportunityItemSchema = z
  .object({
    type: z.literal('opportunity'),
    id: idSchema,
    /** Nombre del expediente; null si está anonimizado. */
    title: shortTextSchema.nullable(),
    privacy: privacySchema,
    status: z.nativeEnum(ExpedienteStatus),
    channel: z.nativeEnum(AcquisitionChannel),
    municipality: shortTextSchema.nullable(),
    createdAt: z.string().datetime({ offset: true }),
    matchedBy: matchedBySchema,
  })
  .strict();

export const PortalSearchUserItemSchema = z
  .object({
    type: z.literal('user'),
    id: idSchema,
    /** Nombre del usuario interno; null si no lo registró. */
    title: shortTextSchema.nullable(),
    role: z.nativeEnum(UserRole),
    status: z.nativeEnum(UserStatus),
    matchedBy: matchedBySchema,
  })
  .strict();

/** Ticket o PQR por número o CUN; `title` es el que coincidió. Sin asunto ni titular (§2.1). */
export const PortalSearchTicketItemSchema = z
  .object({
    type: z.literal('ticket'),
    id: idSchema,
    title: shortTextSchema,
    category: z.nativeEnum(TicketType),
    status: z.nativeEnum(TicketStatus),
    /** Fecha de radicación: presentación de la PQR o creación del ticket. */
    filedAt: z.string().datetime({ offset: true }),
    matchedBy: matchedBySchema,
  })
  .strict();

/** Orden de ejecución por número. Sin dirección, técnico ni titular (§2.1). */
export const PortalSearchExecutionOrderItemSchema = z
  .object({
    type: z.literal('execution_order'),
    id: idSchema,
    title: shortTextSchema,
    orderType: z.nativeEnum(WfmWorkType),
    status: z.nativeEnum(ExecutionOrderStatus),
    scheduledAt: z.string().datetime({ offset: true }).nullable(),
    municipality: shortTextSchema.nullable(),
    matchedBy: matchedBySchema,
  })
  .strict();

const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u);

/** Factura por número. Sin monto ni titular (§2.1). */
export const PortalSearchInvoiceItemSchema = z
  .object({
    type: z.literal('invoice'),
    id: idSchema,
    title: shortTextSchema,
    status: invoiceStatusSchema,
    periodStart: isoDateSchema,
    periodEnd: isoDateSchema,
    dueDate: isoDateSchema,
    matchedBy: matchedBySchema,
  })
  .strict();

/** Equipo por serial o MAC; `title` es el que coincidió. Sin titular (§2.1). */
export const PortalSearchEquipmentItemSchema = z
  .object({
    type: z.literal('equipment'),
    id: idSchema,
    title: shortTextSchema,
    brand: shortTextSchema.nullable(),
    model: shortTextSchema.nullable(),
    status: z.nativeEnum(SerializedAssetStatus),
    warehouse: shortTextSchema.nullable(),
    matchedBy: matchedBySchema,
  })
  .strict();

/** Tipos de ítem activos en v2; `ip_assignment` no tiene ítem en la fase 1. */
export const PortalSearchItemSchema = z.discriminatedUnion('type', [
  PortalSearchSubscriberItemSchema,
  PortalSearchContractItemSchema,
  PortalSearchOpportunityItemSchema,
  PortalSearchTicketItemSchema,
  PortalSearchExecutionOrderItemSchema,
  PortalSearchInvoiceItemSchema,
  PortalSearchEquipmentItemSchema,
  PortalSearchUserItemSchema,
]);
export type PortalSearchItem = z.infer<typeof PortalSearchItemSchema>;
export type PortalSearchItemType = PortalSearchItem['type'];

export const PortalSearchGroupSchema = z
  .object({
    type: z.enum(PORTAL_SEARCH_GROUP_TYPES),
    status: z.enum(PORTAL_SEARCH_GROUP_STATUSES),
    /** Registros visibles que coinciden, después de excluir lo oculto; null si el grupo falló. */
    total: z.number().int().min(0).nullable(),
    items: z.array(PortalSearchItemSchema).max(PORTAL_SEARCH_MAX_LIMIT),
  })
  .strict()
  .superRefine((group, ctx) => {
    if (group.status !== 'ok' && (group.total !== null || group.items.length > 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Un grupo en error o timeout no trae ítems ni total.',
      });
    }
    if (group.status === 'ok' && (group.total === null || group.total < group.items.length)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Un grupo ok trae un total no menor que los ítems servidos.',
      });
    }
    if (group.items.some((item) => item.type !== group.type)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Ítem de otro tipo en el grupo.' });
    }
  });
export type PortalSearchGroup = z.infer<typeof PortalSearchGroupSchema>;

/** Único registro visible que coincide por identificador; el portal lo abre con Enter. */
export const PortalSearchExactMatchSchema = z
  .object({
    type: z.enum(PORTAL_SEARCH_GROUP_TYPES),
    id: idSchema,
    matchedBy: z.enum(PORTAL_SEARCH_IDENTIFIER_KINDS),
  })
  .strict();
export type PortalSearchExactMatch = z.infer<typeof PortalSearchExactMatchSchema>;

export const PortalSearchResultSchema = z
  .object({
    /** Eco de la consulta recortada, para descartar respuestas obsoletas. */
    q: z.string().max(PORTAL_SEARCH_MAX_QUERY_LENGTH),
    queryKind: z.enum(PORTAL_SEARCH_QUERY_KINDS),
    exactMatch: PortalSearchExactMatchSchema.nullable(),
    /** Solo los grupos que el actor puede leer y que la consulta activó, en orden canónico. */
    groups: z.array(PortalSearchGroupSchema).max(PORTAL_SEARCH_GROUP_TYPES.length),
  })
  .strict()
  .superRefine((result, ctx) => {
    const { exactMatch } = result;
    if (!exactMatch) return;
    const group = result.groups.find((entry) => entry.type === exactMatch.type);
    if (!group?.items.some((item) => item.id === exactMatch.id)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['exactMatch'],
        message: 'exactMatch debe estar entre los ítems servidos de su grupo.',
      });
    }
  });
export type PortalSearchResult = z.infer<typeof PortalSearchResultSchema>;

export const PortalSearchResponseSchema = z.object({ data: PortalSearchResultSchema }).strict();
export type PortalSearchResponse = z.infer<typeof PortalSearchResponseSchema>;

export const PORTAL_SEARCH_RATE_LIMIT_WINDOWS = ['minute', 'hour'] as const;
export type PortalSearchRateLimitWindow = (typeof PORTAL_SEARCH_RATE_LIMIT_WINDOWS)[number];

/** Cuerpo del 429 (D1): ventana superada y segundos restantes, nunca el término. */
export const PortalSearchRateLimitedSchema = z
  .object({
    code: z.literal('PORTAL_SEARCH_RATE_LIMITED'),
    message: z.string().min(1).max(200),
    window: z.enum(PORTAL_SEARCH_RATE_LIMIT_WINDOWS),
    retryAfterSeconds: z.number().int().min(1).max(3600),
  })
  .strict();
export type PortalSearchRateLimited = z.infer<typeof PortalSearchRateLimitedSchema>;

/** Busca en profundidad las claves prohibidas por D6; devuelve las rutas encontradas. */
export function findPortalSearchForbiddenKeys(value: unknown, path = '$'): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((entry, index) =>
      findPortalSearchForbiddenKeys(entry, `${path}[${index}]`),
    );
  }
  if (value === null || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, entry]) => [
    ...((PORTAL_SEARCH_FORBIDDEN_KEYS as readonly string[]).includes(key)
      ? [`${path}.${key}`]
      : []),
    ...findPortalSearchForbiddenKeys(entry, `${path}.${key}`),
  ]);
}
