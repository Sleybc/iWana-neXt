import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional, ApiSchema } from '@nestjs/swagger';
import {
  PASSWORD_COMPLEXITY_MESSAGE,
  PASSWORD_DIGIT_PATTERN,
  PASSWORD_LOWERCASE_PATTERN,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PASSWORD_SPECIAL_PATTERN,
  PASSWORD_UPPERCASE_PATTERN,
} from '../../../common/password-policy';

/**
 * DTO de login.
 * totpCode es opcional en el primer paso (cuando MFA aun no esta activo
 * o cuando el frontend hace el primer POST sin codigo).
 * Si el usuario tiene mfaEnabled=true y no envia totpCode, la respuesta
 * devuelve mfaRequired=true y el cliente debe reintentar con el codigo.
 *
 * HLD-MOD01-ARQUITECTURA-v1.0 Seccion 4.1 (POST /api/v1/auth/login)
 */
export class LoginDto {
  @IsEmail()
  @MaxLength(255)
  email: string;

  @IsString()
  @MinLength(10)
  @MaxLength(128)
  password: string;

  @IsString()
  @IsOptional()
  @Matches(/^\d{6}$/, { message: 'Ingresa el código de seis dígitos.' })
  totpCode?: string;
}

/**
 * DTO de renovacion de access token.
 * El refreshToken llega por cookie httpOnly — no en el body.
 * Este DTO queda vacio intencionalmente (el controller accede a req.cookies).
 */
export class RefreshTokenDto {}

/**
 * DTO para iniciar configuracion MFA (POST /api/v1/auth/mfa/setup).
 * El token `mfa-setup` del ingreso llama sin body; el servicio exige la contraseña a una sesión
 * completa.
 */
export class MfaSetupDto {
  @ApiPropertyOptional({
    maxLength: 128,
    writeOnly: true,
    description:
      'Contraseña actual. Obligatoria con una sesión completa; no se pide con el token de configuración que entrega el ingreso.',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  currentPassword?: string;
}

/**
 * DTO de verificacion MFA (POST /api/v1/auth/mfa/verify y /disable).
 */
export class MfaVerifyDto {
  @IsString()
  @Matches(/^\d{6}$/, { message: 'Ingresa el código de seis dígitos.' })
  totpCode: string;
}

export class PlatformMfaVerifyDto {
  @ApiProperty({ pattern: '^\\d{6}$' })
  @IsString()
  @Matches(/^\d{6}$/, { message: 'Ingresa el código de seis dígitos.' })
  totpCode: string;
}

export class PlatformSelfMfaSetupDto {
  @ApiProperty({ maxLength: 128, writeOnly: true })
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  currentPassword: string;
}

export class PlatformSelfMfaVerifyDto extends PlatformMfaVerifyDto {
  @ApiProperty({ maxLength: 2048, writeOnly: true })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2048)
  challenge: string;
}

export class PlatformSelfMfaSetupResultDto {
  @ApiProperty()
  qrCodeBase64: string;

  @ApiProperty()
  otpauthUri: string;

  @ApiProperty()
  challenge: string;
}

export class PlatformSelfMfaSetupResponseDto {
  @ApiProperty({ type: PlatformSelfMfaSetupResultDto })
  data: PlatformSelfMfaSetupResultDto;
}

/**
 * DTO de desactivacion MFA (POST /api/v1/auth/mfa/disable).
 * Requiere password actual + codigo TOTP para confirmar identidad.
 */
export class MfaDisableDto {
  @IsString()
  @MinLength(10)
  password: string;

  @IsString()
  @Matches(/^\d{6}$/, { message: 'Ingresa el código de seis dígitos.' })
  totpCode: string;
}

/**
 * DTO de recuperacion de contrasena (POST /api/v1/auth/forgot-password).
 * Respuesta siempre 200 — nunca revelar si el email existe (seguridad).
 */
export class ForgotPasswordDto {
  @IsEmail()
  @MaxLength(255)
  email: string;
}

/**
 * DTO de restablecimiento de contrasena (POST /api/v1/auth/reset-password).
 *
 * El email es opcional: si se incluye, se envia un correo de confirmacion al completar.
 * Si no se incluye, el restablecimiento procede igualmente (la logica no depende del email).
 */
@ApiSchema({ name: 'AuthResetPasswordDto' })
export class ResetPasswordDto {
  @IsString()
  token: string;

  @IsString()
  @MinLength(PASSWORD_MIN_LENGTH)
  @MaxLength(PASSWORD_MAX_LENGTH)
  @Matches(PASSWORD_UPPERCASE_PATTERN, { message: PASSWORD_COMPLEXITY_MESSAGE })
  @Matches(PASSWORD_LOWERCASE_PATTERN, { message: PASSWORD_COMPLEXITY_MESSAGE })
  @Matches(PASSWORD_DIGIT_PATTERN, { message: PASSWORD_COMPLEXITY_MESSAGE })
  @Matches(PASSWORD_SPECIAL_PATTERN, { message: PASSWORD_COMPLEXITY_MESSAGE })
  newPassword: string;

  @IsEmail()
  @MaxLength(255)
  @IsOptional()
  email?: string;
}

/**
 * DTO de cambio de contrasena autenticado (POST /api/v1/auth/change-password).
 * Invalida todos los refresh tokens del usuario al completar.
 */
export class ChangePasswordDto {
  @IsString({ message: 'Ingresa tu contraseña actual para confirmar el cambio.' })
  @IsNotEmpty({ message: 'Ingresa tu contraseña actual para confirmar el cambio.' })
  currentPassword: string;

  @IsString({ message: 'Ingresa una nueva contraseña.' })
  @MinLength(PASSWORD_MIN_LENGTH, {
    message: 'La nueva contraseña debe tener entre 10 y 128 caracteres.',
  })
  @MaxLength(PASSWORD_MAX_LENGTH, {
    message: 'La nueva contraseña debe tener entre 10 y 128 caracteres.',
  })
  @Matches(PASSWORD_UPPERCASE_PATTERN, { message: PASSWORD_COMPLEXITY_MESSAGE })
  @Matches(PASSWORD_LOWERCASE_PATTERN, { message: PASSWORD_COMPLEXITY_MESSAGE })
  @Matches(PASSWORD_DIGIT_PATTERN, { message: PASSWORD_COMPLEXITY_MESSAGE })
  @Matches(PASSWORD_SPECIAL_PATTERN, { message: PASSWORD_COMPLEXITY_MESSAGE })
  newPassword: string;
}

/**
 * DTO de verificacion de email (POST /api/v1/auth/email/verify).
 * El token fue enviado al email del usuario durante el registro.
 */
export class EmailVerifyDto {
  @IsString()
  @IsNotEmpty()
  token: string;
}

/**
 * DTO de reenvio de verificacion de email (POST /api/v1/auth/email/resend-verification).
 * Responde siempre 200 sin revelar si el email existe (OWASP).
 */
export class ResendVerificationDto {
  @IsEmail()
  email: string;
}
