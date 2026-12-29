import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  AccessPermissionKey,
  AssignRequestTitular,
  CertifyTitularReview,
  assignRequestTitularSchema,
  certifyTitularReviewSchema,
  completeRequestSchema,
  completeRequestTaskInputSchema,
  CreateDataSubjectRequest,
  createDataSubjectRequestSchema,
  DocumentTypeParty,
  extendRequestSchema,
  listDataSubjectRequestsQuerySchema,
  ListDataSubjectRequestsQuery,
  rejectRequestSchema,
  requireInfoRequestSchema,
  resolveRequestSchema,
  transferRequestSchema,
  verifyIdentityRequestSchema,
  VerifyIdentityRequest,
  requestTaskKindSchema,
} from '@iwana/shared';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Permissions } from '../../access-control/decorators/permissions.decorator';
import {
  PermissionsGuard,
  type RequestWithEffectivePermissions,
} from '../../access-control/guards/permissions.guard';
import { AuditEntity } from '../../audit/decorators/audit-entity.decorator';
import { SkipAudit } from '../../audit/decorators/skip-audit.decorator';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
import { PrivacyRequestsService } from './requests.service';
import {
  erasurePreviewResponseSchema,
  requesterEvidenceResponseSchema,
  resolveDataSubjectRequestSchema,
} from '../privacy-openapi.schemas';
import { AudienceGuard } from '../../auth/guards/audience.guard';
import { TenantAudience } from '../../auth/decorators/audience.decorator';

type AuthenticatedRequest = Request & RequestWithEffectivePermissions & { user: JwtPayload };

const requestTaskOpenApiSchema = {
  type: 'object',
  required: ['id', 'kind', 'dueAt', 'doneAt', 'doneBy', 'note'],
  properties: {
    id: { type: 'string', format: 'uuid' },
    kind: { type: 'string', enum: requestTaskKindSchema.options },
    dueAt: { type: 'string', format: 'date' },
    doneAt: { type: 'string', format: 'date-time', nullable: true },
    doneBy: { type: 'string', format: 'uuid', nullable: true },
    note: { type: 'string', nullable: true },
  },
  additionalProperties: false,
};

const taskCompletionResponseSchema = {
  type: 'object',
  required: ['data'],
  properties: { data: requestTaskOpenApiSchema },
};

const requestTaskListProperty = {
  type: 'array',
  items: requestTaskOpenApiSchema,
};

@ApiTags('privacy')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, AudienceGuard, PermissionsGuard)
@AuditEntity('DataSubjectRequest')
@Controller('privacy/requests')
@TenantAudience()
export class PrivacyRequestsController {
  constructor(private readonly requestsService: PrivacyRequestsService) {}

  @Post()
  @Permissions(AccessPermissionKey.PRIVACY_MANAGE)
  @SkipAudit()
  @ApiOperation({ summary: 'Radicar una solicitud del titular' })
  @ApiBody({
    schema: { type: 'object', description: 'Solicitud y datos cifrados del solicitante.' },
  })
  @ApiCreatedResponse({
    description: 'Solicitud radicada.',
    schema: {
      type: 'object',
      required: ['data'],
      properties: {
        data: {
          type: 'object',
          properties: { tasks: requestTaskListProperty },
        },
      },
    },
  })
  @ApiBadRequestResponse({ description: 'Los datos de radicación no cumplen el contrato.' })
  @ApiUnauthorizedResponse({ description: 'La sesión no es válida.' })
  @ApiForbiddenResponse({ description: 'El rol o permiso no permite esta acción.' })
  async create(
    @Body(new ZodValidationPipe(createDataSubjectRequestSchema)) dto: CreateDataSubjectRequest,
    @Req() request: AuthenticatedRequest,
  ) {
    const data = await this.requestsService.create(dto, request.user.sub);
    return { data };
  }

  @Get()
  @Permissions(AccessPermissionKey.PRIVACY_READ)
  @ApiOperation({ summary: 'Consultar la bandeja de solicitudes' })
  @ApiQuery({
    name: 'pendingTask',
    required: false,
    enum: requestTaskKindSchema.options,
    description: 'Solo las solicitudes con esta tarea sin completar.',
  })
  @ApiOkResponse({ description: 'Lista paginada, sin datos personales del solicitante.' })
  @ApiUnauthorizedResponse({ description: 'La sesión no es válida.' })
  @ApiForbiddenResponse({ description: 'El rol o permiso no permite esta acción.' })
  async list(
    @Query(new ZodValidationPipe(listDataSubjectRequestsQuerySchema))
    query: ListDataSubjectRequestsQuery,
  ) {
    return this.requestsService.list(query);
  }

