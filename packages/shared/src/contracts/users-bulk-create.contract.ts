import { z } from 'zod';
import { UserRole } from '../enums/user-role.enum';

/**
 * Contratos tipados del flujo async `POST /users/bulk` (MOD04 Ola C / D-3=A).
 *
 * UX de referencia: `docs/specs/UX-MOD04-BULKCREATE-ASYNC-OLA-C-v1.0.md`.
 * El worker recibe tenant explícito: AsyncLocalStorage no propaga a BullMQ.
 * Lo que viaja en la cola es `SignedUsersBulkCreateJob` (payload firmado con HMAC, ADR-120 SEC-1);
 * `UsersBulkCreateJobPayload` es su contenido tras verificar la firma.
 */

export type UsersBulkJobStatus = 'queued' | 'active' | 'completed' | 'failed' | 'unknown';

/** Ítem de entrada (sin contraseña). */
export interface UsersBulkCreateJobUserItem {
  email: string;
  role: UserRole;
  firstName?: string;
  lastName?: string;
  phone?: string;
  jobTitle?: string;
  documentType?: string;
  documentNumber?: string;
  isOperationalResource?: boolean;
  /** Estado inicial (spec 2026-11-28 §2.2). Ausente = PENDING_VERIFICATION. */
  status?: 'PENDING_VERIFICATION' | 'INACTIVE';
  /** Roles de empresa ya resueltos a id (spec 2026-11-28 §2.3). */
  accessProfileIds?: string[];
}

/**
 * Payload del job. Sin secretos: las contraseñas temporales se generan en el
 * worker y viajan solo al almacén one-time de resultado.
 */
export interface UsersBulkCreateJobPayload {
  tenantId: string;
  schemaName: string;
  tenantSlug: string;
  actorUserId: string;
  /**
   * Tipo del token de quien encoló (RF-ACC-25, SR-4). Al procesar, un actor del tenant se vuelve
   * a comprobar en la base; ausente (job anterior a ADR-120) se trata como actor del tenant.
   */
  actorType?: 'tenant' | 'platform';
  ipAddress: string;
  idempotencyKey: string;
  users: UsersBulkCreateJobUserItem[];
}

/**
 * Esquema del payload que lee el procesador de la cola: el job llega de Redis y se valida en
 * tiempo de ejecución, nunca con un cast (ADR-120 SEC-1). Sin `actorType` (job anterior a
 * ADR-120) el actor se trata como del tenant.
 */
export const UsersBulkCreateJobUserItemSchema = z
  .object({
    email: z.string().min(1).max(255),
    role: z.nativeEnum(UserRole),
    firstName: z.string().exactOptional(),
    lastName: z.string().exactOptional(),
    phone: z.string().exactOptional(),
    jobTitle: z.string().exactOptional(),
    documentType: z.string().exactOptional(),
    documentNumber: z.string().exactOptional(),
    isOperationalResource: z.boolean().exactOptional(),
    status: z.enum(['PENDING_VERIFICATION', 'INACTIVE']).exactOptional(),
    accessProfileIds: z.array(z.guid()).exactOptional(),
  })
  .strict();

export const UsersBulkCreateJobPayloadSchema = z
  .object({
    tenantId: z.guid(),
    schemaName: z.string().min(1),
    tenantSlug: z.string().min(1),
    actorUserId: z.guid(),
    actorType: z.enum(['tenant', 'platform']).exactOptional(),
    ipAddress: z.string(),
    idempotencyKey: z.string().min(1).max(128),
    users: z.array(UsersBulkCreateJobUserItemSchema),
  })
  .strict() satisfies z.ZodType<UsersBulkCreateJobPayload>;

/** Etiqueta de dominio de la firma: la firma de otra cola con la misma clave no sirve aquí. */
export const USERS_BULK_CREATE_SIGNATURE_DOMAIN = 'iwana:users-bulk-create:v1' as const;

/** Antigüedad máxima de un job firmado: lo que se conserva su resultado. */
export const USERS_BULK_CREATE_SIGNATURE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** Tolerancia ante el desfase de reloj entre el productor y el consumidor. */
export const USERS_BULK_CREATE_SIGNATURE_CLOCK_SKEW_MS = 5 * 60 * 1000;

/**
 * Lo que viaja en la cola (ADR-120 SEC-1, SR7-09): el payload completo, la fecha de emisión y el
 * HMAC-SHA256 en hex sobre su JSON canónico con la etiqueta de dominio. El consumidor verifica
 * la firma antes de validar con Zod.
 */
export interface SignedUsersBulkCreateJob {
  payload: UsersBulkCreateJobPayload;
  issuedAt: string;
  signature: string;
}

/**
 * Respuesta al aceptar (o reconocer) un lote.
 *
 * `failed` es un estado real y alcanzable: un reenvío con la misma
 * Idempotency-Key sobre un job que agotó sus reintentos devuelve el desenlace
 * de aquella petición, que fue un fallo. El contrato debe poder expresarlo para
 * que esta ruta y `GET /users/bulk/jobs/:jobId` no se contradigan (Ola F, D-3).
 */
export interface UsersBulkCreateAcceptedResponse {
  jobId: string;
  status: Extract<UsersBulkJobStatus, 'queued' | 'active' | 'completed' | 'failed'>;
}

export interface UsersBulkCreateSucceededItem {
  email: string;
  firstName: string | null;
  lastName: string | null;
  role: UserRole;
  /** Estado con que nació la cuenta. */
  status: 'PENDING_VERIFICATION' | 'INACTIVE';
  /** Aviso sin PII cuando la cuenta se creó pero no se pudieron asignar sus roles de empresa. */
  warning?: string;
  /**
   * Solo en la respuesta one-time de claim; nunca en GET status. Ausente en las filas
   * creadas inactivas (spec 2026-11-28 §2.6).
   */
  temporaryPassword?: string;
  createdAt: string;
}

export interface UsersBulkCreateFailedItem {
  rowIndex: number;
  email: string;
  reason: string;
  /** Código de negocio del rechazo, si lo hay (p. ej. `USER_ROLE_ADMIN_WRITE_FORBIDDEN`). */
  code?: string;
}

export interface UsersBulkCreateResultSummary {
  total: number;
  succeeded: number;
  failed: number;
}

export interface UsersBulkJobStatusResponse {
  jobId: string;
  status: UsersBulkJobStatus;
  summary: UsersBulkCreateResultSummary | null;
  failed: UsersBulkCreateFailedItem[];
  /** true si el resultado con secretos ya fue reclamado. */
  credentialsClaimed: boolean;
  errorMessage?: string;
}

/**
 * Respuesta one-time al reclamar credenciales.
 * Tras el claim, `temporaryPassword` no vuelve a estar disponible.
 */
export interface UsersBulkJobResultResponse {
  jobId: string;
  status: Extract<UsersBulkJobStatus, 'completed'>;
  summary: UsersBulkCreateResultSummary;
  succeeded: UsersBulkCreateSucceededItem[];
  failed: UsersBulkCreateFailedItem[];
  credentialsClaimed: true;
}
