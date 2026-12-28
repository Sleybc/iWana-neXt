import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Request,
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
} from '@nestjs/swagger';
import { AccessPermissionKey, UserRole, type ListResponse } from '@iwana/shared';
import { ListMetaDto } from '../../common/pagination';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { CrmListLimitPipe, CrmListPagePipe } from '../crm/pipes/crm-list-pagination.pipe';
import { Permissions } from '../access-control/decorators/permissions.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { SiteScopedPermissions } from '../access-control/decorators/site-scoped-permissions.decorator';
import { PermissionsGuard } from '../access-control/guards/permissions.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import {
  CreateOrganizationSiteDto,
  ListOrganizationSitesQueryDto,
  replaceSiteAssignmentsSchema,
  replaceSiteBusinessHoursSchema,
  replaceSiteResponsibilitiesSchema,
  replaceCompanyBusinessHoursSchema,
  createBusinessHoursExceptionSchema,
  updateBusinessHoursExceptionSchema,
  ReplaceSiteAssignmentsDto,
  ReplaceSiteBusinessHoursDto,
  ReplaceSiteResponsibilitiesDto,
  ReplaceCompanyBusinessHoursDto,
  CreateBusinessHoursExceptionDto,
  UpdateBusinessHoursExceptionDto,
  UpdateOrganizationSiteDto,
} from './dto/organization-site.dto';
import {
  replaceCompanyBusinessHoursRequestSchema,
  replaceSiteBusinessHoursRequestSchema,
} from './organization.openapi';
import { OrganizationService } from './organization.service';
import type { OrganizationSiteSummary } from './ports/organization-site-read.port';
import { AudienceGuard } from '../auth/guards/audience.guard';
import { TenantAudience } from '../auth/decorators/audience.decorator';

type AuthenticatedRequest = {
  user: JwtPayload;
  ip: string;
  headers: Record<string, string | string[] | undefined>;
};

function getHeader(
  headers: Record<string, string | string[] | undefined>,
  key: string,
): string | undefined {
  const value = headers[key];
  return Array.isArray(value) ? value[0] : value;
}

function buildAuditContext(req: AuthenticatedRequest) {
  return {
    userId: req.user.sub,
    actorType: req.user.type,
    ipAddress: req.ip,
    userAgent: getHeader(req.headers, 'user-agent') ?? null,
    requestId: getHeader(req.headers, 'x-request-id') ?? null,
  };
}

@ApiTags('organization')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, AudienceGuard, RolesGuard, PermissionsGuard)
@Controller('organization')
@TenantAudience()
export class OrganizationController {
  constructor(private readonly organizationService: OrganizationService) {}

