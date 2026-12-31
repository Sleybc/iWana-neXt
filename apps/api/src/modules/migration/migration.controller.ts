import {
  applyDecorators,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { memoryStorage } from 'multer';
import { TenantContext } from '@iwana/db';
import {
  AccessPermissionKey,
  MIGRATION_IMPORT_LIMITS,
  MIGRATION_MAPPING_KINDS,
  MigrationBatchListQuerySchema,
  MigrationMappingCreateSchema,
  MigrationMappingListQuerySchema,
  MigrationMappingUpdateSchema,
  MigrationPurgePostponeSchema,
  type MigrationBatchListQuery,
  type MigrationMappingCreate,
  type MigrationMappingListQuery,
  type MigrationMappingUpdate,
  type MigrationPurgePostpone,
} from '@iwana/shared';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { resolveRouteRateLimit } from '../../common/rate-limit-env';
import { Permissions } from '../access-control/decorators/permissions.decorator';
import {
  PermissionsGuard,
  type RequestWithEffectivePermissions,
} from '../access-control/guards/permissions.guard';
import { SkipAudit } from '../audit/decorators/skip-audit.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import { MigrationBatchesService, type MigrationTenantScope } from './migration-batches.service';
import { MigrationMappingsService } from './migration-mappings.service';
import { MigrationPromotionService } from './migration-promotion.service';
import { MigrationPurgeService } from './migration-purge.service';
import { MigrationRevertService } from './migration-revert.service';
import type { MigrationLookupActor } from './migration-titular-disclosure';
import { MigrationUploadSizeInterceptor } from './migration-upload-size.interceptor';
import {
  MIGRATION_AUTHORS_REFRESH_RESULT_OPENAPI,
  MIGRATION_BATCH_REPORT_OPENAPI,
  MIGRATION_BATCH_SUMMARY_OPENAPI,
  MIGRATION_MAPPING_CREATE_OPENAPI,
  MIGRATION_MAPPING_OPENAPI,
  MIGRATION_MAPPING_UPDATE_OPENAPI,
  MIGRATION_PENDING_VALUE_OPENAPI,
  MIGRATION_PROMOTE_ACCEPTED_OPENAPI,
  MIGRATION_PURGE_POSTPONE_OPENAPI,
  MIGRATION_RECONCILIATION_OPENAPI,
  MIGRATION_REVERT_RESULT_OPENAPI,
  envelope,
  listEnvelope,
} from './migration-openapi.schemas';
import { AudienceGuard } from '../auth/guards/audience.guard';
import { TenantAudience } from '../auth/decorators/audience.decorator';

/** El tenant sale del contexto verificado por el middleware (JWT), nunca del input. */
function scope(): MigrationTenantScope {
  const ctx = TenantContext.getOrThrow();
  return { tenantId: ctx.tenantId, schemaName: ctx.schemaName };
}

/**
 * Errores de crear o editar una equivalencia `TITULAR`, que es una búsqueda por identificador
 * (SR2-07): 403 sin `crm.subscribers.lookup`, 429 con el contador de SR-12 agotado y 503 sin el
 * limitador.
 */
const titularLookupResponses = () =>
  applyDecorators(
    ApiForbiddenResponse({
      description:
        'Se requiere migration.clients.import.manage; una equivalencia TITULAR exige además crm.subscribers.lookup.',
    }),
    ApiTooManyRequestsResponse({
      description:
        'SUBSCRIBER_LOOKUP_RATE_LIMITED: contador horario de búsquedas por identificador agotado (equivalencia TITULAR); trae retryAfterSeconds.',
    }),
    ApiServiceUnavailableResponse({
      description:
        'RATE_LIMIT_STORE_UNAVAILABLE: el contador de búsquedas por identificador no responde (equivalencia TITULAR).',
    }),
  );

/** Actor de la revelación, con su categoría para la auditoría (SR2-07). */
function lookupActor(user: JwtPayload): MigrationLookupActor {
  return { id: user.sub, role: user.role };
}

/** Revelar el suscriptor de un titular es una búsqueda por identificador (SR2-07). */
function canLookup(request: RequestWithEffectivePermissions): boolean {
  return (
    request.effectivePermissions?.includes(AccessPermissionKey.CRM_SUBSCRIBERS_LOOKUP) ?? false
  );
}

/**
 * Importación desde UISP — lotes y simulación (ADR-110 D1, D9; spec §3.3). Exige
 * `migration.clients.import.manage` (ADR-120 ola 2, D-3). La auditoría se escribe en la
 * transacción del servicio.
 */
@ApiTags('migration')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, AudienceGuard, PermissionsGuard)
@Permissions(AccessPermissionKey.MIGRATION_CLIENTS_IMPORT_MANAGE)
@SkipAudit()
@ApiUnauthorizedResponse({ description: 'La sesión no es válida.' })
@ApiForbiddenResponse({ description: 'Se requiere migration.clients.import.manage.' })
@Controller('migration/batches')
@TenantAudience()
export class MigrationBatchesController {
  constructor(
    private readonly batches: MigrationBatchesService,
    private readonly promotion: MigrationPromotionService,
    private readonly reversion: MigrationRevertService,
    private readonly purge: MigrationPurgeService,
  ) {}

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  @Throttle({ global: { ttl: 60_000, limit: resolveRouteRateLimit(10) } })
  @UseInterceptors(
    // Antes de multer: acota el cuerpo sin leerlo (D2).
    MigrationUploadSizeInterceptor,
    FilesInterceptor('files', MIGRATION_IMPORT_LIMITS.maxZipsPerBatch, {
      storage: memoryStorage(),
      limits: {
        fileSize: MIGRATION_IMPORT_LIMITS.maxZipBytes,
        files: MIGRATION_IMPORT_LIMITS.maxZipsPerBatch,
        fields: 0,
      },
    }),
  )
  @ApiOperation({ summary: 'Crear un lote de importación con uno o varios ZIP de cliente de UISP' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['files'],
      additionalProperties: false,
      properties: {
        files: {
          type: 'array',
          maxItems: MIGRATION_IMPORT_LIMITS.maxZipsPerBatch,
          items: { type: 'string', format: 'binary' },
        },
      },
    },
  })
  @ApiResponse({
    status: HttpStatus.PAYLOAD_TOO_LARGE,
    description: 'MIGRATION_BATCH_TOO_LARGE: el cuerpo declara más que el tope del lote.',
  })
  @ApiResponse({
    status: HttpStatus.ACCEPTED,
    description: 'Lote creado; la simulación corre en segundo plano.',
    schema: envelope(MIGRATION_BATCH_SUMMARY_OPENAPI),
  })
  @ApiBadRequestResponse({
    description: 'Sin archivos, tipo o tamaño no permitido o ZIP rechazado.',
  })
  @ApiServiceUnavailableResponse({ description: 'No se pudo encolar la simulación.' })
  async create(
    @CurrentUser() user: JwtPayload,
    @UploadedFiles() files: Express.Multer.File[] | undefined,
  ) {
    return { data: await this.batches.createBatch(scope(), files, user.sub) };
  }

  @Get()
  @ApiOperation({ summary: 'Listar lotes de importación' })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({
    name: 'purgeWithinDays',
    required: false,
    schema: { type: 'integer', minimum: 1, maximum: 30 },
    description:
      'Solo lotes sin purgar cuyo purgeAfter cae dentro de N días (o ya venció), el más próximo primero.',
  })
  @ApiOkResponse({ schema: listEnvelope(MIGRATION_BATCH_SUMMARY_OPENAPI) })
  async list(
    @Query(new ZodValidationPipe(MigrationBatchListQuerySchema)) query: MigrationBatchListQuery,
  ) {
    const { data, total } = await this.batches.list(
      scope(),
      query.page,
      query.limit,
      query.purgeWithinDays,
    );
    return {
      data,
      meta: {
        total,
        page: query.page,
        limit: query.limit,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Informe de simulación del lote por entidad y motivo (sin datos personales)',
  })
  @ApiOkResponse({ schema: envelope(MIGRATION_BATCH_REPORT_OPENAPI) })
  @ApiNotFoundResponse({ description: 'El lote no existe.' })
  async get(@Param('id', new ParseUUIDPipe()) id: string) {
    return { data: await this.batches.getReport(scope(), id) };
  }

  @Post(':id/promote')
  @HttpCode(HttpStatus.ACCEPTED)
  @Throttle({ global: { ttl: 60_000, limit: resolveRouteRateLimit(10) } })
  @ApiOperation({
    summary: 'Promover el lote simulado (idempotente por external_id); concilia al terminar',
  })
  @ApiResponse({
    status: HttpStatus.ACCEPTED,
    description: 'Lote en CARGADO; la promoción y la conciliación corren en segundo plano.',
    schema: envelope(MIGRATION_PROMOTE_ACCEPTED_OPENAPI),
  })
  @ApiNotFoundResponse({ description: 'El lote no existe.' })
  @ApiConflictResponse({
    description:
      'MIGRATION_BATCH_NOT_PROMOTABLE, MIGRATION_BATCH_PURGED o MIGRATION_BATCH_ERASURE_PENDING (un titular del lote fue suprimido).',
  })
  @ApiServiceUnavailableResponse({ description: 'No se pudo encolar la promoción.' })
  async promote(@CurrentUser() user: JwtPayload, @Param('id', new ParseUUIDPipe()) id: string) {
    return { data: await this.promotion.requestPromotion(scope(), id, user.sub) };
  }

  @Post(':id/reconcile')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Conciliar por titular: facturado, pagado y saldo de iWana contra UISP (D6)',
  })
  @ApiOkResponse({ schema: envelope(MIGRATION_RECONCILIATION_OPENAPI) })
  @ApiNotFoundResponse({ description: 'El lote no existe.' })
  @ApiConflictResponse({
    description: 'MIGRATION_BATCH_NOT_RECONCILABLE o MIGRATION_BATCH_PURGED.',
  })
  async reconcile(@CurrentUser() user: JwtPayload, @Param('id', new ParseUUIDPipe()) id: string) {
    return { data: await this.promotion.reconcile(scope(), id, user.sub) };
  }

  @Post(':id/refresh-authors')
  @HttpCode(HttpStatus.OK)
  @Throttle({ global: { ttl: 60_000, limit: resolveRouteRateLimit(10) } })
  @ApiOperation({
    summary:
      'Actualizar autores: re-atribuye tickets, comentarios y pagos importados por la equivalencia USUARIO',
    description:
      'Solo cambia lo que sigue a nombre de quien importó; lo cambiado después se respeta y se cuenta. Idempotente.',
  })
  @ApiOkResponse({ schema: envelope(MIGRATION_AUTHORS_REFRESH_RESULT_OPENAPI) })
  @ApiNotFoundResponse({ description: 'El lote no existe.' })
  @ApiConflictResponse({
    description:
      'MIGRATION_BATCH_NOT_RECONCILABLE (no está PROMOVIDO ni CONCILIADO) o MIGRATION_BATCH_PURGED (intermedias purgadas).',
  })
  async refreshAuthors(
    @CurrentUser() user: JwtPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return { data: await this.promotion.refreshAuthors(scope(), id, user.sub) };
  }

  @Post(':id/revert')
  // Revertir borra suscriptores importados: exige además su clave de borrado (SR2-08).
  @Permissions(
    AccessPermissionKey.MIGRATION_CLIENTS_IMPORT_MANAGE,
    AccessPermissionKey.CRM_SUBSCRIBERS_DELETE,
  )
  @ApiForbiddenResponse({
    description: 'Se requieren migration.clients.import.manage y crm.subscribers.delete.',
  })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Revertir el lote en orden inverso; se bloquea si algo posterior lo referencia (D7)',
  })
  @ApiOkResponse({ schema: envelope(MIGRATION_REVERT_RESULT_OPENAPI) })
  @ApiNotFoundResponse({ description: 'El lote no existe.' })
  @ApiConflictResponse({
    description:
      'MIGRATION_BATCH_NOT_REVERTIBLE o MIGRATION_REVERT_BLOCKED (details.blockers: motivo y cantidad).',
  })
  async revert(@CurrentUser() user: JwtPayload, @Param('id', new ParseUUIDPipe()) id: string) {
    return { data: await this.reversion.revert(scope(), id, user.sub) };
  }

  @Post(':id/purge-files')
  @HttpCode(HttpStatus.OK)
  @Throttle({ global: { ttl: 60_000, limit: resolveRouteRateLimit(10) } })
  @ApiOperation({
    summary: 'Borrar ya los archivos de un lote importado, sin esperar a su fecha (D10)',
    description:
      'Borra los ZIP cifrados y las intermedias. Conserva el lote, su informe y lo importado. No se puede deshacer.',
  })
  @ApiOkResponse({ schema: envelope(MIGRATION_BATCH_SUMMARY_OPENAPI) })
  @ApiNotFoundResponse({ description: 'El lote no existe.' })
  @ApiConflictResponse({
    description:
      'MIGRATION_BATCH_FILES_NOT_PURGEABLE (no está PROMOVIDO ni CONCILIADO, o sus archivos no se pueden identificar), MIGRATION_BATCH_PURGED o MIGRATION_BATCH_BUSY (otra operación en curso o el almacenamiento no respondió; reintentar).',
  })
  async purgeFiles(@CurrentUser() user: JwtPayload, @Param('id', new ParseUUIDPipe()) id: string) {
    return { data: await this.purge.purgeFiles(scope(), id, user.sub) };
  }

  @Post(':id/postpone-purge')
  @HttpCode(HttpStatus.OK)
  @Throttle({ global: { ttl: 60_000, limit: resolveRouteRateLimit(10) } })
  @ApiOperation({
    summary: 'Aplazar el borrado automático de los archivos del lote, con motivo (D10)',
    description:
      'Suma los días a purgeAfter, o a hoy si ya venció. Se puede repetir hasta 90 días desde createdAt.',
  })
  @ApiBody({ schema: MIGRATION_PURGE_POSTPONE_OPENAPI })
  @ApiOkResponse({ schema: envelope(MIGRATION_BATCH_SUMMARY_OPENAPI) })
  @ApiBadRequestResponse({ description: 'Días o motivo fuera de la lista.' })
  @ApiNotFoundResponse({ description: 'El lote no existe.' })
  @ApiConflictResponse({
    description:
      'MIGRATION_BATCH_PURGED, MIGRATION_BATCH_ERASURE_PENDING (un titular del lote fue suprimido), MIGRATION_BATCH_FILES_NOT_PURGEABLE (los datos del lote no se pueden leer), MIGRATION_BATCH_POSTPONE_LIMIT (pasaría de 90 días desde createdAt; no cambia nada) o MIGRATION_BATCH_BUSY (otra operación en curso; reintentar).',
  })
  async postponePurge(
    @CurrentUser() user: JwtPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(MigrationPurgePostponeSchema)) body: MigrationPurgePostpone,
  ) {
    return { data: await this.purge.postponePurge(scope(), id, body, user.sub) };
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Eliminar un lote simulado o revertido con sus archivos e intermedias (D16)',
  })
  @ApiNoContentResponse({ description: 'Lote eliminado.' })
  @ApiNotFoundResponse({ description: 'El lote no existe.' })
  @ApiConflictResponse({
    description:
      'MIGRATION_BATCH_NOT_DELETABLE: el lote está cargado, promovido o conciliado (revertir primero), su simulación sigue en curso o sus archivos no se pueden identificar. MIGRATION_BATCH_BUSY: el almacenamiento no respondió; reintentar.',
  })
  async remove(
    @CurrentUser() user: JwtPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<void> {
    await this.batches.deleteBatch(scope(), id, user.sub);
  }

  @Get(':id/pending-mappings')
  @ApiOperation({ summary: 'Valores del lote que siguen sin equivalencia' })
  @ApiOkResponse({
    description:
      'candidateRef y titularSummary de un TITULAR salen solo con crm.subscribers.lookup y contador disponible; si no, el pendiente trae candidateWithheld (no responde 403, 429 ni 503).',
    schema: {
      type: 'object',
      required: ['data'],
      properties: { data: { type: 'array', items: MIGRATION_PENDING_VALUE_OPENAPI } },
    },
  })
  @ApiNotFoundResponse({ description: 'El lote no existe.' })
  async pending(
    @CurrentUser() user: JwtPayload,
    @Req() request: RequestWithEffectivePermissions,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return {
      data: await this.batches.pendingMappings(scope(), id, lookupActor(user), canLookup(request)),
    };
  }
}

