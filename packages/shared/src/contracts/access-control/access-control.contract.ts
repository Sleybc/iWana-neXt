import { z } from 'zod';
import { bogotaCivilDate } from '../../calendar/civil-date';
import { isTenantAssignableRole } from '../../constants/platform-roles';
import { AccessPermissionAvailability } from '../../enums/access-control/access-permission-availability.enum';
import { AccessPermissionKey } from '../../enums/access-control/access-permission-key.enum';
import { UserRole } from '../../enums/user-role.enum';
import { ACCESS_PROFILE_SECTION_FIELDS } from '../configuration/section-changed.contract';

/**
 * Contrato congelado v1.1 del permiso como única autoridad de acceso en el tenant (ADR-120,
 * PRD-MOD00 §4.3.5, PROMPT-MOD00-PERMISO-UNICO-OLA0 «Contrato congelado»). Lo usan el API
 * (validación de roles de empresa y cálculo de permisos) y el portal. Un cambio sube la versión
 * y pasa por AI-EM-ARCH.
 *
 * v1.1 (aditiva, aprobada por AI-EM-ARCH): la vista del rol de empresa expone
 * `standardTemplateRole`, de solo lectura, para que el portal marque la plantilla estándar.
 *
 * v1.2 (ADR-120 ola 2, D-3 y SR2-08 del encargo aprobado por AI-EM-ARCH): `migration.import.manage`
 * sale de `ADMIN_ONLY`; entran `migration.users.import.manage` y `migration.uisp_connection.manage`.
 * La importación de clientes pasa a `migration.clients.import.manage`, asignable.
 *
 * v1.3 (ADR-120 ola 7, D-5 y claves congeladas v1.0 del encargo, aprobadas por AI-EM-ARCH): entra
 * `tenant.settings.manage` en `ADMIN_ONLY` (`features.mfa_required_all` exige MFA a toda la empresa).
 *
 * v1.4 (deuda ADR-120 D7, B-13/F-22, decisión del usuario): aditiva. `COMPANY_WIDE_ONLY_PERMISSION_KEYS`
 * (`wfm.dispatch.read` y `wfm.dispatch.manage`) solo se conceden a un rol de empresa sin sede, y el
 * código `ACCESS_PERMISSION_COMPANY_WIDE_ONLY` rechaza con 400 el intento contrario.
 *
 * v1.5 (MOD12, aprobada por AI-EM-ARCH): aditiva. El tope de permisos por rol sale del catálogo
 * `AccessPermissionKey` y deja de ser fijo (128).
 *
 * v1.6 (aprobada por AI-EM-ARCH): la edición de un perfil exige `expected` (edición simultánea, spec
 * 2026-12-26 §15) y deja de aceptar `permissionKeys`, que se ignoraba.
 */
export const ACCESS_CONTROL_CONTRACT_VERSION = '1.6' as const;

/** Claves de gobierno: solo las da el acceso completo de ADMIN, nunca un rol de empresa (RF-ACC-24). */
export const ADMIN_ONLY_PERMISSION_KEYS = [
  AccessPermissionKey.ACCESS_PROFILES_MANAGE,
  AccessPermissionKey.ACCESS_ASSIGNMENTS_MANAGE,
  AccessPermissionKey.USERS_MANAGE,
  AccessPermissionKey.MIGRATION_USERS_IMPORT_MANAGE,
  AccessPermissionKey.MIGRATION_UISP_CONNECTION_MANAGE,
  AccessPermissionKey.ORGANIZATION_ASSIGNMENTS_MANAGE,
  AccessPermissionKey.TENANT_SETTINGS_MANAGE,
] as const satisfies readonly AccessPermissionKey[];

const ADMIN_ONLY_PERMISSION_KEY_SET: ReadonlySet<string> = new Set(ADMIN_ONLY_PERMISSION_KEYS);

export function isAdminOnlyPermissionKey(permissionKey: string): boolean {
  return ADMIN_ONLY_PERMISSION_KEY_SET.has(permissionKey);
}

/**
 * Claves que solo se conceden a nivel de empresa: la agenda de todo el personal no se parte por sede
 * (B-13/F-22). Un rol con `scopeSiteId` no puede incluirlas; el portal las oculta en el editor de
 * ese rol.
 */
export const COMPANY_WIDE_ONLY_PERMISSION_KEYS = [
  AccessPermissionKey.WFM_DISPATCH_READ,
  AccessPermissionKey.WFM_DISPATCH_MANAGE,
] as const satisfies readonly AccessPermissionKey[];

const COMPANY_WIDE_ONLY_PERMISSION_KEY_SET: ReadonlySet<string> = new Set(
  COMPANY_WIDE_ONLY_PERMISSION_KEYS,
);

