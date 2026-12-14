import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  UseGuards,
  BadRequestException,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiHeader,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  ACCESS_CONTROL_ERROR_CODES,
  PlatformRole,
  AccessPermissionKey,
  UserRole,
  type UsersBulkCreateAcceptedResponse,
  type UsersBulkJobResultResponse,
  type UsersBulkJobStatusResponse,
} from '@iwana/shared';
import { Permissions } from '../access-control/decorators/permissions.decorator';
import { PermissionsGuard } from '../access-control/guards/permissions.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import { SkipAudit } from '../audit/decorators/skip-audit.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { UsersService } from './users.service';
import {
  BulkCreateUsersRequestSchema,
  type BulkCreateUsersRequest,
} from './dto/bulk-create-users.dto';
import { AudienceGuard } from '../auth/guards/audience.guard';
import { TenantAudience } from '../auth/decorators/audience.decorator';

@ApiTags('users')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, AudienceGuard, RolesGuard, PermissionsGuard)
@Controller('users')
@TenantAudience(PlatformRole.SYSTEM_ADMIN)
export class UsersBulkController {
  constructor(private readonly usersService: UsersService) {}

  /**
   * Contrato async (H-06 / D-3=A): acepta el lote y devuelve `jobId`.
   * Credenciales temporales solo vía `POST /users/bulk/jobs/:jobId/result`.
   * Sin envelope `{ data }` (H-11 — mismo precedente del bulk síncrono).
   */
  @Post('bulk')
  @Roles(UserRole.ADMIN, PlatformRole.SYSTEM_ADMIN)
  @Permissions(AccessPermissionKey.USERS_MANAGE)
  @HttpCode(HttpStatus.ACCEPTED)
  @SkipAudit()
  @ApiOperation({
    summary: 'Encolar creación de usuarios en lote (async BullMQ)',
  })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['users'],
      properties: {
        users: {
          type: 'array',
          items: {
            type: 'object',
            required: ['email', 'role'],
            properties: {
              email: { type: 'string', format: 'email' },
              role: { type: 'string', description: 'Rol del usuario en el tenant' },
              firstName: { type: 'string' },
              lastName: { type: 'string' },
              phone: { type: 'string', description: 'Formato E.164 (ej: +573001234567)' },
              jobTitle: { type: 'string' },
              documentType: { type: 'string' },
              documentNumber: { type: 'string' },
              isOperationalResource: { type: 'boolean' },
              status: {
                type: 'string',
                enum: ['PENDING_VERIFICATION', 'INACTIVE'],
                description: 'Estado inicial de la cuenta. Ausente = PENDING_VERIFICATION.',
              },
              accessProfileIds: {
                type: 'array',
                items: { type: 'string', format: 'uuid' },
                maxItems: 20,
                uniqueItems: true,
                description:
                  'Roles de empresa a asignar. Exige rol ADMIN y permiso para asignar roles.',
              },
            },
          },
        },
      },
    },
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description:
      'Clave de idempotencia del lote (reintento seguro): hasta 128 caracteres entre letras sin tilde, números, guion y guion bajo; por ejemplo, un UUID.',
    schema: { type: 'string', maxLength: 128, pattern: '^[A-Za-z0-9_-]+$' },
  })
  @ApiResponse({
    status: 202,
    description: 'Lote aceptado; consultar estado con GET /users/bulk/jobs/:jobId.',
  })
  @ApiResponse({
    status: 400,
    description:
      'Payload inválido o Idempotency-Key faltante, de más de 128 caracteres o con caracteres no admitidos.',
  })
  @ApiResponse({ status: 401, description: 'Token inválido o expirado.' })
  @ApiResponse({
    status: 403,
    description: `Sin permisos de administrador o, si hay roles de empresa, sin permiso para asignarlos. Una fila con la categoría ADMIN no da 403 aquí: falla sola en el resultado del lote con \`failed[].code = ${ACCESS_CONTROL_ERROR_CODES.USER_ROLE_ADMIN_WRITE_FORBIDDEN}\` si quien encoló no es un ADMIN activo de la empresa al procesar; la plataforma tampoco crea ADMIN (ADR-120 RF-ACC-25, P-5).`,
  })
  async bulkCreate(
    @Body(new ZodValidationPipe(BulkCreateUsersRequestSchema))
    dto: BulkCreateUsersRequest,
    @CurrentUser() actor: JwtPayload,
    @Req() req: Request,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<UsersBulkCreateAcceptedResponse> {
    if (!idempotencyKey?.trim()) {
      throw new BadRequestException('El header Idempotency-Key es obligatorio.');
    }
    // Mismo tope que el resto de `users`; el juego cerrado impide texto libre en el jobId y en
    // `audit_logs.entity_id`, que el borrado de datos trata como código.
    if (idempotencyKey.trim().length > 128) {
      throw new BadRequestException('El header Idempotency-Key no puede exceder 128 caracteres.');
    }
    if (!/^[A-Za-z0-9_-]+$/.test(idempotencyKey.trim())) {
      throw new BadRequestException(
        'El header Idempotency-Key solo admite letras sin tilde, números, guion y guion bajo.',
      );
    }
    const ipAddress = req.ip ?? req.socket?.remoteAddress;
    return this.usersService.bulkCreate(
      dto.users,
      { sub: actor.sub, role: actor.role, type: actor.type },
      ipAddress || 'unknown',
      idempotencyKey.trim(),
    );
  }

  @Get('bulk/jobs/:jobId')
  @Roles(UserRole.ADMIN, PlatformRole.SYSTEM_ADMIN)
  @Permissions(AccessPermissionKey.USERS_MANAGE)
  @ApiOperation({ summary: 'Estado de importación masiva (sin contraseñas)' })
  @ApiResponse({
    status: 200,
    description:
      'Estado del job. Incluye summary (total/succeeded/failed), failed[], y credentialsClaimed.',
  })
  @ApiResponse({
    status: 404,
    description: 'Job no encontrado en este tenant o lanzado por otro usuario.',
  })
  async getBulkJobStatus(
    @Param('jobId') jobId: string,
    @CurrentUser() actor: JwtPayload,
    @Req() req: Request,
  ): Promise<UsersBulkJobStatusResponse> {
    return this.usersService.getBulkJobStatus(jobId, actor.sub, {
      actorType: actor.type,
      ipAddress: req.ip ?? req.socket?.remoteAddress ?? 'unknown',
    });
  }

  @Post('bulk/jobs/:jobId/result')
  @Roles(UserRole.ADMIN, PlatformRole.SYSTEM_ADMIN)
  @Permissions(AccessPermissionKey.USERS_MANAGE)
  @HttpCode(HttpStatus.OK)
  // La respuesta trae contraseñas y correos: el servicio audita el reclamo solo con conteos.
  @SkipAudit()
  @ApiOperation({
    summary: 'Reclamar resultado one-time (credenciales temporales)',
  })
  @ApiResponse({
    status: 200,
    description:
      'Resultado del lote con summary (total/succeeded/failed), succeeded[] (incluye temporaryPassword en primera reclamación), failed[]. Las contraseñas solo en la primera reclamación.',
  })
  @ApiResponse({ status: 400, description: 'El job aún no terminó.' })
  @ApiResponse({
    status: 404,
    description: 'Job o resultado no disponible, o lanzado por otro usuario.',
  })
  async claimBulkJobResult(
    @Param('jobId') jobId: string,
    @CurrentUser() actor: JwtPayload,
    @Req() req: Request,
  ): Promise<UsersBulkJobResultResponse> {
    return this.usersService.claimBulkJobResult(jobId, actor.sub, {
      actorType: actor.type,
      ipAddress: req.ip ?? req.socket?.remoteAddress ?? 'unknown',
    });
  }
}