  @Get(':id')
  @Permissions(AccessPermissionKey.PRIVACY_READ)
  @SkipAudit()
  @ApiOperation({ summary: 'Consultar una solicitud y su historial' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({
    description:
      'Detalle con estado de identidad; los datos del solicitante solo se incluyen con privacy.requests.sensitive.read (ADR-120 ola 2, SR2-06).',
    schema: {
      type: 'object',
      required: ['data'],
      properties: {
        data: {
          type: 'object',
          properties: { tasks: requestTaskListProperty },
        },
      },
    },
  })
  @ApiNotFoundResponse({ description: 'No existe la solicitud indicada.' })
  async get(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const data = await this.requestsService.get(id, request.user.sub, request.effectivePermissions);
    if (data.request.requester) response.setHeader('Cache-Control', 'no-store');
    return { data };
  }

  @Get(':id/erasure-preview')
  @Permissions(AccessPermissionKey.PRIVACY_REQUESTS_SENSITIVE_READ)
  @SkipAudit()
  @ApiOperation({ summary: 'Previsualizar la anonimización de una supresión' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({
    description:
      'Elegibilidad, bloqueos, expedientes candidatos y conteos por categoría, sin PII ni HMAC.',
    schema: erasurePreviewResponseSchema,
  })
  @ApiNotFoundResponse({ description: 'No existe la solicitud indicada.' })
  async erasurePreview(@Param('id', ParseUUIDPipe) id: string) {
    const data = await this.requestsService.erasurePreview(id);
    return { data };
  }

  @Post(':id/require-info')
  @Permissions(AccessPermissionKey.PRIVACY_MANAGE)
  @SkipAudit()
  @ApiOperation({ summary: 'Solicitar la información que falta' })
  async requireInfo(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(requireInfoRequestSchema)) body: Record<string, unknown>,
    @Req() request: AuthenticatedRequest,
  ) {
    return {
      data: await this.requestsService.transition(id, 'require-info', body, request.user.sub),
    };
  }

  @Post(':id/complete')
  @Permissions(AccessPermissionKey.PRIVACY_MANAGE)
  @SkipAudit()
  @ApiOperation({ summary: 'Completar la revisión de identidad y contenido' })
  async complete(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(completeRequestSchema)) body: Record<string, unknown>,
    @Req() request: AuthenticatedRequest,
  ) {
    return { data: await this.requestsService.transition(id, 'complete', body, request.user.sub) };
  }

  @Post(':id/extend')
  @Permissions(AccessPermissionKey.PRIVACY_MANAGE)
  @SkipAudit()
  @ApiOperation({ summary: 'Registrar una prórroga motivada' })
  async extend(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(extendRequestSchema)) body: Record<string, unknown>,
    @Req() request: AuthenticatedRequest,
  ) {
    return { data: await this.requestsService.transition(id, 'extend', body, request.user.sub) };
  }

  @Post(':id/resolve')
  @Permissions(AccessPermissionKey.PRIVACY_MANAGE)
  @SkipAudit()
  @ApiOperation({ summary: 'Resolver una solicitud' })
  @ApiBody({ schema: resolveDataSubjectRequestSchema })
  async resolve(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(resolveRequestSchema)) body: Record<string, unknown>,
    @Req() request: AuthenticatedRequest,
  ) {
    return { data: await this.requestsService.transition(id, 'resolve', body, request.user.sub) };
  }