export function isCompanyWideOnlyPermissionKey(permissionKey: string): boolean {
  return COMPANY_WIDE_ONLY_PERMISSION_KEY_SET.has(permissionKey);
}

/** Categorías externas: no reciben roles de empresa (RF-ACC-22). */
export const EXTERNAL_USER_ROLES = [
  UserRole.SUBSCRIBER,
  UserRole.PARTNER,
  UserRole.INVESTOR,
] as const satisfies readonly UserRole[];

const EXTERNAL_USER_ROLE_SET: ReadonlySet<string> = new Set(EXTERNAL_USER_ROLES);

/** Usuario interno del tenant: categoría de tenant que no es externa. Un rol de plataforma no lo es. */
export function isInternalUserRole(role: string): boolean {
  return isTenantAssignableRole(role) && !EXTERNAL_USER_ROLE_SET.has(role);
}

export const ACCESS_CONTROL_ERROR_CODES = {
  /** Una clave `ADMIN_ONLY` en un rol de empresa. */
  PERMISSION_ADMIN_ONLY: 'ACCESS_PERMISSION_ADMIN_ONLY',
  /** Una clave de `COMPANY_WIDE_ONLY_PERMISSION_KEYS` en un rol con alcance de sede. */
  PERMISSION_COMPANY_WIDE_ONLY: 'ACCESS_PERMISSION_COMPANY_WIDE_ONLY',
  /** Rol de empresa con una clave de dato personal y sin finalidad. */
  PROFILE_PURPOSE_REQUIRED: 'ACCESS_PROFILE_PURPOSE_REQUIRED',
  /** Escritura de la categoría ADMIN por quien no puede hacerla (RF-ACC-25). */
  USER_ROLE_ADMIN_WRITE_FORBIDDEN: 'USER_ROLE_ADMIN_WRITE_FORBIDDEN',
  /** `PATCH /users/:id/profile` con un campo de gobierno, aunque sea `null` (D-2, SR7-02). */
  USER_GOVERNANCE_FIELD_FORBIDDEN: 'USER_GOVERNANCE_FIELD_FORBIDDEN',
} as const;

export type AccessControlErrorCode =
  (typeof ACCESS_CONTROL_ERROR_CODES)[keyof typeof ACCESS_CONTROL_ERROR_CODES];

export const ACCESS_PROFILE_PURPOSE_MIN_LENGTH = 20;
export const ACCESS_PROFILE_PURPOSE_MAX_LENGTH = 500;

export const accessPermissionAvailabilitySchema = z.nativeEnum(AccessPermissionAvailability);

/** Entrada del catálogo de permisos tal como la expone `GET /access-control/permissions`. */
export const accessPermissionCatalogEntrySchema = z.object({
  permissionKey: z.nativeEnum(AccessPermissionKey),
  moduleKey: z.string(),
  action: z.string(),
  description: z.string(),
  catalogVersion: z.string(),
  availability: accessPermissionAvailabilitySchema,
  /** El permiso expone o escribe datos personales (RF-ACC-29). */
  personalData: z.boolean(),
  /** Finalidad de producto; presente cuando `personalData` es verdadero. */
  purpose: z.string().nullable(),
});

export type AccessPermissionCatalogEntry = z.infer<typeof accessPermissionCatalogEntrySchema>;

/** Finalidad escrita por el administrador para un rol de empresa (RF-ACC-29). */
export const accessProfilePurposeSchema = z
  .string()
  .trim()
  .min(
    ACCESS_PROFILE_PURPOSE_MIN_LENGTH,
    `La finalidad debe tener al menos ${ACCESS_PROFILE_PURPOSE_MIN_LENGTH} caracteres.`,
  )
  .max(
    ACCESS_PROFILE_PURPOSE_MAX_LENGTH,
    `La finalidad no puede superar ${ACCESS_PROFILE_PURPOSE_MAX_LENGTH} caracteres.`,
  );

const permissionKeysSchema = z
  .array(z.nativeEnum(AccessPermissionKey))
  // Sin repetidos, una lista no puede tener más claves que el catálogo.
  .max(Object.values(AccessPermissionKey).length)
  .refine((keys) => new Set(keys).size === keys.length, {
    message: 'No se permiten permisos duplicados en el perfil.',
  });

const accessProfileFieldsSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000).nullable().optional(),
  /** Categoría informativa: no restringe a quién se asigna (RF-ACC-22). */
  baseRoleConstraint: z.nativeEnum(UserRole).nullable().optional(),
  scopeSiteId: z.guid().nullable().optional(),
  permissionKeys: permissionKeysSchema.optional(),
  purpose: accessProfilePurposeSchema.nullable().optional(),
});

/** Cuerpo de `POST /access-control/profiles`. */
export const createAccessProfileRequestSchema = accessProfileFieldsSchema.strict();

