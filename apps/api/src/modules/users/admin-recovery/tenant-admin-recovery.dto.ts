import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export const ADMIN_RECOVERY_REASON_MIN = 20;
export const ADMIN_RECOVERY_REASON_MAX = 500;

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
}

export type TenantAdminRecoveryOutcome = 'REACTIVATED' | 'CREATED';

export class TenantAdminRecoveryResultDto {
  @ApiProperty({ enum: ['REACTIVATED', 'CREATED'] })
  outcome: TenantAdminRecoveryOutcome;

  @ApiProperty({ description: 'Correo de acceso del administrador recuperado.' })
  adminEmail: string;

  @ApiProperty({ description: 'Contraseña temporal. Se muestra una sola vez y no se conserva.' })
  temporaryPassword: string;

  @ApiProperty({ type: String, format: 'date-time', description: 'Vence a las 24 horas.' })
  expiresAt: string;

  @ApiProperty()
  message: string;
}

export class TenantAdminRecoveryEnvelopeDto {
  @ApiProperty({ type: TenantAdminRecoveryResultDto })
  data: TenantAdminRecoveryResultDto;
}
