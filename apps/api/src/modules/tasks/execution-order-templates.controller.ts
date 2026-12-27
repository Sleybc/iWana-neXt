import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Ip,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  AccessPermissionKey,
  CreateExecutionOrderTemplateSchema,
  CreateExecutionOrderTemplateVersionSchema,
  ListExecutionOrderTemplatesQuerySchema,
  PublishExecutionOrderTemplateSchema,
  WfmWorkType,
  type ListExecutionOrderTemplatesQuery,
  type PublishExecutionOrderTemplateInput,
} from '@iwana/shared';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { SkipAudit } from '../audit/decorators/skip-audit.decorator';
import {
  CREATE_TEMPLATE_OPENAPI,
  CREATE_TEMPLATE_VERSION_OPENAPI,
  PUBLISHED_TEMPLATE_OPENAPI,
  PUBLISH_TEMPLATE_OPENAPI,
  TEMPLATES_IN_USE_OPENAPI,
} from './execution-order-template.openapi';
import { ExecutionOrderTemplatePublicationService } from './services/execution-order-template-publication.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Permissions } from '../access-control/decorators/permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { PermissionsGuard } from '../access-control/guards/permissions.guard';
import { SkipThrottle } from '@nestjs/throttler';
import { TenantAwareThrottlerGuard } from './guards/tenant-aware-throttler.guard';
import { ExecutionOrderResponseHeadersInterceptor } from './interceptors/execution-order-response-headers.interceptor';
import { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import {
  ExecutionOrderTemplatesService,
  CreateTemplateInput,
  CreateVersionInput,
} from './services/execution-order-templates.service';
import { AudienceGuard } from '../auth/guards/audience.guard';
import { TenantAudience } from '../auth/decorators/audience.decorator';
import { documentRoutePermissions } from '../access-control/decorators/document-route-permissions';

@ApiTags('tasks-execution-orders')
// Misma razón que en `execution-orders.controller.ts`: la autoridad de cuota
// de las rutas operativas es `TenantAwareThrottlerGuard`, no el global.
// El nombre importa: `ThrottlerModule.forRoot` declara el throttler como
// `global`, y el guard busca el metadato `THROTTLER:SKIP` + ese nombre. Un
// `@SkipThrottle()` sin argumentos marca `default` y NO surtiría efecto.
@SkipThrottle({ global: true })
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, AudienceGuard, TenantAwareThrottlerGuard, RolesGuard, PermissionsGuard)
@UseInterceptors(ExecutionOrderResponseHeadersInterceptor)
@Controller('tasks/execution-order-templates')
@TenantAudience()
export class ExecutionOrderTemplatesController {
  constructor(
    private readonly templatesService: ExecutionOrderTemplatesService,
    private readonly publicationService: ExecutionOrderTemplatePublicationService,
  ) {}

  @Get()
  @Permissions(AccessPermissionKey.OPERATIONS_EXECUTION_ORDER_TEMPLATES_READ)
  @ApiOperation({ summary: 'Listar plantillas de ejecución' })
  @ApiQuery({ name: 'workType', required: false, enum: WfmWorkType })
  @ApiQuery({ name: 'status', required: false, enum: ['DRAFT', 'PUBLISHED', 'RETIRED'] })
  async list(
    @Query(new ZodValidationPipe(ListExecutionOrderTemplatesQuerySchema))
    query: ListExecutionOrderTemplatesQuery,
  ) {
    const filters: { workType?: WfmWorkType; status?: 'DRAFT' | 'PUBLISHED' | 'RETIRED' } = {};
    if (query.workType) filters.workType = query.workType;
    if (query.status) filters.status = query.status;
    const templates = await this.templatesService.listTemplates(filters);
    return { data: templates.map((t) => this.mapTemplate(t)), meta: this.emptyMeta() };
  }

  @Get('in-use')
  @Permissions(AccessPermissionKey.OPERATIONS_EXECUTION_ORDER_TEMPLATES_READ)
  @ApiOperation({ summary: 'Ver la plantilla en uso de cada tipo de trabajo' })
  @ApiOkResponse({ schema: TEMPLATES_IN_USE_OPENAPI })
  @ApiResponse({ status: HttpStatus.FORBIDDEN, description: 'Sin el permiso de consulta.' })
  async listInUse() {
    return { data: await this.publicationService.listInUse() };
  }

