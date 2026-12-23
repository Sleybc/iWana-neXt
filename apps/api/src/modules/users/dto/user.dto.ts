import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import {
  ApiProperty,
  ApiPropertyOptional,
  ApiSchema,
  IntersectionType,
  OmitType,
  PartialType,
  PickType,
} from '@nestjs/swagger';
import {
  COMPANY_CONTACT_SYNC_RESULTS,
  type CompanyContactSyncResult,
  DocumentType,
  TENANT_ASSIGNABLE_ROLES,
  UserRole,
  UserStatus,
} from '@iwana/shared';
import { ListMetaDto } from '../../../common/pagination';
import {
  USER_FIELD_MAX,
  USER_PASSWORD_MIN,
  USER_PHONE_E164_PATTERN,
} from './user-field-constraints';
import {
  PASSWORD_COMPLEXITY_MESSAGE,
  PASSWORD_DIGIT_PATTERN,
  PASSWORD_LOWERCASE_PATTERN,
  PASSWORD_SPECIAL_PATTERN,
  PASSWORD_UPPERCASE_PATTERN,
} from '../../../common/password-policy';

/**
 * DTO para crear un usuario dentro del tenant.
 *
 * Si se omite `password`, se genera una temporal y se activa `passwordResetRequired`.
 * La operacion requiere `Idempotency-Key` en el header para prevenir duplicados.
 *
 * HLD-MOD01-ARQUITECTURA-v1.0 Seccion 4 (POST /api/v1/users)
 *
 * Contrato canónico de perfil: UpdateUserDto / UpdateProfileDto se derivan con
 * PickType / PartialType / IntersectionType (H-10).
 */
export class CreateUserDto {
  @ApiProperty({ example: 'usuario@ejemplo.com', description: 'Email del usuario' })
  @IsEmail()
  @MaxLength(USER_FIELD_MAX.email)
  email: string;

  /**
   * Rol del usuario dentro del tenant.
   *
   * Los roles de plataforma (SYSTEM_ADMIN, IWANA_SUPPORT) no son asignables
   * desde aqui: siguen siendo miembros de `UserRole` por compatibilidad, pero
   * `TENANT_ASSIGNABLE_ROLES` es la frontera efectiva (H-01).
   */
  @ApiProperty({ enum: TENANT_ASSIGNABLE_ROLES, description: 'Rol del usuario en el tenant' })
  @IsIn(TENANT_ASSIGNABLE_ROLES, {
    message: 'El rol indicado no puede asignarse a un usuario de la empresa.',
  })
  role: UserRole;

  @ApiPropertyOptional({
    description: 'Contrasena inicial (min 10 chars). Si se omite, se genera una temporal.',
    minLength: USER_PASSWORD_MIN,
  })
  @IsOptional()
  @IsString()
  @MinLength(USER_PASSWORD_MIN)
  @MaxLength(USER_FIELD_MAX.password)
  @Matches(PASSWORD_UPPERCASE_PATTERN, { message: PASSWORD_COMPLEXITY_MESSAGE })
  @Matches(PASSWORD_LOWERCASE_PATTERN, { message: PASSWORD_COMPLEXITY_MESSAGE })
  @Matches(PASSWORD_DIGIT_PATTERN, { message: PASSWORD_COMPLEXITY_MESSAGE })
  @Matches(PASSWORD_SPECIAL_PATTERN, { message: PASSWORD_COMPLEXITY_MESSAGE })
  password?: string;

  // ── Perfil personal (todos opcionales) ──────────────────────────────────────

  /** Nombres del usuario en texto plano */
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(USER_FIELD_MAX.firstName)
  firstName?: string;

  /** Apellidos del usuario en texto plano */
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(USER_FIELD_MAX.lastName)
  lastName?: string;

  /** Teléfono en formato E.164 (ej: "+573001234567") */
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(USER_FIELD_MAX.phone)
  @Matches(USER_PHONE_E164_PATTERN, {
    message: 'phone debe estar en formato E.164 (ej: +573001234567).',
  })
  phone?: string;

  /** Cargo o posición en la empresa */
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(USER_FIELD_MAX.jobTitle)
  jobTitle?: string;

