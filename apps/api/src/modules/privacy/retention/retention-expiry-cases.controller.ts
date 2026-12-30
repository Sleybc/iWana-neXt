import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiInternalServerErrorResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  AccessPermissionKey,
  anonymizeRetentionCaseSchema,
  listRetentionCasesQuerySchema,
  RETENTION_CASE_SECTIONS,
  RETENTION_CASE_TYPES,
  type AnonymizeRetentionCase,
  type ListRetentionCasesQuery,
  type RetentionCaseList,
  type RetentionCaseResult,
} from '@iwana/shared';
import type { Request } from 'express';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
import { resolveRouteRateLimit } from '../../../common/rate-limit-env';
import { Permissions } from '../../access-control/decorators/permissions.decorator';
import { PermissionsGuard } from '../../access-control/guards/permissions.guard';
import { AuditEntity } from '../../audit/decorators/audit-entity.decorator';
import { SkipAudit } from '../../audit/decorators/skip-audit.decorator';
import { TenantAudience } from '../../auth/decorators/audience.decorator';
import { AudienceGuard } from '../../auth/guards/audience.guard';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import {
  anonymizeRetentionCaseRequestSchema,
  retentionCaseListResponseSchema,
  retentionCaseResultResponseSchema,
} from '../privacy-openapi.schemas';
import { RetentionExpiryCasesService } from './retention-expiry-cases.service';

@ApiTags('privacy')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, AudienceGuard, PermissionsGuard)
@AuditEntity('RetentionExpiryRun')
@Controller('privacy/retention-expiry')
@TenantAudience()
export class RetentionExpiryCasesController {
  constructor(private readonly casesService: RetentionExpiryCasesService) {}

  @Get()
  @Permissions(AccessPermissionKey.PRIVACY_READ)
  @ApiOperation({ summary: 'Consultar los datos vencidos que esperan una decisión' })
  @ApiQuery({ name: 'section', required: false, enum: RETENTION_CASE_SECTIONS })
  @ApiQuery({ name: 'type', required: false, enum: RETENTION_CASE_TYPES })
  @ApiQuery({ name: 'page', required: false, schema: { type: 'integer', minimum: 1 } })
  @ApiQuery({
    name: 'limit',
    required: false,
    schema: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
  })
  @ApiOkResponse({
    description: 'Casos sin datos personales.',
    schema: retentionCaseListResponseSchema,
  })
  @ApiBadRequestResponse({ description: 'La consulta no cumple el contrato.' })
  @ApiUnauthorizedResponse({ description: 'La sesión no es válida.' })
  @ApiForbiddenResponse({ description: 'El rol o permiso no permite esta acción.' })
  async list(
    @Query(new ZodValidationPipe(listRetentionCasesQuerySchema)) query: ListRetentionCasesQuery,
  ): Promise<{ data: RetentionCaseList }> {
    return { data: await this.casesService.list(query) };
  }

  @Post(':id/anonymize')
  @HttpCode(200)
  @Permissions(AccessPermissionKey.PRIVACY_MANAGE)
  // La constancia la escribe el servicio en la misma transacción: una sola entrada.
  @SkipAudit()
  @Throttle({ global: { ttl: 60_000, limit: resolveRouteRateLimit(20) } })
  @ApiOperation({ summary: 'Anonimizar o eliminar los datos de un caso vencido' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiBody({ schema: anonymizeRetentionCaseRequestSchema })
  @ApiOkResponse({ description: 'Caso ejecutado.', schema: retentionCaseResultResponseSchema })
  @ApiBadRequestResponse({
    description: 'Motivo o confirmación inválidos, o RETENTION_REASON_NOT_ALLOWED.',
  })
  @ApiNotFoundResponse({ description: 'RETENTION_CASE_NOT_FOUND.' })
  @ApiConflictResponse({
    description:
      'RETENTION_ALREADY_DONE, RETENTION_DUTY_APPEARED, RETENTION_NOT_DUE, ' +
      'RETENTION_REVIEW_REQUIRED (con reviewReason), RETENTION_CASE_IN_USE o ' +
      'RETENTION_REVIEW_RUNNING.',
  })
  @ApiInternalServerErrorResponse({ description: 'RETENTION_ATTEMPT_FAILED.' })
  @ApiServiceUnavailableResponse({ description: 'RETENTION_AUDIT_UNAVAILABLE.' })
  @ApiUnauthorizedResponse({ description: 'La sesión no es válida.' })
  @ApiForbiddenResponse({ description: 'El rol o permiso no permite esta acción.' })
  async anonymize(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(anonymizeRetentionCaseSchema)) dto: AnonymizeRetentionCase,
    @Req() request: Request & { user: JwtPayload },
  ): Promise<{ data: RetentionCaseResult }> {
    return { data: await this.casesService.anonymize(id, dto, request.user.sub) };
  }
}
