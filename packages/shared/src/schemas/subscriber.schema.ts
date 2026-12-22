// packages/shared/src/schemas/subscriber.schema.ts
import { z } from 'zod';
import { PersonType } from '../enums/person-type.enum';
import { CustomerSegment } from '../enums/customer-segment.enum';
import { DocumentType } from '../enums/document-type.enum';
import { SubscriberStatus } from '../enums/subscriber-status.enum';
import { VatTreatment } from '../enums/vat-treatment.enum';
import {
  RUT_RESPONSIBILITIES,
  RutResponsibility,
  VatResponsibility,
} from '../enums/vat-responsibility.enum';
import { isStratumRequired } from '../enums/taxation/stratum-requirement';
import { ConsentChannel } from '../enums/crm/consent-channel.enum';
import { dataPurposeSchema } from './privacy/authorizations';

const subscriberAuthorizationSchema = z
  .object({
    purpose: dataPurposeSchema,
    granted: z.boolean(),
    legalTextId: z.string().guid(),
  })
  .strict();

// Una autorización por finalidad.
const authorizationsSchema = z
  .array(subscriberAuthorizationSchema)
  .max(dataPurposeSchema.options.length)
  .optional();

export const rutResponsibilitiesSchema = z
  .array(z.enum(RUT_RESPONSIBILITIES))
  .max(RUT_RESPONSIBILITIES.length)
  .refine((responsibilities) => new Set(responsibilities).size === responsibilities.length, {
    message: 'No repitas responsabilidades del RUT',
  });

/**
 * Regla de ADR-100 D1: el RUT solo exige responsabilidades a personas jurídicas
 * o responsables de IVA; una lista vacía no se convierte automáticamente en R-99-PN.
 */
export function isRutResponsibilitiesRequired(input: {
  personType: PersonType;
  vatResponsibility: VatResponsibility | null | undefined;
}): boolean {
  return (
    input.personType === PersonType.JURIDICA ||
    input.vatResponsibility === VatResponsibility.RESPONSABLE
  );
}

function validateRequiredRutResponsibilities(
  subscriber: {
    personType: PersonType;
    vatResponsibility: VatResponsibility;
    rutResponsibilities?: readonly unknown[];
  },
  context: z.RefinementCtx,
): void {
  if (isRutResponsibilitiesRequired(subscriber) && !subscriber.rutResponsibilities?.length) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['rutResponsibilities'],
      message: 'Selecciona al menos una responsabilidad del RUT',
    });
  }
}

export const legalRepresentativeSchema = z
  .object({
    fullName: z.string().min(1).max(300),
    documentType: z.nativeEnum(DocumentType),
    documentNumber: z.string().min(3).max(50),
  })
  .strict();

export const nitVerificationDigitSchema = z
  .string()
  .regex(/^\d$/u, 'El dígito de verificación debe ser un número');

export const MAX_SUBSCRIBER_SEARCH_LENGTH = 500;

/**
 * C-API-1 v1.1 body contract for POST /crm/subscribers/search.
 * Personal identifiers and free-text search are accepted only in the JSON body,
 * never as query parameters. Free-text search cannot be combined with exact criteria.
 */
export const SearchSubscribersSchema = z
  .object({
    documentNumber: z.string().min(1).max(50).optional(),
    nit: z.string().min(1).max(20).optional(),
    email: z.string().min(1).email().max(500).optional(),
    phone: z.string().min(1).max(100).optional(),
    search: z.string().trim().min(1).max(MAX_SUBSCRIBER_SEARCH_LENGTH).optional(),
  })
  .strict()
  .superRefine((filters, context) => {
    const hasExactCriteria =
      filters.documentNumber !== undefined ||
      filters.nit !== undefined ||
      filters.email !== undefined ||
      filters.phone !== undefined;
    const hasFreeSearch = filters.search !== undefined;

    if (!hasExactCriteria && !hasFreeSearch) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Debe proporcionar al menos un criterio de búsqueda',
      });
    }
    if (hasExactCriteria && hasFreeSearch) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'La búsqueda libre no se combina con criterios exactos',
      });
    }
  });