  /** Tipo de documento de identidad colombiano */
  @ApiPropertyOptional({ enum: DocumentType })
  @IsOptional()
  @IsEnum(DocumentType)
  documentType?: DocumentType;

  /**
   * Número de documento de identidad en texto plano.
   * PII sensible — Ley 1581 habeas data.
   */
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(USER_FIELD_MAX.documentNumber)
  documentNumber?: string;

  /** URL de imagen de perfil */
  @ApiPropertyOptional()
  @IsOptional()
  @IsUrl(
    { protocols: ['http', 'https'], require_protocol: true },
    { message: 'avatarUrl debe ser una URL válida con http o https.' },
  )
  @MaxLength(USER_FIELD_MAX.avatarUrl)
  avatarUrl?: string;

  /** Si true, el usuario deberá configurar MFA en su primer ingreso. Default false. */
  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  mfaRequired?: boolean;

  @ApiPropertyOptional({
    default: false,
    description:
      'Si está activo, la persona aparece en despacho operativo diario, capacidad y recomendaciones.',
  })
  @IsOptional()
  @IsBoolean()
  isOperationalResource?: boolean;
}

const USER_PROFILE_FIELDS = [
  'firstName',
  'lastName',
  'phone',
  'jobTitle',
  'documentType',
  'documentNumber',
  'avatarUrl',
] as const;

const USER_UPDATE_SHARED_FIELDS = [
  'role',
  ...USER_PROFILE_FIELDS,
  'mfaRequired',
  'isOperationalResource',
] as const;

/** Campos de estado solo aplicables en actualización administrativa. */
class UpdateUserStatusDto {
  @ApiPropertyOptional({ enum: UserStatus, description: 'Nuevo estado del usuario' })
  @IsOptional()
  @IsEnum(UserStatus)
  status?: UserStatus;
}

/**
 * DTO para actualizacion parcial de un usuario.
 * El ADMIN puede cambiar status o role; el propio usuario puede actualizar su perfil.
 *
 * HLD-MOD01-ARQUITECTURA-v1.0 Seccion 4 (PATCH /api/v1/users/:id)
 */
export class UpdateUserDto extends IntersectionType(
  UpdateUserStatusDto,
  PartialType(PickType(CreateUserDto, USER_UPDATE_SHARED_FIELDS)),
) {}

export class ChangeUserLoginEmailDto {
  @ApiProperty({ example: 'nuevo.acceso@empresa.com', description: 'Nuevo email de acceso' })
  @IsEmail()
  @MaxLength(USER_FIELD_MAX.email)
  email: string;

  @ApiProperty({
    description:
      'Contraseña actual para confirmar el cambio. Solo se verifica contra el hash, sin politica de longitud (Paso 7).',
  })
  @IsString()
  @IsNotEmpty()
  currentPassword: string;

  @ApiPropertyOptional({
    description:
      'Deprecado (Ola 2, P-02): el servidor lo ignora y decide segun si el actor es el admin principal. Se conserva para no romper el contrato.',
    default: true,
    deprecated: true,
  })
  @IsOptional()
  @IsBoolean()
  syncCompanyContactEmail?: boolean;
}

export class AdminChangeUserLoginEmailDto {
  @ApiProperty({ example: 'nuevo.acceso@empresa.com', description: 'Nuevo email de acceso' })
  @IsEmail()
  @MaxLength(USER_FIELD_MAX.email)
  email: string;

  @ApiPropertyOptional({
    description:
      'Deprecado: el servidor lo ignora. El contacto de la empresa solo sigue al correo del administrador principal, y esta operación no lo admite como objetivo. Se conserva para no romper el contrato.',
    default: true,
    deprecated: true,
  })
  @IsOptional()
  @IsBoolean()
  syncCompanyContactEmail?: boolean;
}