  @Post(':id/reject')
  @Permissions(AccessPermissionKey.PRIVACY_MANAGE)
  @SkipAudit()
  @ApiOperation({ summary: 'Declarar una solicitud no procedente' })
  async reject(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(rejectRequestSchema)) body: Record<string, unknown>,
    @Req() request: AuthenticatedRequest,
  ) {
    return { data: await this.requestsService.transition(id, 'reject', body, request.user.sub) };
  }

  @Post(':id/transfer')
  @Permissions(AccessPermissionKey.PRIVACY_MANAGE)
  @SkipAudit()
  @ApiOperation({ summary: 'Trasladar una solicitud a la entidad competente' })
  async transfer(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(transferRequestSchema)) body: Record<string, unknown>,
    @Req() request: AuthenticatedRequest,
  ) {
    return { data: await this.requestsService.transition(id, 'transfer', body, request.user.sub) };
  }

  @Get(':id/evidence')
  @Permissions(AccessPermissionKey.PRIVACY_REQUESTS_SENSITIVE_READ)
  @SkipAudit()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Consultar temporalmente la evidencia del solicitante' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({
    description: 'URL firmada de corta duración; la respuesta no se almacena en caché.',
    schema: requesterEvidenceResponseSchema,
  })
  @ApiNotFoundResponse({ description: 'No existe evidencia disponible para esta solicitud.' })
  async getEvidence(@Param('id', ParseUUIDPipe) id: string, @Req() request: AuthenticatedRequest) {
    const data = await this.requestsService.getRequesterEvidence(id, request.user.sub);
    return { data };
  }

  @Post(':id/verify-identity')
  @Permissions(AccessPermissionKey.PRIVACY_MANAGE)
  @SkipAudit()
  @ApiOperation({ summary: 'Verificar la identidad de una solicitud radicada' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiBody({ schema: { type: 'object', description: 'Método y evidencia de verificación.' } })
  @ApiOkResponse({ description: 'Identidad verificada y evento registrado.' })
  @ApiConflictResponse({ description: 'La solicitud ya fue verificada o no admite esta acción.' })
  async verifyIdentity(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(verifyIdentityRequestSchema)) body: VerifyIdentityRequest,
    @Req() request: AuthenticatedRequest,
  ) {
    return { data: await this.requestsService.verifyIdentity(id, body, request.user.sub) };
  }

  @Post(':id/titular')
  @HttpCode(200)
  @Permissions(AccessPermissionKey.PRIVACY_MANAGE)
  @SkipAudit()
  @ApiOperation({ summary: 'Asignar la ficha del titular a una solicitud abierta' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['documentType', 'documentNumber'],
      additionalProperties: false,
      properties: {
        documentType: { type: 'string', enum: Object.values(DocumentTypeParty) },
        documentNumber: { type: 'string', minLength: 1, maxLength: 100 },
      },
    },
  })
  @ApiOkResponse({ description: 'Ficha asignada; responde el detalle de la solicitud.' })
  @ApiBadRequestResponse({ description: 'El tipo o el número de documento no es válido.' })
  @ApiForbiddenResponse({ description: 'El rol o permiso no permite esta acción.' })
  @ApiNotFoundResponse({
    description: 'No existe la solicitud, o no hay una ficha vigente con ese documento.',
  })
  @ApiConflictResponse({
    description:
      'La solicitud está cerrada, ya tiene ficha o el documento no es el del titular que la presentó.',
  })
  async assignTitular(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(assignRequestTitularSchema)) body: AssignRequestTitular,
    @Req() request: AuthenticatedRequest,
  ) {
    return { data: await this.requestsService.assignTitular(id, body, request.user.sub) };
  }

  @Post(':id/titular-review')
  @HttpCode(200)
  @Permissions(AccessPermissionKey.PRIVACY_MANAGE)
  @SkipAudit()
  @ApiOperation({ summary: 'Certificar la revisión de las fichas halladas' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['note'],
      additionalProperties: false,
      properties: { note: { type: 'string', minLength: 1, maxLength: 1000 } },
    },
  })
  @ApiOkResponse({ description: 'Revisión certificada; responde el detalle de la solicitud.' })
  @ApiBadRequestResponse({ description: 'Falta la nota o supera el máximo.' })
  @ApiForbiddenResponse({ description: 'El rol o permiso no permite esta acción.' })
  @ApiNotFoundResponse({ description: 'No existe la solicitud indicada.' })
  @ApiConflictResponse({
    description: 'La solicitud está cerrada o no tiene fichas pendientes de revisar.',
  })
  async certifyTitularReview(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(certifyTitularReviewSchema)) body: CertifyTitularReview,
    @Req() request: AuthenticatedRequest,
  ) {
    return { data: await this.requestsService.certifyTitularReview(id, body, request.user.sub) };
  }

  @Post(':id/tasks/:taskId/complete')
  @HttpCode(200)
  @Permissions(AccessPermissionKey.PRIVACY_MANAGE)
  @SkipAudit()
  @ApiOperation({ summary: 'Marcar una tarea manual como completada' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['note'],
      additionalProperties: false,
      properties: {
        note: {
          type: 'string',
          minLength: 1,
          maxLength: 1000,
          description:
            'Para formular denuncia y comunicar el plazo, la nota debe tener de 1 a 120 caracteres y no incluir saltos de línea.',
        },
      },
    },
  })
  @ApiOkResponse({
    description: 'Tarea completada; la respuesta no contiene la nota en la auditoría.',
    schema: taskCompletionResponseSchema,
  })
  async completeTask(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('taskId', ParseUUIDPipe) taskId: string,
    @Body(new ZodValidationPipe(completeRequestTaskInputSchema)) body: { note: string },
    @Req() request: AuthenticatedRequest,
  ) {
    return {
      data: await this.requestsService.completeTask(id, taskId, body.note, request.user.sub),
    };
  }
}
