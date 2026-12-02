import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Optional,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiExtraModels,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import {
  AccessPermissionKey,
  CreateSubscriberNoteSchema,
  SUBSCRIBER_NOTE_BODY_MAX_LENGTH,
  type CreateSubscriberNote,
  type SubscriberNote,
  type SubscriberNoteListResponse,
} from '@iwana/shared';
import { CurrentUser } from '../../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../../auth/guards/roles.guard';
import { JwtPayload } from '../../../auth/interfaces/jwt-payload.interface';
import { Permissions } from '../../../access-control/decorators/permissions.decorator';
import { ReadScopePermissions } from '../../../access-control/decorators/read-scope-permissions.decorator';
import { RequestPermissions } from '../../../access-control/decorators/request-permissions.decorator';
import { PermissionsGuard } from '../../../access-control/guards/permissions.guard';
import { SkipAudit } from '../../../audit/decorators/skip-audit.decorator';
import { ZodBodyValidationPipe } from '../../pipes/zod-body-validation.pipe';
import { CrmListLimitPipe, CrmListPagePipe } from '../../pipes/crm-list-pagination.pipe';
import { ListMetaDto } from '../../../../common/pagination/list-meta.dto';
import { GuardBlockedTitular } from '../guards/guard-blocked-titular.decorator';
import { SubscriberNotesService, subscriberNotesNotFound } from './subscriber-notes.service';
import { AssignedSubscriberScope } from '../access/subscriber-assigned-scope.interceptor';
import { SubscriberAccessMonitor } from '../access/subscriber-access-monitor.service';
import { AudienceGuard } from '../../../auth/guards/audience.guard';
import { TenantAudience } from '../../../auth/decorators/audience.decorator';

const SUBSCRIBER_NOTE_OPENAPI_SCHEMA: SchemaObject = {
  type: 'object',
  title: 'SubscriberNote',
  required: ['id', 'subscriberId', 'body', 'createdBy', 'createdAt'],
  properties: {
    id: { type: 'string', format: 'uuid' },
    subscriberId: { type: 'string', format: 'uuid' },
    body: { type: 'string', minLength: 1, maxLength: SUBSCRIBER_NOTE_BODY_MAX_LENGTH },
    createdBy: { type: 'string', format: 'uuid' },
    createdAt: { type: 'string', format: 'date-time' },
  },
};

/**
 * Notas manuales del suscriptor (MOD05 ficha estilo UISP, D3).
 * No se editan ni se borran: solo GET y POST.
 */
@ApiTags('subscribers')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, AudienceGuard, RolesGuard, PermissionsGuard)
@Controller('crm/subscribers/:subscriberId/notes')
@TenantAudience()
export class SubscriberNotesController {
  constructor(
    private readonly notesService: SubscriberNotesService,
    // Aviso detectivo de SR-13; sin él no hay aviso, nunca bloqueo.
    @Optional() private readonly accessMonitor?: SubscriberAccessMonitor,
  ) {}

  @Get()
  // Sin techo de roles (ADR-120 ola 1): decide `notes.read` o `notes.read_assigned`; el tipo de token lo fija AudienceGuard.
  @ReadScopePermissions({
    all: AccessPermissionKey.CRM_SUBSCRIBERS_NOTES_READ,
    assigned: AccessPermissionKey.CRM_SUBSCRIBERS_NOTES_READ_ASSIGNED,
  })
  @AssignedSubscriberScope({
    param: 'subscriberId',
    notFound: () => subscriberNotesNotFound(),
    resource: 'SubscriberNote',
  })
  @ApiOperation({ summary: 'Listar las notas manuales del suscriptor (más reciente primero)' })
  @ApiExtraModels(ListMetaDto)
  @ApiQuery({ name: 'page', required: false, type: Number, minimum: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, minimum: 1, maximum: 100 })
  @ApiResponse({
    status: 200,
    description: 'Página de notas.',
    schema: {
      type: 'object',
      required: ['data', 'meta'],
      properties: {
        data: { type: 'array', items: SUBSCRIBER_NOTE_OPENAPI_SCHEMA },
        meta: { $ref: getSchemaPath(ListMetaDto) },
      },
    },
  })
  @ApiResponse({ status: 400, description: 'Parámetros de paginación inválidos (page o limit).' })
  @ApiResponse({ status: 401, description: 'Token inválido o expirado.' })
  @ApiResponse({
    status: 403,
    description: 'Sin permiso, o `BLOCKED_DATA_READ_FORBIDDEN`: titular con datos bloqueados.',
  })
  @ApiResponse({
    status: 404,
    description:
      'Suscriptor no encontrado, o sin asignación con crm.subscribers.notes.read_assigned (misma respuesta).',
  })
  async list(
    @Param('subscriberId', ParseUUIDPipe) subscriberId: string,
    @CurrentUser() user: JwtPayload,
    @RequestPermissions() permissions: readonly string[] | undefined,
    @Query('page', CrmListPagePipe) page?: number,
    @Query('limit', CrmListLimitPipe) limit?: number,
  ): Promise<SubscriberNoteListResponse> {
    const notes = await this.notesService.list(
      subscriberId,
      { id: user.sub, role: user.role },
      { ...(page !== undefined ? { page } : {}), ...(limit !== undefined ? { limit } : {}) },
      permissions ?? [],
    );
    // SR-13: las notas cuentan como lectura del suscriptor; nunca bloquea.
    await this.accessMonitor?.recordAccess(user.sub, subscriberId);
    return notes;
  }

  @Post()
  @GuardBlockedTitular('params.subscriberId')
  @Permissions(AccessPermissionKey.CRM_SUBSCRIBERS_ANNOTATE)
  // Auditoría manual en la transacción del servicio, sin el texto de la nota.
  @SkipAudit()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Registrar una nota manual del suscriptor (no editable)' })
  @ApiBody({
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['body'],
      properties: {
        body: { type: 'string', minLength: 1, maxLength: SUBSCRIBER_NOTE_BODY_MAX_LENGTH },
      },
    },
  })
  @ApiResponse({
    status: 201,
    description: 'Nota creada.',
    schema: {
      type: 'object',
      required: ['data'],
      properties: { data: SUBSCRIBER_NOTE_OPENAPI_SCHEMA },
    },
  })
  @ApiResponse({
    status: 400,
    description:
      '`VALIDATION_ERROR`: nota vacía, de más de 2000 caracteres o con campos no admitidos.',
  })
  @ApiResponse({ status: 401, description: 'Token inválido o expirado.' })
  @ApiResponse({ status: 403, description: 'Sin crm.subscribers.annotate.' })
  @ApiResponse({ status: 404, description: 'Suscriptor no encontrado.' })
  @ApiResponse({
    status: 409,
    description:
      '`PRIVACY_TITULAR_ANONYMIZED` (titular anonimizado) o `PRIVACY_DATA_BLOCKED` (datos bloqueados).',
  })
  async create(
    @Param('subscriberId', ParseUUIDPipe) subscriberId: string,
    @Body(new ZodBodyValidationPipe(CreateSubscriberNoteSchema)) dto: CreateSubscriberNote,
    @CurrentUser() user: JwtPayload,
  ): Promise<{ data: SubscriberNote }> {
    return { data: await this.notesService.create(subscriberId, dto.body, user.sub) };
  }
}