/** Equivalencias por tenant y tipo para la importación (ADR-110 D4). */
@ApiTags('migration')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, AudienceGuard, PermissionsGuard)
@Permissions(AccessPermissionKey.MIGRATION_CLIENTS_IMPORT_MANAGE)
@SkipAudit()
@ApiUnauthorizedResponse({ description: 'La sesión no es válida.' })
@ApiForbiddenResponse({ description: 'Se requiere migration.clients.import.manage.' })
@Controller('migration/mappings')
@TenantAudience()
export class MigrationMappingsController {
  constructor(private readonly mappings: MigrationMappingsService) {}

  @Get()
  @ApiOperation({ summary: 'Listar equivalencias' })
  @ApiQuery({ name: 'kind', required: false, enum: [...MIGRATION_MAPPING_KINDS] })
  @ApiOkResponse({
    description: 'Sin crm.subscribers.lookup, el targetRef de las equivalencias TITULAR sale null.',
    schema: {
      type: 'object',
      required: ['data'],
      properties: { data: { type: 'array', items: MIGRATION_MAPPING_OPENAPI } },
    },
  })
  async list(
    @Req() request: RequestWithEffectivePermissions,
    @Query(new ZodValidationPipe(MigrationMappingListQuerySchema)) query: MigrationMappingListQuery,
  ) {
    return { data: await this.mappings.list(scope(), canLookup(request), query.kind) };
  }