  @Get('sites')
  @Permissions(AccessPermissionKey.ORGANIZATION_SITES_READ)
  @ApiOperation({ summary: 'Listar sedes organizacionales del tenant' })
  @ApiExtraModels(ListOrganizationSitesQueryDto, ListMetaDto)
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1, minimum: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 20, maximum: 100 })
  @ApiResponse({ status: 200, description: 'Listado de sedes disponible.' })
  async findAll(
    @Query('page', CrmListPagePipe) page?: number,
    @Query('limit', CrmListLimitPipe) limit?: number,
  ): Promise<ListResponse<OrganizationSiteSummary>> {
    return this.organizationService.findAll({
      ...(page !== undefined ? { page } : {}),
      ...(limit !== undefined ? { limit } : {}),
    });
  }

  @Post('sites')
  @Permissions(AccessPermissionKey.ORGANIZATION_SITES_MANAGE)
  @ApiOperation({ summary: 'Crear una sede organizacional tenant-aware' })
  @ApiResponse({ status: 201, description: 'Sede creada correctamente.' })
  async create(@Body() dto: CreateOrganizationSiteDto, @Request() req: AuthenticatedRequest) {
    const data = await this.organizationService.create(dto, buildAuditContext(req));

    return { data };
  }

  @Get('sites/:siteId')
  @Permissions(AccessPermissionKey.ORGANIZATION_SITES_READ)
  @SiteScopedPermissions({ from: 'params', key: 'siteId' })
  @ApiOperation({ summary: 'Obtener el detalle de una sede' })
  @ApiResponse({ status: 200, description: 'Detalle de la sede.' })
  async findOne(@Param('siteId', ParseUUIDPipe) siteId: string) {
    const data = await this.organizationService.findOne(siteId);
    return { data };
  }

  @Patch('sites/:siteId')
  @Permissions(AccessPermissionKey.ORGANIZATION_SITES_MANAGE)
  @SiteScopedPermissions({ from: 'params', key: 'siteId' })
  @ApiOperation({ summary: 'Actualizar datos básicos de una sede' })
  @ApiResponse({ status: 200, description: 'Sede actualizada correctamente.' })
  @ApiResponse({
    status: 409,
    description:
      '`SECTION_CHANGED`: otra persona cambió la sede después de cargarla. También: código de sede repetido o ya hay una sede primaria.',
  })
  @ApiResponse({
    status: 403,
    description:
      'ORGANIZATION_SITE_SCOPE_FIELD_FORBIDDEN: con acceso solo a esta sede no se cambia el código ni la sede primaria.',
  })
  @ApiResponse({
    status: 400,
    description: 'Datos inválidos o falta `expectedUpdatedAt`.',
  })
  async update(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Body() dto: UpdateOrganizationSiteDto,
    @Request() req: AuthenticatedRequest,
  ) {
    const data = await this.organizationService.update(siteId, dto, buildAuditContext(req));

    return { data };
  }

  @Delete('sites/:siteId')
  @Permissions(AccessPermissionKey.ORGANIZATION_SITES_MANAGE)
  @SiteScopedPermissions({ from: 'params', key: 'siteId' })
  @ApiOperation({ summary: 'Dar de baja lógica a una sede organizacional' })
  @ApiResponse({ status: 200, description: 'Sede dada de baja correctamente.' })
  async remove(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Request() req: AuthenticatedRequest,
  ) {
    await this.organizationService.remove(siteId, buildAuditContext(req));

    return { message: 'Sede eliminada' };
  }

  @Put('sites/:siteId/business-hours')
  @Permissions(AccessPermissionKey.ORGANIZATION_HOURS_MANAGE)
  @SiteScopedPermissions({ from: 'params', key: 'siteId' })
  @ApiOperation({ summary: 'Reemplazar el horario institucional de una sede' })
  @ApiBody({ schema: replaceSiteBusinessHoursRequestSchema })
  @ApiResponse({ status: 200, description: 'Horario actualizado.' })
  @ApiResponse({
    status: 409,
    description: '`SECTION_CHANGED`: otra persona cambió este horario después de cargarlo.',
  })
  @ApiResponse({
    status: 400,
    description: 'Datos inválidos o falta `expectedBusinessHours`.',
  })
  async replaceBusinessHours(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Body(new ZodValidationPipe(replaceSiteBusinessHoursSchema)) dto: ReplaceSiteBusinessHoursDto,
    @Request() req: AuthenticatedRequest,
  ) {
    const data = await this.organizationService.replaceBusinessHours(
      siteId,
      dto,
      buildAuditContext(req),
    );

    return { data };
  }

  @Put('sites/:siteId/assignments')
  @Roles(UserRole.ADMIN)
  @Permissions(AccessPermissionKey.ORGANIZATION_ASSIGNMENTS_MANAGE)
  @SiteScopedPermissions({ from: 'params', key: 'siteId' })
  @ApiOperation({ summary: 'Reemplazar asignaciones activas de usuarios para una sede' })
  @ApiResponse({ status: 200, description: 'Asignaciones actualizadas.' })
  @ApiResponse({
    status: 400,
    description: 'Algún usuario no es interno activo de la empresa (`SITE_ASSIGNEE_NOT_ELIGIBLE`).',
  })
  async replaceAssignments(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Body(new ZodValidationPipe(replaceSiteAssignmentsSchema)) dto: ReplaceSiteAssignmentsDto,
    @Request() req: AuthenticatedRequest,
  ) {
    const data = await this.organizationService.replaceAssignments(
      siteId,
      dto,
      buildAuditContext(req),
    );

    return { data };
  }

  @Put('sites/:siteId/responsibilities')
  @Roles(UserRole.ADMIN)
  @Permissions(AccessPermissionKey.ORGANIZATION_ASSIGNMENTS_MANAGE)
  @SiteScopedPermissions({ from: 'params', key: 'siteId' })
  @ApiOperation({ summary: 'Reemplazar responsables activos de una sede' })
  @ApiResponse({ status: 200, description: 'Responsables actualizados.' })
  async replaceResponsibilities(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Body(new ZodValidationPipe(replaceSiteResponsibilitiesSchema))
    dto: ReplaceSiteResponsibilitiesDto,
    @Request() req: AuthenticatedRequest,
  ) {
    const data = await this.organizationService.replaceResponsibilities(
      siteId,
      dto,
      buildAuditContext(req),
    );

    return { data };
  }

  // ─── Horario base empresa ────────────────────────────────────────────────────

  @Get('business-hours/company')
  @Permissions(AccessPermissionKey.ORGANIZATION_HOURS_MANAGE)
  @ApiOperation({ summary: 'Obtener horario base de atención y recaudo a nivel empresa' })
  @ApiResponse({ status: 200, description: 'Horario base de empresa.' })
  async getCompanyHours() {
    const data = await this.organizationService.getCompanyHours();
    return { data };
  }

  /**
   * F-23: quien solo tiene `organization.hours.manage` elige la sede del horario sin
   * `organization.sites.read`. Proyección mínima; la clave se evalúa a nivel de empresa, como
   * la del horario base, así que un rol de sede no llega aquí y nunca ve más sedes de las suyas.
   */
  @Get('business-hours/sites')
  @Permissions(AccessPermissionKey.ORGANIZATION_HOURS_MANAGE)
  @ApiOperation({ summary: 'Listar las sedes para elegir el horario (id, nombre y estado)' })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1, minimum: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 20, maximum: 100 })
  @ApiResponse({ status: 200, description: 'Sedes con `id`, `name` e `isActive`.' })
  async listHoursSiteOptions(
    @Query('page', CrmListPagePipe) page?: number,
    @Query('limit', CrmListLimitPipe) limit?: number,
  ): Promise<ListResponse<Pick<OrganizationSiteSummary, 'id' | 'name' | 'isActive'>>> {
    const { data, meta } = await this.organizationService.findAll({
      ...(page !== undefined ? { page } : {}),
      ...(limit !== undefined ? { limit } : {}),
    });
    return { data: data.map(({ id, name, isActive }) => ({ id, name, isActive })), meta };
  }

  /** F-23: detalle mínimo de la sede para el horario, con `hours.manage` de empresa y sin `sites.read`. */
  @Get('business-hours/sites/:id')
  @Permissions(AccessPermissionKey.ORGANIZATION_HOURS_MANAGE)
  @ApiOperation({ summary: 'Obtener el horario de una sede (id, nombre, estado y horario)' })
  @ApiResponse({
    status: 200,
    description: 'Sede con `id`, `name`, `isActive`, `businessHours` y `businessHoursMode`.',
  })
  async getHoursSite(@Param('id', ParseUUIDPipe) id: string) {
    const { name, isActive, businessHours, businessHoursMode } =
      await this.organizationService.findOne(id);
    return { data: { id, name, isActive, businessHours, businessHoursMode } };
  }

  @Put('business-hours/company')
  @Permissions(AccessPermissionKey.ORGANIZATION_HOURS_MANAGE)
  @ApiOperation({ summary: 'Reemplazar horario base de atención y recaudo a nivel empresa' })
  @ApiBody({ schema: replaceCompanyBusinessHoursRequestSchema })
  @ApiResponse({ status: 200, description: 'Horario base de empresa actualizado.' })
  @ApiResponse({
    status: 409,
    description: '`SECTION_CHANGED`: otra persona cambió este horario después de cargarlo.',
  })
  @ApiResponse({
    status: 400,
    description: 'Datos inválidos o falta `expectedBusinessHours`.',
  })
  async replaceCompanyHours(
    @Body(new ZodValidationPipe(replaceCompanyBusinessHoursSchema))
    dto: ReplaceCompanyBusinessHoursDto,
    @Request() req: AuthenticatedRequest,
  ) {
    const data = await this.organizationService.replaceCompanyHours(dto, buildAuditContext(req));
    return { data };
  }

  // ─── Override semanal de sede (reset a horario base) ─────────────────────────

  @Delete('sites/:siteId/business-hours')
  @Permissions(AccessPermissionKey.ORGANIZATION_HOURS_MANAGE)
  @SiteScopedPermissions({ from: 'params', key: 'siteId' })
  @ApiOperation({ summary: 'Limpiar override semanal de sede y volver a horario base empresa' })
  @ApiResponse({ status: 200, description: 'Override eliminado; la sede usa horario base.' })
  async clearSiteOverride(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Request() req: AuthenticatedRequest,
  ) {
    const data = await this.organizationService.clearSiteOverride(siteId, buildAuditContext(req));
    return { data };
  }

  // ─── Excepciones de horario por fecha ────────────────────────────────────────

  @Get('business-hours/exceptions')
  @Permissions(AccessPermissionKey.ORGANIZATION_HOURS_MANAGE)
  @SiteScopedPermissions({ from: 'query', key: 'siteId' })
  @ApiOperation({ summary: 'Listar excepciones de horario por fecha (festivos y cierres)' })
  @ApiResponse({ status: 200, description: 'Lista de excepciones.' })
  async getExceptions(@Query('siteId', new ParseUUIDPipe({ optional: true })) siteId?: string) {
    const data = await this.organizationService.getExceptions(siteId);
    return { data };
  }

  @Post('business-hours/exceptions')
  @Permissions(AccessPermissionKey.ORGANIZATION_HOURS_MANAGE)
  @SiteScopedPermissions({ from: 'body', key: 'organizationSiteId' })
  @ApiOperation({ summary: 'Crear excepción de horario por fecha' })
  @ApiResponse({ status: 201, description: 'Excepción creada.' })
  async createException(
    @Body(new ZodValidationPipe(createBusinessHoursExceptionSchema))
    dto: CreateBusinessHoursExceptionDto,
    @Request() req: AuthenticatedRequest,
  ) {
    const data = await this.organizationService.createException(dto, buildAuditContext(req));
    return { data };
  }

  @Patch('business-hours/exceptions/:exceptionId')
  @Permissions(AccessPermissionKey.ORGANIZATION_HOURS_MANAGE)
  @ApiOperation({ summary: 'Actualizar excepción de horario por fecha' })
  @ApiResponse({ status: 200, description: 'Excepción actualizada.' })
  async updateException(
    @Param('exceptionId', ParseUUIDPipe) exceptionId: string,
    @Body(new ZodValidationPipe(updateBusinessHoursExceptionSchema))
    dto: UpdateBusinessHoursExceptionDto,
    @Request() req: AuthenticatedRequest,
  ) {
    const data = await this.organizationService.updateException(
      exceptionId,
      dto,
      buildAuditContext(req),
    );
    return { data };
  }

  @Delete('business-hours/exceptions/:exceptionId')
  @Permissions(AccessPermissionKey.ORGANIZATION_HOURS_MANAGE)
  @ApiOperation({ summary: 'Eliminar excepción de horario por fecha' })
  @ApiResponse({ status: 200, description: 'Excepción eliminada.' })
  async deleteException(
    @Param('exceptionId', ParseUUIDPipe) exceptionId: string,
    @Request() req: AuthenticatedRequest,
  ) {
    await this.organizationService.deleteException(exceptionId, buildAuditContext(req));
    return { message: 'Excepción eliminada.' };
  }
}