@ApiSchema({ name: 'UsersResetPasswordDto' })
export class ResetPasswordDto {
  @ApiPropertyOptional({
    description: 'Password nuevo. Si se omite, el backend genera uno temporal.',
    minLength: USER_PASSWORD_MIN,
  })
  @IsOptional()
  @IsString()
  @MinLength(USER_PASSWORD_MIN)
  @MaxLength(USER_FIELD_MAX.password)
  @Matches(PASSWORD_UPPERCASE_PATTERN, { message: PASSWORD_COMPLEXITY_MESSAGE })
  @Matches(PASSWORD_LOWERCASE_PATTERN, { message: PASSWORD_COMPLEXITY_MESSAGE })
  @Matches(PASSWORD_DIGIT_PATTERN, { message: PASSWORD_COMPLEXITY_MESSAGE })
  @Matches(PASSWORD_SPECIAL_PATTERN, { message: PASSWORD_COMPLEXITY_MESSAGE })
  password?: string;
}

export class ResetUserPasswordResultDto {
  @ApiProperty({ description: 'Contraseña temporal que se muestra solo al emitirla.' })
  temporaryPassword: string;
}

export class ResetUserPasswordEnvelopeDto {
  @ApiProperty({ type: ResetUserPasswordResultDto })
  data: ResetUserPasswordResultDto;
}

/**
 * `phone` de perfil propio (PATCH /users/me).
 *
 * C-1 (Ola 2): admite `null` explicito (semantica de borrado del informe
 * §3.3: `undefined` = no tocar, `null` = borrar). Con `@IsOptional()` a secas,
 * `phone: null` no atraviesa `@Matches`, asi que se valida formato solo
 * cuando hay valor. Vive fuera de `CreateUserDto` porque el tipado de la
 * subclase debe admitir `null` sin ampliar el contrato de creacion.
 */
class UpdateProfilePhoneDto {
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_o, v) => v !== null && v !== undefined)
  @IsString()
  @MaxLength(USER_FIELD_MAX.phone)
  @Matches(USER_PHONE_E164_PATTERN, {
    message: 'phone debe estar en formato E.164 (ej: +573001234567).',
  })
  phone?: string | null;
}

const USER_PROFILE_FIELDS_WITHOUT_PHONE = [
  'firstName',
  'lastName',
  'jobTitle',
  'documentType',
  'documentNumber',
  'avatarUrl',
] as const;

/**
 * Subconjunto de perfil propio (PATCH /users/me).
 * Derivado del contrato canónico CreateUserDto — sin role/status/mfa.
 */
export class UpdateProfileDto extends IntersectionType(
  PartialType(PickType(CreateUserDto, USER_PROFILE_FIELDS_WITHOUT_PHONE)),
  UpdateProfilePhoneDto,
) {}

/**
 * Cuerpo de `PATCH /users/:id/profile`, solo para OpenAPI: la validación real es
 * `userProfileDataSchema` (Zod), que responde 403 ante cualquier campo fuera de esta lista.
 */
export class UserProfileDataBodyDto extends UpdateProfileDto {}

/**
 * Representacion publica de un usuario.
 * Excluye campos sensibles: passwordHash, mfaSecret, tokens y emailHash.
 * Nota: documentNumber se expone de forma controlada en este DTO para casos de
 * gestion interna del tenant y perfil propio autenticado.
 */
export class UserResponseDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ description: 'Email de acceso del usuario' })
  email: string;

  @ApiPropertyOptional({
    enum: UserRole,
    description: 'Campo de seguridad: solo con `users.security.read` (ADR-120 D-3).',
  })
  role?: UserRole;

  @ApiProperty({ enum: UserStatus })
  status: UserStatus;

  @ApiProperty()
  tenantId: string;

  @ApiPropertyOptional({ description: 'Campo de seguridad: solo con `users.security.read`.' })
  mfaEnabled?: boolean;

  @ApiPropertyOptional({ description: 'Campo de seguridad: solo con `users.security.read`.' })
  mfaRequired?: boolean;

  @ApiProperty({
    description:
      'Indica si la persona participa en despacho operativo diario, capacidad y recomendaciones.',
  })
  isOperationalResource: boolean;

  @ApiPropertyOptional({ description: 'Campo de seguridad: solo con `users.security.read`.' })
  emailVerified?: boolean;

  @ApiPropertyOptional({ description: 'Campo de seguridad: solo con `users.security.read`.' })
  passwordResetRequired?: boolean;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Campo de seguridad: solo con `users.security.read`.',
  })
  lastLoginAt?: Date | null;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;

  @ApiPropertyOptional({ nullable: true })
  deletedAt: Date | null;

  // ── Perfil personal ──────────────────────────────────────────────────────────

  @ApiPropertyOptional({ nullable: true })
  firstName: string | null;

  @ApiPropertyOptional({ nullable: true })
  lastName: string | null;

  @ApiPropertyOptional({ nullable: true })
  phone: string | null;

  @ApiPropertyOptional({ nullable: true })
  jobTitle: string | null;

  @ApiPropertyOptional({ enum: DocumentType, nullable: true })
  documentType: DocumentType | null;

  @ApiPropertyOptional({ nullable: true })
  avatarUrl: string | null;

  @ApiPropertyOptional({ nullable: true })
  documentNumber: string | null;

  /**
   * ¿Es el administrador principal designado de la empresa? (ADR-063)
   *
   * Solo se puebla en las rutas de lectura (`findAll` / `findOne`), que son las
   * que resuelven la designación contra `public.tenants`. En las respuestas de
   * escritura llega `undefined`: ausencia de dato, no un `false` que la UI
   * pudiera confundir con «no lo es».
   */
  @ApiPropertyOptional({
    description:
      'Administrador principal designado de la empresa. Campo de seguridad: solo con `users.security.read`.',
  })
  isPrincipalAdmin?: boolean;
}