export type SearchSubscribersInput = z.infer<typeof SearchSubscribersSchema>;

/** Servicio elegido por la regla determinista de la lista operativa. */
export const SubscriberPrimaryServiceSchema = z
  .object({
    contractId: z.string().guid(),
    planName: z.string().nullable(),
    status: z.enum(['ACTIVE', 'SUSPENDED', 'DRAFT']),
    city: z.string().nullable(),
    alias: z.string().nullable(),
  })
  .strict();

export type SubscriberPrimaryService = z.infer<typeof SubscriberPrimaryServiceSchema>;

/** Conteos globales que alimentan las colas operativas de suscriptores. */
export const SubscriberQueueCountsSchema = z
  .object({
    active: z.number().int().min(0),
    suspended: z.number().int().min(0),
    contactPending: z.number().int().min(0),
    fiscalIncomplete: z.number().int().min(0),
    withoutLiveServices: z.number().int().min(0),
    /** Prospectos con oportunidad en instalación o pendiente de activar; fuera del resto de conteos. */
    pendingActivation: z.number().int().min(0),
  })
  .strict();

export type SubscriberQueueCounts = z.infer<typeof SubscriberQueueCountsSchema>;

/** Filtros opcionales de la lista; se validan después de parsear los query params HTTP. */
export const SubscriberListFiltersSchema = z
  .object({
    contactPending: z.boolean().optional(),
    fiscalIncomplete: z.boolean().optional(),
    withoutLiveServices: z.boolean().optional(),
    /** Bandeja «Por activar»: reemplaza el alcance de la lista, no se suma a él. */
    pendingActivation: z.boolean().optional(),
    /** Etiqueta manual (ADR-110 D8): solo suscriptores que la tienen asignada. */
    tagId: z.string().guid().optional(),
  })
  .strict();

export type SubscriberListFilters = z.infer<typeof SubscriberListFiltersSchema>;

export const SUBSCRIBER_FISCAL_DATA_INCOMPLETE = 'SUBSCRIBER_FISCAL_DATA_INCOMPLETE' as const;
export const SUBSCRIBER_FISCAL_MISSING_FIELDS = [
  'VAT_RESPONSIBILITY',
  'RUT_RESPONSIBILITIES',
  'NIT_VERIFICATION_DIGIT',
  'LEGAL_REPRESENTATIVE',
] as const;
export type SubscriberFiscalMissingField = (typeof SUBSCRIBER_FISCAL_MISSING_FIELDS)[number];

export interface SubscriberFiscalCompleteness {
  complete: boolean;
  missing: SubscriberFiscalMissingField[];
}

/**
 * Proyección congelada del listado, compartida por API y portal. Los campos personales salen por
 * grupo según los permisos del lector (ADR-120 D4: claves `.list`), no por rol; los de un titular
 * con datos restringidos o anonimizado llegan en null.
 */