const loadedTextSchema = z.string().max(2000).nullable().optional();

/**
 * Lo cargado se compara, no se guarda: sin las reglas de cada campo, para que un valor antiguo que
 * hoy no las cumpla no bloquee la edición.
 */
const accessProfileExpectedSchema = z
  .object({
    name: loadedTextSchema,
    description: loadedTextSchema,
    baseRoleConstraint: loadedTextSchema,
    purpose: loadedTextSchema,
    scopeSiteId: loadedTextSchema,
    isActive: z.boolean().optional(),
  })
  .strict();

/**
 * Cuerpo de `PATCH /access-control/profiles/:id`. Exige al menos un campo editable, y la ruta una
 * clave en `expected` por cada campo enviado (edición simultánea, spec 2026-12-26 §15). Los permisos
 * se cambian con `PUT /access-control/profiles/:id/permissions`.
 */
export const updateAccessProfileRequestSchema = accessProfileFieldsSchema
  .omit({ permissionKeys: true })
  .partial()
  .extend({ isActive: z.boolean().optional(), expected: accessProfileExpectedSchema.optional() })
  .strict()
  .refine((body) => ACCESS_PROFILE_SECTION_FIELDS.some((field) => body[field] !== undefined), {
    message: 'Envía al menos un campo del perfil.',
  });

/**
 * Rol de empresa tal como lo devuelven `GET /access-control/profiles`, la creación, la edición y
 * el reemplazo de permisos.
 */
export const accessProfileViewSchema = z.object({
  id: z.guid(),
  name: z.string(),
  description: z.string().nullable(),
  baseRoleConstraint: z.nativeEnum(UserRole).nullable(),
  purpose: z.string().nullable(),
  /** Solo lectura (v1.1): categoría cuya plantilla estándar es este perfil; `null` si no lo es. */
  standardTemplateRole: z.nativeEnum(UserRole).nullable(),
  scopeSiteId: z.guid().nullable(),
  isSystem: z.boolean(),
  isActive: z.boolean(),
  permissions: z.array(z.nativeEnum(AccessPermissionKey)),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type AccessProfileViewContract = z.infer<typeof accessProfileViewSchema>;

export type CreateAccessProfileRequest = z.infer<typeof createAccessProfileRequestSchema>;
export type UpdateAccessProfileRequest = z.infer<typeof updateAccessProfileRequestSchema>;

/**
 * ¿El rol de empresa exige finalidad? Sí, si contiene una clave que el catálogo marca con dato
 * personal. El catálogo llega del API (`personalData` de cada entrada).
 */
export function accessProfileRequiresPurpose(
  permissionKeys: readonly string[],
  catalog: ReadonlyArray<Pick<AccessPermissionCatalogEntry, 'permissionKey' | 'personalData'>>,
): boolean {
  const personalDataKeys = new Set(
    catalog.filter((entry) => entry.personalData).map((entry) => entry.permissionKey),
  );
  return permissionKeys.some((key) => personalDataKeys.has(key as AccessPermissionKey));
}

/** Fecha civil `YYYY-MM-DD` o fecha; las columnas `date` llegan como texto (o como medianoche UTC). */
type CivilDate = string | Date;

export interface AccessProfileEffectivenessInput {
  profile: { isActive: boolean; deletedAt?: CivilDate | null };
  user: { role: string };
  /** Asignación del perfil al usuario; sin ella se evalúa una asignación hipotética (vista previa). */
  assignment?: { isActive: boolean; validFrom: CivilDate; validTo: CivilDate | null } | null;
  /** Fecha civil de evaluación de la vigencia; por omisión, hoy en America/Bogota (B8-4). */
  asOf?: CivilDate;
}

const toCivilDate = (value: CivilDate): string =>
  value instanceof Date ? value.toISOString().slice(0, 10) : value.slice(0, 10);

/**
 * Predicado único (RF-ACC-23): un rol de empresa cuenta para un usuario si el perfil y la
 * asignación están activos y vigentes y el usuario es interno. La categoría del perfil
 * (`baseRoleConstraint`) no interviene.
 */
export function isAccessProfileEffectiveForUser({
  profile,
  user,
  assignment,
  asOf = bogotaCivilDate(),
}: AccessProfileEffectivenessInput): boolean {
  if (!profile.isActive || profile.deletedAt || !isInternalUserRole(user.role)) return false;
  if (!assignment) return true;
  if (!assignment.isActive) return false;
  // Un instante se lleva a la fecha civil de Bogotá; una fecha civil ya viene resuelta.
  const day = asOf instanceof Date ? bogotaCivilDate(asOf) : asOf.slice(0, 10);
  return (
    toCivilDate(assignment.validFrom) <= day &&
    (assignment.validTo === null || toCivilDate(assignment.validTo) >= day)
  );
}