/** Respuesta del cambio del propio correo de acceso. */
export class ChangeLoginEmailResponseDto extends UserResponseDto {
  @ApiProperty({
    enum: COMPANY_CONTACT_SYNC_RESULTS,
    description:
      'Resultado de llevar el correo al contacto de la empresa. `FAILED`: el correo de acceso cambió, pero no se pudo confirmar el contacto. `NOT_APPLICABLE`: el correo no cambió o no es el administrador principal.',
  })
  companyContactSync: CompanyContactSyncResult;
}

/**
 * Usuario con todos sus campos de seguridad: lo que reciben los llamadores internos del
 * Modulith (sin proyección). Hacia fuera, `UserResponseDto` los omite sin `users.security.read`.
 */
export type FullUserDto = UserResponseDto &
  Required<
    Pick<
      UserResponseDto,
      | 'role'
      | 'mfaEnabled'
      | 'mfaRequired'
      | 'emailVerified'
      | 'passwordResetRequired'
      | 'lastLoginAt'
    >
  >;

/** Forma interna paginada del listado de usuarios para OpenAPI. */
export class UserListResponseDto {
  @ApiProperty({ type: [UserResponseDto] })
  data: UserResponseDto[];

  @ApiProperty({ type: ListMetaDto })
  meta: ListMetaDto;
}

/** Envelope HTTP estándar que conserva el doble nivel de `data` del endpoint. */
export class UsersListEnvelopeDto {
  @ApiProperty({ type: UserListResponseDto })
  data: UserListResponseDto;
}

/** Máximo de usuarios por exportación síncrona (mismo tope que la auditoría). */
export const USERS_EXPORT_MAX_ROWS = 5000;

/**
 * Usuario exportado: los campos que escribe el CSV del portal, sin `tenantId` ni `deletedAt`
 * (D-3). Los de seguridad y los roles de empresa solo salen con `users.security.read`.
 */
export class UserExportRowDto extends OmitType(UserResponseDto, ['tenantId', 'deletedAt']) {
  @ApiPropertyOptional({
    type: [String],
    description:
      'Nombres de los roles de empresa asignados. Campo de seguridad: solo con `users.security.read`.',
  })
  companyRoles?: string[];
}

export class UsersExportMetaDto {
  @ApiProperty({ description: 'Usuarios que cumplen los filtros' })
  total: number;

  @ApiProperty({ description: 'Usuarios incluidos en la exportación' })
  exported: number;

  @ApiProperty({ description: 'true si se alcanzó el tope y faltan usuarios' })
  truncated: boolean;

  @ApiProperty({ description: 'Tope de usuarios por exportación' })
  maxRows: number;
}

export class UsersExportResult {
  @ApiProperty({ type: [UserExportRowDto] })
  data: UserExportRowDto[];

  @ApiProperty({ type: UsersExportMetaDto })
  meta: UsersExportMetaDto;
}

export class UsersExportEnvelopeDto {
  @ApiProperty({ type: UsersExportResult })
  data: UsersExportResult;
}
