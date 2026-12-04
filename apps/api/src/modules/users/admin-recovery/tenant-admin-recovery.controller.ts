import {
  BadRequestException,
  Body,
  Controller,
  Header,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { PlatformRole } from '@iwana/shared';
import { SkipAudit } from '../../audit/decorators/skip-audit.decorator';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { PlatformAudience, TenantAudience } from '../../auth/decorators/audience.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { AudienceGuard } from '../../auth/guards/audience.guard';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import {
  TenantAdminRecoveryDto,
  TenantAdminRecoveryEnvelopeDto,
  type TenantAdminRecoveryResultDto,
} from './tenant-admin-recovery.dto';
import {
  ADMIN_RECOVERY_IDEMPOTENCY_KEY_MAX,
  TenantAdminRecoveryService,
} from './tenant-admin-recovery.service';

const IDEMPOTENCY_HEADER = {
  name: 'Idempotency-Key',
  description: 'Clave de idempotencia obligatoria. Un reintento con la misma clave responde 409.',
  required: true,
} as const;

/**
 * Recuperación del administrador de una empresa (ADR-120 D-7.4, P-5 opción A).
 *
 * Vive en el módulo de usuarios porque dueño de `users` es él, no el de tenants; la ruta cuelga de
 * `/tenants/:id` por ser una operación de plataforma sobre una empresa. El tenant sale de `:id`.
 * `@SkipAudit`: el servicio escribe las dos auditorías (plataforma y empresa) en la transacción.
 */
@ApiTags('tenants')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, AudienceGuard, RolesGuard)
@Controller('tenants')
@TenantAudience()
export class TenantAdminRecoveryController {
  constructor(private readonly recovery: TenantAdminRecoveryService) {}

  @PlatformAudience(PlatformRole.SYSTEM_ADMIN)
  @Post(':id/admin-recovery')
  @Roles(PlatformRole.SYSTEM_ADMIN)
  @SkipAudit()
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary:
      'Recuperar, suspender o degradar a un administrador de una empresa (motivo y TOTP del operador)',
    description:
      'Según `action` (por defecto `RECOVER`). `SUSPEND` y `DEMOTE` contienen a un ADMIN comprometido que no es el principal ' +
      '(`targetUserId`; `targetCategory` en `DEMOTE`), revocan sus sesiones y nunca dejan a la empresa sin ADMIN activo. ' +
      'Con `RECOVER` y el principal presente lo reactiva, le pone una contraseña temporal de 24 h y le reinicia el MFA. ' +
      'Si la empresa no tiene ningún ADMIN activo ni principal, crea uno con su plantilla (exige `adminEmail`) y lo designa principal. ' +
      'Tope de 3 intentos por 10 minutos por operador y empresa.',
  })
  @ApiHeader(IDEMPOTENCY_HEADER)
  @ApiResponse({
    status: 200,
    description: 'Recuperación hecha.',
    type: TenantAdminRecoveryEnvelopeDto,
  })
  @ApiResponse({
    status: 400,
    description:
      'Motivo fuera de 20 a 500 caracteres, `Idempotency-Key` ausente o de más de 128 caracteres, falta `adminEmail`, falta `targetUserId` o `targetCategory`, o categoría destino inválida.',
  })
  @ApiResponse({
    status: 403,
    description: 'Token de empresa, sin TOTP del operador o TOTP incorrecto o ya usado.',
  })
  @ApiResponse({ status: 404, description: 'Empresa o usuario objetivo no encontrado.' })
  @ApiResponse({
    status: 409,
    description:
      'Clave de idempotencia ya usada, empresa con ADMIN activo pero sin principal, correo ya en uso, objetivo que no es ADMIN activo o es el principal, o último ADMIN activo.',
  })
  @ApiResponse({ status: 429, description: 'Más de 3 intentos en 10 minutos.' })
  async adminRecovery(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TenantAdminRecoveryDto,
    @CurrentUser() actor: JwtPayload,
    @Req() req: Request,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<{ data: TenantAdminRecoveryResultDto }> {
    if (!idempotencyKey?.trim()) {
      throw new BadRequestException('El header Idempotency-Key es obligatorio.');
    }
    if (idempotencyKey.trim().length > ADMIN_RECOVERY_IDEMPOTENCY_KEY_MAX) {
      throw new BadRequestException(
        `El header Idempotency-Key admite hasta ${ADMIN_RECOVERY_IDEMPOTENCY_KEY_MAX} caracteres.`,
      );
    }
    return {
      data: await this.recovery.recover({
        tenantId: id,
        actorId: actor.sub,
        dto,
        idempotencyKey: idempotencyKey.trim(),
        ipAddress: req.ip ?? req.socket?.remoteAddress ?? null,
        userAgent: req.headers['user-agent'] ?? null,
      }),
    };
  }

  /**
   * Alias deprecado de `admin-recovery` (SR7-07): exige el mismo cuerpo (motivo y TOTP) y apunta
   * al administrador principal (ADR-063), no al más antiguo. Sin motivo responde 400.
   */
  @PlatformAudience(PlatformRole.SYSTEM_ADMIN)
  @Post(':id/regenerate-admin-credentials')
  @Roles(PlatformRole.SYSTEM_ADMIN)
  @SkipAudit()
  @HttpCode(HttpStatus.OK)
  @Header('Deprecation', 'true')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Regenerar credenciales del administrador (deprecado: usar admin-recovery)',
    deprecated: true,
  })
  @ApiHeader(IDEMPOTENCY_HEADER)
  @ApiResponse({
    status: 200,
    description: 'Recuperación hecha.',
    type: TenantAdminRecoveryEnvelopeDto,
  })
  @ApiResponse({ status: 400, description: 'Sin motivo, sin `Idempotency-Key` o cuerpo inválido.' })
  @ApiResponse({ status: 403, description: 'Token de empresa o TOTP ausente, incorrecto o usado.' })
  @ApiResponse({ status: 409, description: 'Igual que `admin-recovery`.' })
  async regenerateAdminCredentials(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TenantAdminRecoveryDto,
    @CurrentUser() actor: JwtPayload,
    @Req() req: Request,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<{ data: TenantAdminRecoveryResultDto }> {
    // El alias deprecado solo recupera al principal: las acciones nuevas viven en `admin-recovery`.
    if (dto.action && dto.action !== 'RECOVER') {
      throw new BadRequestException(
        'Este alias solo admite la recuperación del principal: usa admin-recovery para suspender o degradar.',
      );
    }
    return this.adminRecovery(id, dto, actor, req, idempotencyKey);
  }
}