export interface SubscriberListItem {
  id: string;
  tenantId: string;
  partyId: string | null;
  userId: string | null;
  privacyRestricted: boolean;
  anonymizedAt: string | null;
  anonymizedRequestId: string | null;
  status: SubscriberStatus;
  personType: PersonType;
  customerSegment: CustomerSegment;
  stratum: number | null;
  vatTreatment: VatTreatment;
  /** @deprecated Se conserva nullable durante la expansión del contrato. */
  taxRegime: string | null;
  vatResponsibility: VatResponsibility | null;
  rutResponsibilities: RutResponsibility[];
  legalRepresentative: { partyId: string; displayName: string } | null;
  expedienteId: string | null;
  convertedAt: string | null;
  activatedAt: string | null;
  documentType: DocumentType | null;
  firstName: string | null;
  lastName: string | null;
  businessName: string | null;
  commercialName: string | null;
  createdAt: string;
  updatedAt: string;
  contactPending: boolean;
  /** true si existe al menos un contrato ACTIVE o SUSPENDED. */
  hasLiveContracts: boolean;
  primaryService: SubscriberPrimaryService | null;
  otherLiveServicesCount: number;
  /**
   * true si el suscriptor tiene un contrato sin firma (`DRAFT`) con servicio ya activado
   * (ADR-109 D3). Insignia «Pendiente de firma» en lista y ficha. Opcional: lo emiten la
   * lista, la búsqueda y el detalle; otras respuestas pueden omitirlo.
   */
  pendingSignature?: boolean;
  /**
   * Qué falta para activar al suscriptor. Solo lo emite la lista con `pendingActivation=true`
   * (bandeja «Por activar»); en una fila con datos restringidos se omite.
   */
  activationRequirements?: {
    fiscalMissing: SubscriberFiscalMissingField[];
    contactMissing: boolean;
  };
  /**
   * Etiquetas manuales vigentes (ADR-110 D8), ordenadas por nombre. Opcional: lo emiten
   * la lista, la búsqueda, el detalle y la ficha 360°; otras respuestas pueden omitirlo.
   */
  tags?: import('./subscriber-tag.schema').SubscriberTagChip[];
  privacyMarks?: import('./privacy/marks').PrivacyMark[];
  /**
   * Sin el permiso `crm.subscribers.document.read` llega enmascarado: solo los
   * últimos 4 caracteres visibles y el resto con «•» (todo «•» si tiene 4 o menos).
   */
  documentNumber?: string | null;
  /**
   * true cuando el lector no tiene `crm.subscribers.document.read` y `documentNumber`
   * viaja enmascarado (o ausente/null). La API lo emite siempre en lista, búsqueda,
   * detalle, ficha 360° y respuestas de escritura; es opcional solo en el tipo.
   */
  documentNumberRestricted?: boolean;
  nit?: string | null;
  nitVerificationDigit?: string | null;
  phone?: string | null;
  altContactPhone?: string | null;
  whatsapp?: string | null;
  email?: string | null;
  address?: string | null;
  neighborhood?: string | null;
  city?: string | null;
  department?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}

/**
 * Resultado de la búsqueda por identificador (`POST /crm/subscribers/search`, ADR-120 RF-ACC-33):
 * `data` con criterios exactos, o `identifierMatches` en la búsqueda libre con `lookup` y un
 * término con forma de identificador (SEC-01). Solo id y nombre visible, hasta 5. Un titular
 * bloqueado o anonimizado no aparece, como uno inexistente.
 */
export interface SubscriberLookupItem {
  id: string;
  displayName: string | null;
}

/**
 * Vocabulario único de identificadores de la búsqueda por identificador (ADR-120 SR-12): lo usan
 * la auditoría `SubscriberLookup` del CRM y la del portal (`identifierKinds`).
 */
export const SUBSCRIBER_LOOKUP_IDENTIFIER_KINDS = [
  'documentNumber',
  'nit',
  'email',
  'phone',
] as const;
export type SubscriberLookupIdentifierKind = (typeof SUBSCRIBER_LOOKUP_IDENTIFIER_KINDS)[number];

/**
 * Superficie que registra la auditoría `SubscriberLookup`. Las de migración revelan el suscriptor
 * candidato de un titular de UISP (ADR-120 ola 2, SR2-07).
 */
export type SubscriberLookupSurface =
  | 'crm.subscribers.search'
  | 'crm.subscribers.search.text'
  | 'crm.expedientes.search'
  | 'portal.search'
  | 'migration.pending-mappings'
  | 'migration.mappings';

/** Campos adicionales que el detalle del suscriptor expone para completar o activar. */
export interface SubscriberDetail extends SubscriberListItem {
  fiscalCompleteness: SubscriberFiscalCompleteness;
}

/**
 * Schema Zod para crear suscriptor — persona natural.
 * Campos obligatorios: documentType, documentNumber, firstName, lastName; stratum solo con uso residencial.
 */
