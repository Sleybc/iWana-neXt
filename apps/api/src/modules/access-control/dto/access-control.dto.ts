import { ApiProperty, ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { z } from 'zod';
import {
  ACCESS_PROFILE_PURPOSE_MAX_LENGTH,
  ACCESS_PROFILE_PURPOSE_MIN_LENGTH,
  AccessPermissionAvailability,
  AccessPermissionKey,
  UserRole,
} from '@iwana/shared';

/** Sin repetidos, una lista no puede tener más claves que el catálogo. */
const MAX_PERMISSION_KEYS = Object.values(AccessPermissionKey).length;

function hasDuplicates<T>(values: T[]): boolean {
  return new Set(values).size !== values.length;
}

/**
 * Modelo OpenAPI del cuerpo de `POST /access-control/profiles`. La validación es
 * `createAccessProfileRequestSchema` de `@iwana/shared` (contrato v1.0 de ADR-120).
 */
export class CreateAccessProfileDto {
  @ApiProperty({ example: 'Operación NOC lectura', maxLength: 120 })
  name: string;

  @ApiPropertyOptional({ nullable: true, maxLength: 1000 })
  description?: string | null;

  @ApiPropertyOptional({
    enum: UserRole,
    nullable: true,
    description: 'Categoría informativa: no limita a quién se asigna el rol de empresa.',
  })
  baseRoleConstraint?: UserRole | null;

  @ApiPropertyOptional({
    nullable: true,
    minLength: ACCESS_PROFILE_PURPOSE_MIN_LENGTH,
    maxLength: ACCESS_PROFILE_PURPOSE_MAX_LENGTH,
    description:
      'Finalidad del rol de empresa. Obligatoria si incluye un permiso con datos personales.',
  })
  purpose?: string | null;

  @ApiPropertyOptional({ nullable: true, format: 'uuid' })
  scopeSiteId?: string | null;

  @ApiPropertyOptional({
    enum: AccessPermissionKey,
    isArray: true,
    maxItems: MAX_PERMISSION_KEYS,
    description: 'Sin repetidos. Las claves ADMIN_ONLY se rechazan.',
  })
  permissionKeys?: AccessPermissionKey[];
}

/** `expected` de la edición de un perfil (solo OpenAPI). */
export class AccessProfileExpectedDto {
  @ApiPropertyOptional({ type: String, nullable: true })
  name?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  description?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  baseRoleConstraint?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  purpose?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  scopeSiteId?: string | null;

  @ApiPropertyOptional({ type: Boolean })
  isActive?: boolean;
}

/** Modelo OpenAPI de `PATCH /access-control/profiles/:id` (`updateAccessProfileRequestSchema`). */
export class UpdateAccessProfileDto extends PartialType(
  OmitType(CreateAccessProfileDto, ['permissionKeys'] as const),
) {
  @ApiPropertyOptional({ default: true })
  isActive?: boolean;

  @ApiPropertyOptional({
    type: () => AccessProfileExpectedDto,
    description:
      'Lo cargado, con una clave por cada campo enviado; `null` si estaba vacío (edición simultánea).',
  })
  expected?: AccessProfileExpectedDto;
}

/** Entrada del catálogo en `GET /access-control/permissions` (`accessPermissionCatalogEntrySchema`). */
export class AccessPermissionCatalogEntryResponseDto {
  @ApiProperty({ enum: AccessPermissionKey })
  permissionKey: AccessPermissionKey;

  @ApiProperty()
  moduleKey: string;

  @ApiProperty()
  action: string;

  @ApiProperty()
  description: string;

  @ApiProperty()
  catalogVersion: string;

  @ApiProperty({
    enum: AccessPermissionAvailability,
    description:
      'ASSIGNABLE: se asigna a roles de empresa. RESERVED: fase futura. ADMIN_ONLY: gobierno del acceso; solo lo da el acceso completo de ADMIN y nunca un rol de empresa.',
  })
  availability: AccessPermissionAvailability;

  @ApiProperty({ description: 'El permiso expone o escribe datos personales (RF-ACC-29).' })
  personalData: boolean;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Finalidad de producto; presente si personalData.',
  })
  purpose: string | null;

  @ApiProperty()
  isActive: boolean;
}

/** Cuerpo de `data` en `GET /access-control/permissions`. */
export class AccessPermissionsCatalogResponseDto {
  @ApiProperty()
  version: string;

  @ApiProperty({ type: AccessPermissionCatalogEntryResponseDto, isArray: true })
  permissions: AccessPermissionCatalogEntryResponseDto[];

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'array', items: { type: 'string' } },
    description: 'Fuente de las plantillas por categoría; ya no restringe la asignación.',
  })
  compatibilityMatrix: Record<string, AccessPermissionKey[]>;
}

/**
 * Modelo OpenAPI del rol de empresa en las respuestas (`accessProfileViewSchema`, contrato v1.1).
 * `standardTemplateRole` es de solo lectura: el alta y la edición lo rechazan.
 */
export class AccessProfileResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ nullable: true, type: String })
  description: string | null;

  @ApiProperty({ enum: UserRole, nullable: true })
  baseRoleConstraint: UserRole | null;

  @ApiProperty({ nullable: true, type: String })
  purpose: string | null;

  @ApiProperty({
    enum: UserRole,
    nullable: true,
    readOnly: true,
    description:
      'Categoría cuya plantilla «Acceso estándar» es este perfil; null si no es plantilla estándar.',
  })
  standardTemplateRole: UserRole | null;

  @ApiProperty({ nullable: true, format: 'uuid', type: String })
  scopeSiteId: string | null;

  @ApiProperty()
  isSystem: boolean;

  @ApiProperty()
  isActive: boolean;

  @ApiProperty({ enum: AccessPermissionKey, isArray: true })
  permissions: AccessPermissionKey[];

  @ApiProperty({ format: 'date-time' })
  createdAt: string;

  @ApiProperty({ format: 'date-time' })
  updatedAt: string;
}

export const replaceProfilePermissionsSchema = z
  .object({
    permissionKeys: z.array(z.nativeEnum(AccessPermissionKey)).max(MAX_PERMISSION_KEYS),
    // Claves cargadas (edición simultánea). Texto libre: puede traer claves ya retiradas.
    expectedPermissionKeys: z.array(z.string().max(160)).max(1000),
  })
  .superRefine((value, ctx) => {
    if (hasDuplicates(value.permissionKeys)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['permissionKeys'],
        message: 'No se permiten permisos duplicados en el perfil.',
      });
    }
  });

export const replaceUserProfilesSchema = z
  .object({
    profileIds: z.array(z.string().guid()).max(64),
  })
  .superRefine((value, ctx) => {
    if (hasDuplicates(value.profileIds)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['profileIds'],
        message: 'No se permiten perfiles duplicados para el mismo usuario.',
      });
    }
  });

export type ReplaceProfilePermissionsDto = z.infer<typeof replaceProfilePermissionsSchema>;
export type ReplaceUserProfilesDto = z.infer<typeof replaceUserProfilesSchema>;
