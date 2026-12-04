import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { UserRole } from '@iwana/shared';
import {
  IsEmail,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';

export const ADMIN_RECOVERY_REASON_MIN = 20;
export const ADMIN_RECOVERY_REASON_MAX = 500;

/** Acción de la ruta. Ausente = `RECOVER` (cuerpo heredado de la recuperación). */
export const ADMIN_RECOVERY_ACTIONS = ['RECOVER', 'SUSPEND', 'DEMOTE'] as const;
export type TenantAdminRecoveryAction = (typeof ADMIN_RECOVERY_ACTIONS)[number];

/** Cuerpo de la recuperación del administrador (ADR-120 D-7.4, SR7-05). */
export class TenantAdminRecoveryDto {
  @ApiProperty({
    minLength: ADMIN_RECOVERY_REASON_MIN,
    maxLength: ADMIN_RECOVERY_REASON_MAX,
    description:
      'Motivo de la recuperación. Solo se guarda en la auditoría de plataforma y en la de la empresa; no va a los logs.',
  })
  @IsString()
  @MinLength(ADMIN_RECOVERY_REASON_MIN)
  @MaxLength(ADMIN_RECOVERY_REASON_MAX)
  reason: string;

  @ApiPropertyOptional({
    description:
      'Código TOTP vigente del operador de plataforma. Se consume: no se reutiliza. Sin él, 403.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  totpCode?: string;

  @ApiPropertyOptional({
    format: 'email',
    description:
      'Correo del administrador nuevo. Solo se usa (y es obligatorio) si la empresa no tiene ningún ADMIN activo; nunca se toma del contacto de la empresa.',
  })
  @IsOptional()
  @IsEmail()
  @MaxLength(255)
  adminEmail?: string;

  @ApiPropertyOptional({
    enum: ADMIN_RECOVERY_ACTIONS,
    default: 'RECOVER',
    description:
      '`RECOVER` (por defecto): recuperar al principal. `SUSPEND`: desactivar a un ADMIN que no es el principal y revocar sus sesiones. `DEMOTE`: quitarle la categoría Administrador y asignarle `targetCategory` con su plantilla. Mismos controles en las tres.',
  })
  @IsOptional()
  @IsIn(ADMIN_RECOVERY_ACTIONS)
  action?: TenantAdminRecoveryAction;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'ADMIN de la empresa sobre el que se actúa. Obligatorio con `SUSPEND` y `DEMOTE`.',
  })
  @ValidateIf((dto: TenantAdminRecoveryDto) => dto.action === 'SUSPEND' || dto.action === 'DEMOTE')
  @IsUUID()
  targetUserId?: string;

  @ApiPropertyOptional({
    enum: UserRole,
    description:
      'Categoría destino de `DEMOTE`: interna y distinta de ADMIN. Obligatoria con `DEMOTE`.',
  })
  @ValidateIf((dto: TenantAdminRecoveryDto) => dto.action === 'DEMOTE')
  @IsEnum(UserRole)
  targetCategory?: UserRole;
}

export type TenantAdminRecoveryOutcome = 'REACTIVATED' | 'CREATED' | 'SUSPENDED' | 'DEMOTED';

export class TenantAdminRecoveryResultDto {
  @ApiProperty({ enum: ['REACTIVATED', 'CREATED', 'SUSPENDED', 'DEMOTED'] })
  outcome: TenantAdminRecoveryOutcome;

  @ApiProperty({
    description: 'Correo de acceso del administrador recuperado, suspendido o degradado.',
  })
  adminEmail: string;

  @ApiPropertyOptional({
    description:
      'Contraseña temporal. Solo en `REACTIVATED` y `CREATED`; se muestra una sola vez y no se conserva.',
  })
  temporaryPassword?: string;

  @ApiPropertyOptional({
    type: String,
    format: 'date-time',
    description:
      'Vencimiento de la contraseña temporal (24 horas). Solo en `REACTIVATED` y `CREATED`.',
  })
  expiresAt?: string;

  @ApiProperty()
  message: string;
}

export class TenantAdminRecoveryEnvelopeDto {
  @ApiProperty({ type: TenantAdminRecoveryResultDto })
  data: TenantAdminRecoveryResultDto;
}