export const naturalSubscriberSchema = z.object({
  personType: z.literal(PersonType.NATURAL),
  customerSegment: z.nativeEnum(CustomerSegment),
  documentType: z.nativeEnum(DocumentType),
  documentNumber: z
    .string()
    .min(3, 'El número de documento debe tener al menos 3 caracteres')
    .max(50),
  firstName: z.string().min(1, 'El nombre es requerido').max(300),
  lastName: z.string().min(1, 'El apellido es requerido').max(300),
  // Obligatorio solo con uso residencial (se exige en `CreateSubscriberSchema`); sin estrato = comercial.
  stratum: z
    .number()
    .int()
    .min(1, 'El estrato debe estar entre 1 y 6')
    .max(6, 'El estrato debe estar entre 1 y 6')
    .nullable()
    .optional(),
  birthDate: z.string().optional(),
  email: z
    .string()
    .min(1, 'El correo es requerido')
    .email('Ingresa un correo electrónico válido')
    .max(500)
    .optional(),
  phone: z.string().min(5, 'El teléfono debe tener al menos 5 caracteres').max(100).optional(),
  altContactName: z.string().max(160).optional(),
  altContactPhone: z.string().max(100).optional(),
  whatsapp: z.string().max(50).optional(),
  address: z.string().min(1, 'La dirección es requerida').max(500),
  neighborhood: z.string().max(100).optional(),
  city: z.string().max(50).optional(),
  department: z.string().max(50).optional(),
  postalCode: z.string().max(20).optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  coverageNodeId: z.string().guid().optional(),
  externalId: z.string().max(160).optional(),
  expedienteId: z.string().guid().optional(),
  manualOverrideReason: z.string().min(10).max(500).optional(),
  authorizations: authorizationsSchema,
  authorizationChannel: z.nativeEnum(ConsentChannel).optional(),
  vatResponsibility: z.nativeEnum(VatResponsibility),
  rutResponsibilities: rutResponsibilitiesSchema.default([]),
});

/**
 * Schema Zod para crear suscriptor — persona jurídica.
 * Campos obligatorios: nit, businessName.
 */
export const juridicaSubscriberSchema = z.object({
  personType: z.literal(PersonType.JURIDICA),
  customerSegment: z.nativeEnum(CustomerSegment),
  nit: z.string().min(5, 'El NIT debe tener al menos 5 caracteres').max(20),
  nitVerificationDigit: nitVerificationDigitSchema,
  businessName: z.string().min(1, 'La razón social es requerida').max(300),
  commercialName: z.string().max(300).optional(),
  legalRepresentative: legalRepresentativeSchema,
  email: z
    .string()
    .min(1, 'El correo es requerido')
    .email('Ingresa un correo electrónico válido')
    .max(500)
    .optional(),
  phone: z.string().min(5, 'El teléfono debe tener al menos 5 caracteres').max(100).optional(),
  altContactName: z.string().max(160).optional(),
  altContactPhone: z.string().max(100).optional(),
  whatsapp: z.string().max(50).optional(),
  address: z.string().min(1, 'La dirección es requerida').max(500),
  neighborhood: z.string().max(100).optional(),
  city: z.string().max(50).optional(),
  department: z.string().max(50).optional(),
  postalCode: z.string().max(20).optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  coverageNodeId: z.string().guid().optional(),
  externalId: z.string().max(160).optional(),
  expedienteId: z.string().guid().optional(),
  manualOverrideReason: z.string().min(10).max(500).optional(),
  authorizations: authorizationsSchema,
  authorizationChannel: z.nativeEnum(ConsentChannel).optional(),
  vatResponsibility: z.nativeEnum(VatResponsibility),
  rutResponsibilities: rutResponsibilitiesSchema.default([]),
});

/**
 * Schema Zod con unión discriminada por personType.
 * Valida campos obligatorios según tipo de persona.
 */
export const CreateSubscriberSchema = z
  .discriminatedUnion('personType', [naturalSubscriberSchema, juridicaSubscriberSchema])
  .superRefine((subscriber, context) => {
    validateRequiredRutResponsibilities(subscriber, context);
    if (
      subscriber.personType === PersonType.NATURAL &&
      subscriber.stratum == null &&
      isStratumRequired(subscriber.personType, subscriber.customerSegment)
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['stratum'],
        message: 'El estrato es requerido para persona natural residencial',
      });
    }
    if (!subscriber.email && !subscriber.phone) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Registra al menos un teléfono o un correo.',
      });
    }
    if (subscriber.authorizations?.length && !subscriber.authorizationChannel) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['authorizationChannel'],
        message: 'Debe indicar el medio por el que se obtuvo la autorización.',
      });
    }
  });