  @Post('publications')
  @Permissions(AccessPermissionKey.OPERATIONS_EXECUTION_ORDER_TEMPLATES_MANAGE)
  @SkipAudit()
  @ApiOperation({
    summary: 'Publicar los cambios de la plantilla de un tipo de trabajo',
    description:
      'Crea la versión y la publica. Material, aceptación, servicio certificado, datos y ' +
      'mediciones se copian de la versión en uso.',
  })
  @ApiBody({ schema: PUBLISH_TEMPLATE_OPENAPI })
  @ApiResponse({ status: HttpStatus.CREATED, schema: PUBLISHED_TEMPLATE_OPENAPI })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'VALIDATION_ERROR o EXECUTION_ORDER_TEMPLATE_INVALID.',
  })
  @ApiResponse({ status: HttpStatus.FORBIDDEN, description: 'Sin el permiso de cambio.' })
  @ApiResponse({ status: HttpStatus.CONFLICT, description: 'EXECUTION_ORDER_TEMPLATE_CHANGED.' })
  publishTemplate(
    @Body(new ZodValidationPipe(PublishExecutionOrderTemplateSchema))
    body: PublishExecutionOrderTemplateInput,
    @CurrentUser() actor: JwtPayload,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.publicationService.publish(body, this.auditActor(actor, ip, userAgent));
  }

  @Post()
  @Permissions(AccessPermissionKey.OPERATIONS_EXECUTION_ORDER_TEMPLATES_MANAGE)
  @ApiOperation({ summary: 'Crear plantilla de ejecución (borrador)' })
  @ApiBody({ schema: CREATE_TEMPLATE_OPENAPI })
  async create(
    @Body(new ZodValidationPipe(CreateExecutionOrderTemplateSchema)) body: CreateTemplateInput,
    @CurrentUser() _actor: JwtPayload,
  ) {
    const template = await this.templatesService.createTemplate(body);
    return this.mapTemplate(template);
  }

  @Get(':templateId/versions')
  @Permissions(AccessPermissionKey.OPERATIONS_EXECUTION_ORDER_TEMPLATES_READ)
  @ApiOperation({ summary: 'Listar versiones de una plantilla' })
  async listVersions(@Param('templateId', ParseUUIDPipe) templateId: string) {
    const versions = await this.templatesService.listVersions(templateId);
    return { data: versions.map((v) => this.mapVersion(v)), meta: this.emptyMeta() };
  }

  @Post(':templateId/versions')
  @Permissions(AccessPermissionKey.OPERATIONS_EXECUTION_ORDER_TEMPLATES_MANAGE)
  @ApiOperation({ summary: 'Crear nueva versión de plantilla (borrador)' })
  @ApiBody({ schema: CREATE_TEMPLATE_VERSION_OPENAPI })
  async createVersion(
    @Param('templateId', ParseUUIDPipe) templateId: string,
    @Body(new ZodValidationPipe(CreateExecutionOrderTemplateVersionSchema))
    body: CreateVersionInput,
    @CurrentUser() _actor: JwtPayload,
  ) {
    const version = await this.templatesService.createVersion(templateId, body);
    return this.mapVersion(version);
  }

  @Post('/versions/:versionId/publish')
  @Permissions(AccessPermissionKey.OPERATIONS_EXECUTION_ORDER_TEMPLATES_MANAGE)
  @HttpCode(HttpStatus.OK)
  @SkipAudit()
  @ApiOperation({ summary: 'Publicar versión de plantilla' })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description:
      'EXECUTION_ORDER_TEMPLATE_INVALID o EXECUTION_ORDER_TEMPLATE_REQUIREMENTS_REMOVED.',
  })
  async publish(
    @Param('versionId', ParseUUIDPipe) versionId: string,
    @CurrentUser() actor: JwtPayload,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    const version = await this.publicationService.publishVersion(
      versionId,
      this.auditActor(actor, ip, userAgent),
    );
    return this.mapVersion(version);
  }

  @Post('/versions/:versionId/retire')
  @Permissions(AccessPermissionKey.OPERATIONS_EXECUTION_ORDER_TEMPLATES_MANAGE)
  @HttpCode(HttpStatus.OK)
  @SkipAudit()
  @ApiOperation({ summary: 'Retirar versión de plantilla' })
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description: 'EXECUTION_ORDER_TEMPLATE_REQUIRED_IN_USE.',
  })
  async retire(
    @Param('versionId', ParseUUIDPipe) versionId: string,
    @CurrentUser() actor: JwtPayload,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    const version = await this.publicationService.retireVersion(
      versionId,
      this.auditActor(actor, ip, userAgent),
    );
    return this.mapVersion(version);
  }

  // ═══════════════════════════════════════════════════════════════════
  // Mappers
  // ═══════════════════════════════════════════════════════════════════

  private auditActor(actor: JwtPayload, ip: string, userAgent: string | undefined) {
    return { userId: actor.sub, ipAddress: ip, userAgent: userAgent?.slice(0, 512) ?? null };
  }

  private mapTemplate(t: any) {
    return {
      id: t.id,
      key: t.key,
      label: t.label,
      workType: t.workType,
      status: t.status,
      createdAt: this.dateOrString(t.createdAt),
      updatedAt: this.dateOrString(t.updatedAt),
    };
  }

  private mapVersion(v: any) {
    const requirements = (v.requirements ?? []).map((r: any) => ({
      key: r.key,
      label: r.label,
      required: r.required,
      kind: r.kind,
      ...(r.config ?? {}),
    }));

    return {
      id: v.id,
      templateId: v.templateId,
      key: v.templateKey,
      version: v.version,
      label: v.label,
      status: v.status,
      effectiveFrom: this.dateOrString(v.effectiveFrom),
      requirements,
      reasonCatalogs: v.reasonCatalogs ?? [],
      publishedAt: this.dateOrString(v.publishedAt),
      retiredAt: this.dateOrString(v.retiredAt),
    };
  }

  private dateOrString(value: Date | string | null | undefined): string | undefined {
    if (value == null) return undefined;
    if (value instanceof Date) return value.toISOString();
    return String(value);
  }

  private emptyMeta() {
    return {
      nextCursor: null,
      total: 0,
      totalIsEstimate: false,
      page: 1,
      limit: 25,
      totalPages: 1,
      hasMore: false,
      mode: 'page' as const,
      capabilities: { randomAccess: true, sortableFields: [] },
      sort: null,
    };
  }
}

documentRoutePermissions(ExecutionOrderTemplatesController);