  @Post()
  @ApiOperation({ summary: 'Crear una equivalencia' })
  @ApiBody({ schema: MIGRATION_MAPPING_CREATE_OPENAPI })
  @ApiCreatedResponse({ schema: envelope(MIGRATION_MAPPING_OPENAPI) })
  @ApiBadRequestResponse({ description: 'Datos inválidos o destino incompatible con el tipo.' })
  @ApiConflictResponse({ description: 'Ya existe una equivalencia para ese valor.' })
  @titularLookupResponses()
  @ApiUnprocessableEntityResponse({
    description:
      'MIGRATION_TITULAR_TARGET_INVALID: el suscriptor no corresponde al cliente de UISP (equivalencia TITULAR).',
  })
  async create(
    @CurrentUser() user: JwtPayload,
    @Req() request: RequestWithEffectivePermissions,
    @Body(new ZodValidationPipe(MigrationMappingCreateSchema)) body: MigrationMappingCreate,
  ) {
    return {
      data: await this.mappings.create(scope(), body, lookupActor(user), canLookup(request)),
    };
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Cambiar la acción o el destino de una equivalencia' })
  @ApiBody({ schema: MIGRATION_MAPPING_UPDATE_OPENAPI })
  @ApiOkResponse({ schema: envelope(MIGRATION_MAPPING_OPENAPI) })
  @ApiNotFoundResponse({ description: 'La equivalencia no existe.' })
  @ApiBadRequestResponse({ description: 'Datos inválidos o destino incompatible con el tipo.' })
  @titularLookupResponses()
  @ApiUnprocessableEntityResponse({
    description:
      'MIGRATION_TITULAR_TARGET_INVALID: el suscriptor no corresponde al cliente de UISP (equivalencia TITULAR).',
  })
  async update(
    @CurrentUser() user: JwtPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() request: RequestWithEffectivePermissions,
    @Body(new ZodValidationPipe(MigrationMappingUpdateSchema)) body: MigrationMappingUpdate,
  ) {
    return {
      data: await this.mappings.update(scope(), id, body, lookupActor(user), canLookup(request)),
    };
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Eliminar una equivalencia' })
  @ApiNoContentResponse({ description: 'Equivalencia eliminada.' })
  @ApiNotFoundResponse({ description: 'La equivalencia no existe.' })
  async remove(
    @CurrentUser() user: JwtPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<void> {
    await this.mappings.remove(scope(), id, user.sub);
  }
}