/**
 * Schema Zod para actualizar suscriptor — todos los campos opcionales.
 * Si se cambia personType o stratum, se recalcula vatTreatment automáticamente.
 */
export const UpdateSubscriberSchema = z.object({
  personType: z.nativeEnum(PersonType).optional(),
  customerSegment: z.nativeEnum(CustomerSegment).optional(),
  documentType: z.nativeEnum(DocumentType).optional(),
  documentNumber: z.string().min(3).max(50).optional(),
  firstName: z.string().min(1).max(300).optional(),
  lastName: z.string().min(1).max(300).optional(),
  stratum: z.number().int().min(1).max(6).nullable().optional(),
  birthDate: z.string().optional(),
  nit: z.string().min(5).max(20).optional(),
  nitVerificationDigit: nitVerificationDigitSchema.optional(),
  businessName: z.string().min(1).max(300).optional(),
  commercialName: z.string().max(300).optional(),
  legalRepresentative: legalRepresentativeSchema.optional(),
  email: z.string().email().max(500).optional(),
  phone: z.string().min(5).max(100).optional(),
  altContactName: z.string().max(160).optional(),
  altContactPhone: z.string().max(100).optional(),
  whatsapp: z.string().max(50).optional(),
  address: z.string().min(1).max(500).optional(),
  neighborhood: z.string().max(100).optional(),
  city: z.string().max(50).optional(),
  department: z.string().max(50).optional(),
  postalCode: z.string().max(20).optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  coverageNodeId: z.string().guid().optional(),
  externalId: z.string().max(160).optional(),
  expedienteId: z.string().guid().nullable().optional(),
  manualOverrideReason: z.string().min(10).max(500).nullable().optional(),
  vatResponsibility: z.nativeEnum(VatResponsibility).optional(),
  rutResponsibilities: rutResponsibilitiesSchema.optional(),
});

/**
 * Schema Zod para transición de estado del suscriptor.
 * reason es obligatorio para SUSPENDED y CANCELLED (validación en UI).
 */
export const SUBSCRIBER_CANCELLATION_REASON_CODES = [
  'SOLICITUD_TITULAR',
  'MORA_PROLONGADA',
  'TRASLADO_SIN_COBERTURA',
  'USO_INDEBIDO',
  'DUPLICADO',
] as const;

export const SubscriberCancellationCommandSchema = z
  .object({
    targetStatus: z.literal(SubscriberStatus.CANCELLED),
    reasonCode: z.enum(SUBSCRIBER_CANCELLATION_REASON_CODES),
    note: z.string().max(500).optional(),
  })
  .strict();

export const TransitionSubscriberStatusSchema = z.discriminatedUnion('targetStatus', [
  SubscriberCancellationCommandSchema,
  z
    .object({
      targetStatus: z.enum([
        SubscriberStatus.LEAD,
        SubscriberStatus.PROSPECT,
        SubscriberStatus.ACTIVE,
        SubscriberStatus.SUSPENDED,
      ]),
      reason: z.string().max(255).optional(),
    })
    .strict(),
]);

// ── Tipos inferidos ──

export type NaturalSubscriberPayload = z.infer<typeof naturalSubscriberSchema>;
export type JuridicaSubscriberPayload = z.infer<typeof juridicaSubscriberSchema>;
export type CreateSubscriberPayload = z.infer<typeof CreateSubscriberSchema>;
export type UpdateSubscriberPayload = z.infer<typeof UpdateSubscriberSchema>;
export type TransitionStatusPayload = z.infer<typeof TransitionSubscriberStatusSchema>;
export type SubscriberCancellationCommand = z.infer<typeof SubscriberCancellationCommandSchema>;
