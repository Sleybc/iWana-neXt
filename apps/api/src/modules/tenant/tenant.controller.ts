import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  HttpCode,
  HttpStatus,
  Ip,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Request as ExpressRequest } from 'express';
import { memoryStorage } from 'multer';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AbacGuard } from '../auth/guards/abac.guard';
import { Permissions } from '../access-control/decorators/permissions.decorator';
import { documentRoutePermissions } from '../access-control/decorators/document-route-permissions';
import { PermissionsGuard } from '../access-control/guards/permissions.guard';
import { SkipAudit } from '../audit/decorators/skip-audit.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import {
  AccessPermissionKey,
  UpdateTenantUsageVisibilitySchema,
  PlatformRole,
  TENANT_STATUS_SUMMARY_DEFAULT_PERIOD_MONTHS,
  TENANT_STATUS_SUMMARY_PERIOD_MONTHS,
  TenantStatus,
  TenantStatusSummaryQuerySchema,
  UserRole,
  TENANT_PROFILE_SECTION_FIELDS,
  TENANT_SETTINGS_SECTION_FIELDS,
} from '@iwana/shared';
import type { TenantStatusSummaryQuery } from '@iwana/shared';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { requireSectionPrecondition } from '../../common/section-precondition';
import { TenantService } from './tenant.service';
import { TenantProvisioningService } from './tenant-provisioning.service';
import { DashboardSummaryService } from './dashboard-summary.service';
import { TenantUsageService } from './tenant-usage.service';
import {
  TenantUsageResponseDto,
  TenantUsageVisibilityResponseDto,
  UpdateTenantUsageVisibilityDto,
} from './dto/tenant-usage.dto';
import type { UpdateTenantUsageVisibility } from '@iwana/shared';
import { CreateTenantDto, TenantResponseDto, UpdateTenantDto } from './dto/tenant.dto';
import { TenantSettingsResponseDto, UpdateTenantSettingsDto } from './dto/tenant-settings.dto';
import {
  DashboardSummaryResponseDto,
  TenantPublicBrandingResponseDto,
  TenantSelfResponseDto,
  TenantSelfSettingsResponseDto,
} from './dto/tenant-self.dto';
import { UploadTenantBrandingAssetDto } from './dto/tenant-branding.dto';
import { TenantStatusSummaryResponseDto } from './dto/tenant-status-summary.dto';
import { TenantStatusCountsDto } from './dto/tenant-status-counts.dto';
import {
  UpdateTenantSelfBrandingDto,
  UpdateTenantSelfProfileDto,
  UpdateTenantSelfSettingsDto,
} from './dto/tenant-self-update.dto';
import {
  CoverageAdminResponseDto,
  CoverageCheckQueryDto,
  CoverageCheckResponseDto,
  CreateCommercialNodeDto,
  CreateCoverageZoneDto,
  UpdateCommercialNodeDto,
  UpdateCoverageZoneDto,
} from './dto/tenant-commercial-coverage.dto';
import {
  CreatePlanCatalogItemDto,
  PlanCatalogItemResponseDto,
  UpdatePlanCatalogItemDto,
} from './dto/tenant-plan-catalog.dto';
import {
  CreateAdditionalProductDto,
  UpdateAdditionalProductDto,
  AdditionalProductResponseDto,
} from './dto/tenant-additional-products.dto';
import { MediaAssetResponseDto } from '../media/dto/media-asset-response.dto';
import { resolveRouteRateLimit } from '../../common/rate-limit-env';
import { AudienceGuard } from '../auth/guards/audience.guard';
import { PlatformAudience, TenantAudience } from '../auth/decorators/audience.decorator';

const TENANT_PUBLIC_BRANDING_EXAMPLE = {
  displayName: 'ISP Demo',
  productName: 'ISP Demo',
  surfaceName: 'Portal empresarial',
  metadataTitle: 'ISP Demo — Portal empresarial',
  metadataDescription: 'Portal empresarial para la operación de ISP Demo en iWana neXt.',
  showTenantName: true,
  logoLightUrl: 'https://cdn.demo.co/branding/logo-light.svg',
  logoDarkUrl: 'https://cdn.demo.co/branding/logo-dark.svg',
  sealLightUrl: 'https://cdn.demo.co/branding/seal-light.svg',
  sealDarkUrl: 'https://cdn.demo.co/branding/seal-dark.svg',
  faviconLightUrl: 'https://cdn.demo.co/branding/favicon-light.svg',
  faviconDarkUrl: 'https://cdn.demo.co/branding/favicon-dark.svg',
  loginBackgroundLightUrl: 'https://cdn.demo.co/branding/login-light.jpg',
  loginBackgroundDarkUrl: 'https://cdn.demo.co/branding/login-dark.jpg',
};

const TENANT_BRANDING_PATCH_EXAMPLE = {
  logoLightUrl: 'https://cdn.demo.co/branding/logo-light.svg',
  logoLightAssetId: null,
  brandingProductName: 'ISP Demo',
  brandingSurfaceName: 'Portal empresarial',
  brandingMetadataTitle: 'ISP Demo — Portal empresarial',
  brandingMetadataDescription: 'Portal empresarial para la operación de ISP Demo en iWana neXt.',
  faviconLightAssetId: '550e8400-e29b-41d4-a716-446655440000',
  loginBackgroundDarkUrl: null,
};

const MEDIA_ASSET_RESPONSE_EXAMPLE = {
  id: '550e8400-e29b-41d4-a716-446655440001',
  usage: 'seal',
  themeVariant: 'light',
  mimeType: 'image/svg+xml',
  sizeBytes: 24831,
  publicUrl: 'https://cdn.demo.co/branding/seal-light.svg',
  createdAt: '2026-04-30T12:00:00.000Z',
};

/** 409 común a toda escritura de la empresa (`TenantService.writeTenant`). */
const TENANT_UPDATE_IN_PROGRESS_DESCRIPTION =
  'Otra operación retiene los datos de la empresa; se puede reintentar (code=TENANT_UPDATE_IN_PROGRESS).';

const SELF_SECTION_CONFLICT_DESCRIPTION =
  '`SECTION_CHANGED`: otra persona cambió alguno de los campos enviados. También: ' +
  TENANT_UPDATE_IN_PROGRESS_DESCRIPTION;

/**
 * Controlador de gestion de tenants.
 *
 * Expone dos grupos de endpoints:
 *
 * 1. Self-service del tenant autenticado, por permiso (`tenant.*`, ADR-120 ola 7). Prefijo: /tenants/me
 *    Pipeline: JwtAuthGuard → AudienceGuard → RolesGuard → PermissionsGuard. Solo
 *    `PATCH me/settings` conserva `@Roles(ADMIN)` (`tenant.settings.manage`, `ADMIN_ONLY`)
 *
 * 2. Administración de plataforma — solo SYSTEM_ADMIN e IWANA_SUPPORT.
 *    Pipeline: JwtAuthGuard → RolesGuard (PlatformRole)
 *
 * IMPORTANTE: Los endpoints /me deben declararse ANTES de /:id para que Express
 * no interprete "me" como un UUID parámetro.
 *
 * Prefijo: /api/v1/tenants
 * HLD-MOD01-ARQUITECTURA-v1.0 Seccion 2, Seccion 4
 * HLD-MOD02-DASHBOARD-EMPRESA-v1.0 §3.2 (contratos self-service)
 */

@Controller('tenants')
@UseGuards(JwtAuthGuard, AudienceGuard, RolesGuard, PermissionsGuard)
@ApiTags('tenants')
@ApiBearerAuth('access-token')
@TenantAudience()
export class TenantController {
  constructor(
    private readonly tenantService: TenantService,
    private readonly provisioningService: TenantProvisioningService,
    private readonly dashboardSummaryService: DashboardSummaryService,
    private readonly tenantUsageService: TenantUsageService,
  ) {}

  // ─────────────────────────────────────────────────────────────────────────
  // SELF-SERVICE DEL TENANT AUTENTICADO
  // Accesibles para roles internos: ADMIN, NOC, ACCOUNTANT, SUPPORT.
  // Declarados antes de /:id para que Express no interprete "me" como UUID.
  // HLD-MOD02-DASHBOARD-EMPRESA-v1.0 §3.2
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * GET /api/v1/tenants/public-branding?slug=
   * Resuelve branding público del tenant para el login no autenticado del portal.
   */
  @Get('public-branding')
  @Public()
  @Header('Cache-Control', 'public, max-age=60')
  @Throttle({ global: { ttl: 60000, limit: resolveRouteRateLimit(60) } })
  @ApiOperation({ summary: 'Obtener branding público por slug para el login del portal' })
  @ApiQuery({ name: 'slug', required: true, type: String, example: 'isp-demo' })
  @ApiResponse({
    status: 200,
    description: 'Branding público resuelto.',
    schema: {
      example: {
        data: TENANT_PUBLIC_BRANDING_EXAMPLE,
      },
    },
  })
  @ApiResponse({ status: 404, description: 'Tenant no encontrado o inactivo.' })
  async getPublicBranding(
    @Query('slug') slug: string | undefined,
  ): Promise<{ data: TenantPublicBrandingResponseDto }> {
    const data = await this.tenantService.getTenantPublicBranding(slug ?? '');
    return { data };
  }

  /**
   * GET /api/v1/tenants/me
   * Retorna los datos base del tenant del usuario autenticado.
   * No requiere privilegios de plataforma — solo JWT válido con tenantId.
   */
  @Get('me')
  @Permissions(AccessPermissionKey.TENANT_READ)
  @ApiOperation({ summary: 'Obtener datos base del tenant autenticado (self-service)' })
  @ApiResponse({ status: 200, description: 'Datos base del tenant.' })
  @ApiResponse({ status: 404, description: 'Tenant no encontrado.' })
  async getMe(@CurrentUser() user: JwtPayload): Promise<{ data: TenantSelfResponseDto }> {
    const data = await this.tenantService.getTenantSelf(user.tenantId!);
    return { data };
  }

  /**
   * GET /api/v1/tenants/me/settings
   * Retorna la configuración operativa del tenant autenticado (self-service).
   * Accesible para todos los roles internos del tenant.
   */
  @Get('me/settings')
  @Permissions(AccessPermissionKey.TENANT_READ)
  @ApiOperation({
    summary: 'Obtener configuración operativa del tenant autenticado (self-service)',
  })
  @ApiResponse({ status: 200, description: 'Configuración operativa del tenant.' })
  async getMeSettings(
    @CurrentUser() user: JwtPayload,
  ): Promise<{ data: TenantSelfSettingsResponseDto }> {
    const data = await this.tenantService.getTenantSelfSettings(user.tenantId!);
    return { data };
  }

  /**
   * PATCH /api/v1/tenants/me/profile
   * Actualiza el perfil empresarial self-service del tenant autenticado.
   * Solo ADMIN puede modificar campos tenant-managed del perfil.
   */
  @Patch('me/profile')
  @Permissions(AccessPermissionKey.TENANT_PROFILE_MANAGE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Actualizar perfil empresarial del tenant autenticado' })
  @ApiResponse({ status: 200, description: 'Perfil empresarial actualizado.' })
  @ApiResponse({ status: 409, description: SELF_SECTION_CONFLICT_DESCRIPTION })
  @ApiResponse({
    status: 400,
    description: 'Datos inválidos o falta en `expected` el valor cargado de algún campo enviado.',
  })
  async patchMeProfile(
    @CurrentUser() user: JwtPayload,
    @Body() dto: UpdateTenantSelfProfileDto,
  ): Promise<{ data: TenantSelfResponseDto }> {
    requireSectionPrecondition(TENANT_PROFILE_SECTION_FIELDS, dto);
    const data = await this.tenantService.updateTenantSelfProfile(user.tenantId!, dto, user.sub);
    return { data };
  }

  /**
   * PATCH /api/v1/tenants/me/settings
   * Actualiza la configuración operativa del tenant autenticado (self-service).
   * Solo ADMIN puede modificar la configuración de la empresa.
   */
  @Patch('me/settings')
  @Roles(UserRole.ADMIN)
  @Permissions(AccessPermissionKey.TENANT_SETTINGS_MANAGE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Actualizar configuración operativa del tenant autenticado' })
  @ApiResponse({ status: 200, description: 'Configuración actualizada.' })
  @ApiResponse({ status: 409, description: SELF_SECTION_CONFLICT_DESCRIPTION })
  @ApiResponse({
    status: 400,
    description: 'Datos inválidos o falta en `expected` el valor cargado de algún campo enviado.',
  })
  async patchMeSettings(
    @CurrentUser() user: JwtPayload,
    @Body() dto: UpdateTenantSelfSettingsDto,
  ): Promise<{ data: TenantSelfSettingsResponseDto }> {
    requireSectionPrecondition(TENANT_SETTINGS_SECTION_FIELDS, dto);
    const data = await this.tenantService.updateTenantSelfSettings(user.tenantId!, dto, user.sub);
    return { data };
  }

  /**
   * PATCH /api/v1/tenants/me/branding
   * Actualiza el branding self-service del tenant autenticado (logo, sello, preferencia nombre).
   * Solo ADMIN.
   */
  @Patch('me/branding')
  @Permissions(AccessPermissionKey.TENANT_BRANDING_MANAGE)
  @HttpCode(HttpStatus.OK)
  @ApiBody({
    description: 'Actualización parcial del branding híbrido del tenant autenticado.',
    schema: {
      type: 'object',
      example: TENANT_BRANDING_PATCH_EXAMPLE,
    },
  })
  @ApiOperation({ summary: 'Actualizar branding del tenant autenticado' })
  @ApiResponse({
    status: 200,
    description: 'Branding actualizado.',
    schema: {
      example: {
        data: {
          id: '44444444-4444-4444-8444-444444444444',
          name: 'ISP Demo',
          slug: 'isp-demo',
          status: 'ACTIVE',
          contactEmail: 'contacto@ispdemo.co',
          legalName: null,
          nit: null,
          nitDv: null,
          city: 'Bogota',
          department: 'Cundinamarca',
          countryCode: 'CO',
          phone: null,
          website: null,
          createdAt: '2026-01-15T00:00:00.000Z',
          ...TENANT_BRANDING_PATCH_EXAMPLE,
          logoDarkAssetId: null,
          sealLightUrl: 'https://cdn.demo.co/branding/seal-light.svg',
          sealLightAssetId: null,
          sealDarkUrl: null,
          sealDarkAssetId: null,
          faviconLightUrl: 'https://cdn.demo.co/branding/favicon-light.svg',
          faviconDarkUrl: null,
          faviconDarkAssetId: null,
          loginBackgroundLightUrl: 'https://cdn.demo.co/branding/login-light.jpg',
          loginBackgroundLightAssetId: null,
          loginBackgroundDarkAssetId: null,
          showTenantName: true,
        },
      },
    },
  })
  @ApiResponse({ status: 409, description: TENANT_UPDATE_IN_PROGRESS_DESCRIPTION })
  async patchMeBranding(
    @CurrentUser() user: JwtPayload,
    @Body() dto: UpdateTenantSelfBrandingDto,
  ): Promise<{ data: TenantSelfResponseDto }> {
    const data = await this.tenantService.updateTenantSelfBranding(user.tenantId!, dto, user.sub);
    return { data };
  }

  /**
   * POST /api/v1/tenants/me/branding/assets
   * Sube un archivo de branding y lo asigna al tenant autenticado.
   */
  @Post('me/branding/assets')
  @Permissions(AccessPermissionKey.TENANT_BRANDING_MANAGE)
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ global: { ttl: 60000, limit: resolveRouteRateLimit(10) } })
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 5 * 1024 * 1024, files: 1 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file', 'usage', 'themeVariant'],
      example: {
        usage: 'seal',
        themeVariant: 'light',
      },
      properties: {
        file: { type: 'string', format: 'binary', description: 'Archivo de branding a subir' },
        usage: { type: 'string', enum: ['logo', 'seal', 'favicon', 'login_background'] },
        themeVariant: { type: 'string', enum: ['light', 'dark'] },
      },
    },
  })
  @ApiOperation({ summary: 'Subir y asignar un asset de branding al tenant autenticado' })
  @ApiResponse({
    status: 201,
    description: 'Asset subido y asignado.',
    schema: {
      example: {
        data: MEDIA_ASSET_RESPONSE_EXAMPLE,
      },
    },
  })
  @ApiResponse({ status: 409, description: TENANT_UPDATE_IN_PROGRESS_DESCRIPTION })
  async uploadMeBrandingAsset(
    @CurrentUser() user: JwtPayload,
    @Body() dto: UploadTenantBrandingAssetDto,
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<{ data: MediaAssetResponseDto }> {
    if (!file) {
      throw new BadRequestException('Se requiere el campo "file" con el archivo a subir.');
    }

    const data = await this.tenantService.uploadTenantBrandingAsset(
      user.tenantId!,
      dto,
      file,
      user.sub,
    );
    return { data };
  }

  /**
   * GET /api/v1/tenants/me/summary
   * Retorna el summary del dashboard empresarial: datos del tenant, métricas iniciales
   * y alertas de onboarding. Solo para ADMIN — es el rol con visibilidad completa en MVP.
   *
   * HLD-MOD02-DASHBOARD-EMPRESA-v1.0 §5.2 (Matriz de visibilidad: ADMIN ve todo)
   */
  @Get('me/summary')
  @Permissions(AccessPermissionKey.TENANT_SUMMARY_READ)
  @ApiOperation({ summary: 'Obtener summary del dashboard empresarial (solo ADMIN)' })
  @ApiOkResponse({
    description: 'Summary del dashboard (tenant estrecho sin marca, settings y métricas).',
    type: DashboardSummaryResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Token inválido o expirado.' })
  @ApiResponse({ status: 403, description: 'Rol no autorizado (solo ADMIN).' })
  @ApiResponse({ status: 404, description: 'Tenant no encontrado.' })
  async getMeSummary(
    @CurrentUser() user: JwtPayload,
  ): Promise<{ data: DashboardSummaryResponseDto }> {
    const data = await this.dashboardSummaryService.getSummary(user.tenantId!, user.schemaName!);
    return { data };
  }

  /**
   * GET /api/v1/tenants/me/coverage
   * Retorna la configuración comercial de cobertura del tenant autenticado.
   */
  @Get('me/coverage')
  @UseGuards(JwtAuthGuard, RolesGuard, AbacGuard)
  @Permissions(AccessPermissionKey.TENANT_READ)
  @ApiOperation({ summary: 'Obtener cobertura comercial del tenant autenticado' })
  async getMeCoverage(
    @CurrentUser() user: JwtPayload,
  ): Promise<{ data: CoverageAdminResponseDto }> {
    const data = await this.tenantService.getCoverageAdmin(user.tenantId!, user.schemaName!);
    return { data };
  }

  /**
   * GET /api/v1/tenants/me/coverage/check
   * Evalúa factibilidad comercial para una dirección y coordenadas opcionales.
   */
  @Get('me/coverage/check')
  @UseGuards(JwtAuthGuard, RolesGuard, AbacGuard)
  @Permissions(AccessPermissionKey.TENANT_READ)
  @ApiOperation({ summary: 'Validar factibilidad comercial del tenant autenticado' })
  async checkMeCoverage(
    @CurrentUser() user: JwtPayload,
    @Query() query: CoverageCheckQueryDto,
  ): Promise<{ data: CoverageCheckResponseDto }> {
    const data = await this.tenantService.checkCoverage(
      user.tenantId!,
      user.schemaName!,
      query.address,
      query.latitude,
      query.longitude,
    );
    return { data };
  }

  @Post('me/coverage/nodes')
  @UseGuards(JwtAuthGuard, RolesGuard, AbacGuard)
  @Permissions(AccessPermissionKey.TENANT_COVERAGE_MANAGE)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Crear nodo comercial en cobertura del tenant autenticado' })
  async createCoverageNode(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateCommercialNodeDto,
  ): Promise<{ data: CoverageAdminResponseDto }> {
    const data = await this.tenantService.createCommercialNode(
      user.tenantId!,
      user.schemaName!,
      dto,
      user.sub,
    );
    return { data };
  }

  @Patch('me/coverage/nodes/:nodeId')
  @UseGuards(JwtAuthGuard, RolesGuard, AbacGuard)
  @Permissions(AccessPermissionKey.TENANT_COVERAGE_MANAGE)
  @ApiOperation({ summary: 'Actualizar nodo comercial del tenant autenticado' })
  async updateCoverageNode(
    @CurrentUser() user: JwtPayload,
    @Param('nodeId', ParseUUIDPipe) nodeId: string,
    @Body() dto: UpdateCommercialNodeDto,
  ): Promise<{ data: CoverageAdminResponseDto }> {
    const data = await this.tenantService.updateCommercialNode(
      user.tenantId!,
      user.schemaName!,
      nodeId,
      dto,
      user.sub,
    );
    return { data };
  }

  @Delete('me/coverage/nodes/:nodeId')
  @UseGuards(JwtAuthGuard, RolesGuard, AbacGuard)
  @Permissions(AccessPermissionKey.TENANT_COVERAGE_MANAGE)
  @ApiOperation({ summary: 'Eliminar (soft-delete) nodo comercial del tenant autenticado' })
  async removeCoverageNode(
    @CurrentUser() user: JwtPayload,
    @Param('nodeId', ParseUUIDPipe) nodeId: string,
  ): Promise<{ data: CoverageAdminResponseDto }> {
    const data = await this.tenantService.removeCoverageNode(
      user.tenantId!,
      user.schemaName!,
      nodeId,
      user.sub,
    );
    return { data };
  }

  @Post('me/coverage/zones')
  @UseGuards(JwtAuthGuard, RolesGuard, AbacGuard)
  @Permissions(AccessPermissionKey.TENANT_COVERAGE_MANAGE)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Crear zona comercial de cobertura del tenant autenticado' })
  async createCoverageZone(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateCoverageZoneDto,
  ): Promise<{ data: CoverageAdminResponseDto }> {
    const data = await this.tenantService.createCoverageZone(
      user.tenantId!,
      user.schemaName!,
      dto,
      user.sub,
    );
    return { data };
  }

  @Patch('me/coverage/zones/:zoneId')
  @UseGuards(JwtAuthGuard, RolesGuard, AbacGuard)
  @Permissions(AccessPermissionKey.TENANT_COVERAGE_MANAGE)
  @ApiOperation({ summary: 'Actualizar zona comercial de cobertura del tenant autenticado' })
  async updateCoverageZone(
    @CurrentUser() user: JwtPayload,
    @Param('zoneId', ParseUUIDPipe) zoneId: string,
    @Body() dto: UpdateCoverageZoneDto,
  ): Promise<{ data: CoverageAdminResponseDto }> {
    const data = await this.tenantService.updateCoverageZone(
      user.tenantId!,
      user.schemaName!,
      zoneId,
      dto,
      user.sub,
    );
    return { data };
  }

  @Delete('me/coverage/zones/:zoneId')
  @UseGuards(JwtAuthGuard, RolesGuard, AbacGuard)
  @Permissions(AccessPermissionKey.TENANT_COVERAGE_MANAGE)
  @ApiOperation({ summary: 'Eliminar (soft-delete) zona de cobertura del tenant autenticado' })
  async removeCoverageZone(
    @CurrentUser() user: JwtPayload,
    @Param('zoneId', ParseUUIDPipe) zoneId: string,
  ): Promise<{ data: CoverageAdminResponseDto }> {
    const data = await this.tenantService.removeCoverageZone(
      user.tenantId!,
      user.schemaName!,
      zoneId,
      user.sub,
    );
    return { data };
  }

  @Get('me/plans')
  @UseGuards(JwtAuthGuard, RolesGuard, AbacGuard)
  @Permissions(AccessPermissionKey.TENANT_READ)
  @ApiOperation({ summary: 'Listar catálogo de planes del tenant autenticado' })
  async getPlans(@CurrentUser() user: JwtPayload): Promise<{ data: PlanCatalogItemResponseDto[] }> {
    const data = await this.tenantService.getPlanCatalog(user.tenantId!, user.schemaName!);
    return { data };
  }

  @Post('me/plans')
  @UseGuards(JwtAuthGuard, RolesGuard, AbacGuard)
  @Permissions(AccessPermissionKey.TENANT_CATALOG_MANAGE)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Crear plan en catálogo del tenant autenticado' })
  async createPlan(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreatePlanCatalogItemDto,
  ): Promise<{ data: PlanCatalogItemResponseDto[] }> {
    const data = await this.tenantService.createPlanCatalogItem(
      user.tenantId!,
      user.schemaName!,
      dto,
      user.sub,
    );
    return { data };
  }

  @Patch('me/plans/:planId')
  @UseGuards(JwtAuthGuard, RolesGuard, AbacGuard)
  @Permissions(AccessPermissionKey.TENANT_CATALOG_MANAGE)
  @ApiOperation({ summary: 'Actualizar plan en catálogo del tenant autenticado' })
  async updatePlan(
    @CurrentUser() user: JwtPayload,
    @Param('planId', ParseUUIDPipe) planId: string,
    @Body() dto: UpdatePlanCatalogItemDto,
  ): Promise<{ data: PlanCatalogItemResponseDto[] }> {
    const data = await this.tenantService.updatePlanCatalogItem(
      user.tenantId!,
      user.schemaName!,
      planId,
      dto,
      user.sub,
    );
    return { data };
  }

  @Delete('me/plans/:planId')
  @UseGuards(JwtAuthGuard, RolesGuard, AbacGuard)
  @Permissions(AccessPermissionKey.TENANT_CATALOG_MANAGE)
  @ApiOperation({ summary: 'Eliminar (soft-delete) plan del catálogo del tenant autenticado' })
  async removePlan(
    @CurrentUser() user: JwtPayload,
    @Param('planId', ParseUUIDPipe) planId: string,
  ): Promise<{ data: PlanCatalogItemResponseDto[] }> {
    const data = await this.tenantService.removePlanCatalogItem(
      user.tenantId!,
      user.schemaName!,
      planId,
      user.sub,
    );
    return { data };
  }

  // ══════════════════════════════════════════════════════════════════════════════
  // ADDITIONAL PRODUCTS
  // ══════════════════════════════════════════════════════════════════════════════

  @Get('me/additional-products')
  @UseGuards(JwtAuthGuard, RolesGuard, AbacGuard)
  @Permissions(AccessPermissionKey.TENANT_READ)
  @ApiOperation({
    summary: 'Listar productos adicionales del tenant autenticado (legacy)',
    deprecated: true,
    description:
      'Usar GET /commercial/catalog?type=PRODUCT. Eliminación prevista tras sunset 2026-09-01.',
  })
  async getAdditionalProducts(
    @CurrentUser() user: JwtPayload,
  ): Promise<{ data: AdditionalProductResponseDto[] }> {
    const data = await this.tenantService.getAdditionalProducts(user.tenantId!, user.schemaName!);
    return { data };
  }

  @Post('me/additional-products')
  @UseGuards(JwtAuthGuard, RolesGuard, AbacGuard)
  @Permissions(AccessPermissionKey.TENANT_CATALOG_MANAGE)
  @HttpCode(HttpStatus.GONE)
  @ApiOperation({
    summary: 'Crear producto adicional (legacy — deshabilitado)',
    deprecated: true,
    description:
      'Usar POST /commercial/catalog/products. Eliminación prevista tras sunset 2026-09-01.',
  })
  async createAdditionalProduct(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateAdditionalProductDto,
  ): Promise<{ data: AdditionalProductResponseDto[] }> {
    const data = await this.tenantService.createAdditionalProduct(
      user.tenantId!,
      user.schemaName!,
      dto,
      user.sub,
    );
    return { data };
  }

  @Patch('me/additional-products/:productId')
  @UseGuards(JwtAuthGuard, RolesGuard, AbacGuard)
  @Permissions(AccessPermissionKey.TENANT_CATALOG_MANAGE)
  @HttpCode(HttpStatus.GONE)
  @ApiOperation({
    summary: 'Actualizar producto adicional (legacy — deshabilitado)',
    deprecated: true,
    description: 'Usar PATCH /commercial/catalog/:id. Eliminación prevista tras sunset 2026-09-01.',
  })
  async updateAdditionalProduct(
    @CurrentUser() user: JwtPayload,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Body() dto: UpdateAdditionalProductDto,
  ): Promise<{ data: AdditionalProductResponseDto[] }> {
    const data = await this.tenantService.updateAdditionalProduct(
      user.tenantId!,
      user.schemaName!,
      productId,
      dto,
      user.sub,
    );
    return { data };
  }

  @Delete('me/additional-products/:productId')
  @UseGuards(JwtAuthGuard, RolesGuard, AbacGuard)
  @Permissions(AccessPermissionKey.TENANT_CATALOG_MANAGE)
  @HttpCode(HttpStatus.GONE)
  @ApiOperation({
    summary: 'Eliminar producto adicional (legacy — deshabilitado)',
    deprecated: true,
    description:
      'Usar DELETE /commercial/catalog/:id. Eliminación prevista tras sunset 2026-09-01.',
  })
  async removeAdditionalProduct(
    @CurrentUser() user: JwtPayload,
    @Param('productId', ParseUUIDPipe) productId: string,
  ): Promise<{ data: AdditionalProductResponseDto[] }> {
    const data = await this.tenantService.removeAdditionalProduct(
      user.tenantId!,
      user.schemaName!,
      productId,
      user.sub,
    );
    return { data };
  }

  // ─────────────────────────────────────────────────────────────────────────
  // ADMINISTRACIÓN DE PLATAFORMA — Solo SYSTEM_ADMIN e IWANA_SUPPORT
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * POST /api/v1/tenants
   * Crea un nuevo tenant e inicia el provisioning del schema PostgreSQL via BullMQ.
   * Solo SYSTEM_ADMIN.
   */
  @PlatformAudience(PlatformRole.SYSTEM_ADMIN)
  @Post()
  @Roles(PlatformRole.SYSTEM_ADMIN)
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ global: { limit: resolveRouteRateLimit(10), ttl: 60000 } })
  @ApiOperation({ summary: 'Crear tenant e iniciar provisioning del schema PostgreSQL' })
  @ApiResponse({ status: 201, description: 'Tenant creado, provisioning en cola.' })
  @ApiResponse({ status: 409, description: 'Slug duplicado.' })
  async create(@Body() dto: CreateTenantDto): Promise<{ data: TenantResponseDto }> {
    const tenant = await this.tenantService.create(dto);

    // Encolar provisioning del schema PostgreSQL (BullMQ worker). Ni el email del
    // administrador (el worker lo lee de `tenants.admin_email`, sec-eng C-2) ni la
    // credencial viajan por la cola: el seed crea el ADMIN con una clave que nadie conoce y la
    // contraseña se emite después con POST /tenants/:id/admin-recovery, que la muestra una sola vez.
    await this.provisioningService.enqueue({
      tenantId: tenant.id,
      schemaName: tenant.schemaName,
      tenantSlug: tenant.slug,
    });

    return { data: tenant };
  }

  /**
   * GET /api/v1/tenants
   * Lista todos los tenants con paginacion basica.
   * Solo SYSTEM_ADMIN e IWANA_SUPPORT.
   */
  @PlatformAudience(PlatformRole.SYSTEM_ADMIN, PlatformRole.IWANA_SUPPORT)
  @Get()
  @Roles(PlatformRole.SYSTEM_ADMIN, PlatformRole.IWANA_SUPPORT)
  @ApiOperation({ summary: 'Listar tenants con paginación y filtros operativos' })
  @ApiQuery({ name: 'limit', required: false, example: 50 })
  @ApiQuery({ name: 'offset', required: false, example: 0 })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: TenantStatus,
    isArray: true,
    description: 'Uno o varios estados: parámetro repetido o separados por coma.',
  })
  @ApiQuery({ name: 'search', required: false, description: 'Busca por nombre, slug o email.' })
  @ApiResponse({ status: 200, description: 'Lista de tenants.' })
  async findAll(
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
    @Query('status') status?: string | string[],
    @Query('search') search?: string,
  ): Promise<{ data: TenantResponseDto[]; meta: { total: number } }> {
    const parsedLimit = Math.min(parseInt(limit ?? '50', 10) || 50, 100);
    const parsedOffset = parseInt(offset ?? '0', 10) || 0;
    const statuses = [status ?? []]
      .flat()
      .flatMap((value) => value.split(','))
      .filter((value) => value.trim())
      .map((value) => this.parseTenantStatus(value));
    const parsedStatus = statuses.length > 1 ? statuses : statuses[0];

    const result = await this.tenantService.findAll(parsedLimit, parsedOffset, {
      ...(parsedStatus ? { status: parsedStatus } : {}),
      ...(search?.trim() ? { search: search.trim() } : {}),
    });
    return {
      data: result.data,
      meta: { total: result.total },
    };
  }

  /**
   * GET /api/v1/tenants/status-counts
   * Conteo del directorio por estado. Declarado antes de `:id`.
   */
  @PlatformAudience(PlatformRole.SYSTEM_ADMIN, PlatformRole.IWANA_SUPPORT)
  @Get('status-counts')
  @Roles(PlatformRole.SYSTEM_ADMIN, PlatformRole.IWANA_SUPPORT)
  @ApiOperation({ summary: 'Conteo de empresas por estado con la búsqueda del directorio' })
  @ApiQuery({ name: 'search', required: false, description: 'Busca por nombre, slug o email.' })
  @ApiResponse({ status: 200, description: 'Conteos.', type: TenantStatusCountsDto })
  @ApiResponse({ status: 401, description: 'Token inválido o expirado.' })
  @ApiResponse({ status: 403, description: 'Requiere un token de plataforma.' })
  async getStatusCounts(@Query('search') search?: string): Promise<TenantStatusCountsDto> {
    return this.tenantService.countByStatus(search);
  }

  /**
   * GET /api/v1/tenants/summary
   * Resumen de estados de empresas (`TenantStatusSummary` v1.2).
   * Declarado antes de `:id` para que no lo capture ParseUUIDPipe.
   */
  @PlatformAudience(PlatformRole.SYSTEM_ADMIN, PlatformRole.IWANA_SUPPORT)
  @Get('summary')
  @Roles(PlatformRole.SYSTEM_ADMIN, PlatformRole.IWANA_SUPPORT)
  @ApiOperation({ summary: 'Resumen de estados de empresas para la portada de plataforma' })
  @ApiQuery({
    name: 'months',
    required: false,
    enum: TENANT_STATUS_SUMMARY_PERIOD_MONTHS.map(String),
    example: String(TENANT_STATUS_SUMMARY_DEFAULT_PERIOD_MONTHS),
    description: `Largo de la serie mensual (v1.2); ${TENANT_STATUS_SUMMARY_DEFAULT_PERIOD_MONTHS} si se omite.`,
  })
  @ApiResponse({
    status: 200,
    description: 'Resumen de estados.',
    type: TenantStatusSummaryResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: '`months` distinto de 6, 12 o 24, o parámetro desconocido.',
  })
  @ApiResponse({ status: 401, description: 'Token inválido o expirado.' })
  @ApiResponse({ status: 403, description: 'Requiere un token de plataforma.' })
  async getStatusSummary(
    @Query(new ZodValidationPipe(TenantStatusSummaryQuerySchema)) query: TenantStatusSummaryQuery,
  ): Promise<TenantStatusSummaryResponseDto> {
    return { data: await this.tenantService.getStatusSummary(query.months) };
  }

  /**
   * GET /api/v1/tenants/usage/visibility
   * Ajuste de visibilidad de «Uso por empresa» (ADR-114 v1.3 §9) y `canView` del usuario
   * actual, para que la consola monte el área sin repetir la regla. Roles de plataforma.
   */
  @PlatformAudience(PlatformRole.SYSTEM_ADMIN, PlatformRole.IWANA_SUPPORT)
  @Get('usage/visibility')
  @Roles(PlatformRole.SYSTEM_ADMIN, PlatformRole.IWANA_SUPPORT)
  @ApiOperation({ summary: 'Quién ve el uso por empresa y si el usuario actual lo ve' })
  @ApiResponse({ status: 200, type: TenantUsageVisibilityResponseDto })
  @ApiResponse({ status: 401, description: 'Token inválido o expirado.' })
  @ApiResponse({ status: 403, description: 'Requiere un token de plataforma.' })
  async getUsageVisibility(
    @CurrentUser() user: JwtPayload,
  ): Promise<TenantUsageVisibilityResponseDto> {
    return { data: await this.tenantUsageService.getVisibility(user.role) };
  }

  /**
   * PUT /api/v1/tenants/usage/visibility
   * Concede o retira a otros roles de plataforma la vista del uso por empresa. Solo
   * `SYSTEM_ADMIN`; el cambio se audita con valor anterior y nuevo (ADR-114 v1.3 §9).
   */
  @PlatformAudience(PlatformRole.SYSTEM_ADMIN)
  @Put('usage/visibility')
  @Roles(PlatformRole.SYSTEM_ADMIN)
  @ApiOperation({ summary: 'Cambiar qué roles de plataforma ven el uso por empresa' })
  @ApiBody({ type: UpdateTenantUsageVisibilityDto })
  @ApiResponse({ status: 200, type: TenantUsageVisibilityResponseDto })
  @ApiResponse({ status: 400, description: 'Rol no autorizable, repetido o campo desconocido.' })
  @ApiResponse({ status: 401, description: 'Token inválido o expirado.' })
  @ApiResponse({ status: 403, description: 'Requiere el administrador de plataforma.' })
  async updateUsageVisibility(
    @Body(new ZodValidationPipe(UpdateTenantUsageVisibilitySchema))
    body: UpdateTenantUsageVisibility,
    @CurrentUser() user: JwtPayload,
    @Ip() ip: string | undefined,
  ): Promise<TenantUsageVisibilityResponseDto> {
    return {
      data: await this.tenantUsageService.updateVisibility(body.grantedRoles, {
        userId: user.sub,
        role: user.role,
        ipAddress: ip ?? null,
      }),
    };
  }

  /**
   * GET /api/v1/tenants/usage
   * Uso por empresa (`TenantUsage` v1.0, ADR-114 D4). `SYSTEM_ADMIN` siempre; otro rol de
   * plataforma solo si el ajuste guardado lo autoriza, evaluado en cada petición (v1.3 §9).
   * Un JWT de empresa, incluido `ADMIN`, recibe 403. Declarado antes de `:id`.
   */
  @PlatformAudience(PlatformRole.SYSTEM_ADMIN, PlatformRole.IWANA_SUPPORT)
  @Get('usage')
  @Roles(PlatformRole.SYSTEM_ADMIN, PlatformRole.IWANA_SUPPORT)
  @ApiOperation({ summary: 'Uso por empresa: suscriptores medidos frente al cupo' })
  @ApiResponse({ status: 200, description: 'Uso por empresa.', type: TenantUsageResponseDto })
  @ApiResponse({ status: 401, description: 'Token inválido o expirado.' })
  @ApiResponse({ status: 403, description: 'Requiere un rol de plataforma autorizado.' })
  async getUsage(
    @CurrentUser() user: JwtPayload,
    @Ip() ip: string | undefined,
  ): Promise<TenantUsageResponseDto> {
    return {
      data: await this.tenantUsageService.getUsage({
        userId: user.sub,
        role: user.role,
        ipAddress: ip ?? null,
      }),
    };
  }

  /**
   * GET /api/v1/tenants/:id
   * Obtiene un tenant por UUID.
   * Solo SYSTEM_ADMIN e IWANA_SUPPORT.
   */
  @PlatformAudience(PlatformRole.SYSTEM_ADMIN, PlatformRole.IWANA_SUPPORT)
  @Get(':id')
  @Roles(PlatformRole.SYSTEM_ADMIN, PlatformRole.IWANA_SUPPORT)
  @ApiOperation({ summary: 'Obtener tenant por UUID' })
  @ApiResponse({ status: 200, description: 'Datos del tenant.' })
  @ApiResponse({ status: 404, description: 'Tenant no encontrado.' })
  async findOne(@Param('id', ParseUUIDPipe) id: string): Promise<{ data: TenantResponseDto }> {
    const tenant = await this.tenantService.findOne(id);
    return { data: tenant };
  }

  /**
   * PATCH /api/v1/tenants/:id/branding
   * Actualiza branding híbrido del tenant desde consola de plataforma.
   */
  @PlatformAudience(PlatformRole.SYSTEM_ADMIN)
  @Patch(':id/branding')
  @Roles(PlatformRole.SYSTEM_ADMIN)
  @ApiBody({
    description: 'Actualización parcial del branding del tenant objetivo desde la consola web.',
    schema: {
      type: 'object',
      example: TENANT_BRANDING_PATCH_EXAMPLE,
    },
  })
  @ApiOperation({ summary: 'Actualizar branding de un tenant desde plataforma' })
  @ApiResponse({
    status: 200,
    description: 'Branding actualizado.',
    schema: {
      example: {
        data: {
          id: '44444444-4444-4444-8444-444444444444',
          name: 'ISP Demo',
          slug: 'isp-demo',
          schemaName: 'tenant_isp_demo',
          status: 'ACTIVE',
          contactEmail: 'contacto@ispdemo.co',
          maxSubscribers: null,
          provisioningError: null,
          createdAt: '2026-01-15T00:00:00.000Z',
          updatedAt: '2026-04-30T12:00:00.000Z',
          ...TENANT_BRANDING_PATCH_EXAMPLE,
          logoDarkUrl: null,
          logoDarkAssetId: null,
          sealLightUrl: 'https://cdn.demo.co/branding/seal-light.svg',
          sealLightAssetId: null,
          sealDarkUrl: null,
          sealDarkAssetId: null,
          faviconLightUrl: 'https://cdn.demo.co/branding/favicon-light.svg',
          faviconDarkUrl: null,
          faviconDarkAssetId: null,
          loginBackgroundLightUrl: 'https://cdn.demo.co/branding/login-light.jpg',
          loginBackgroundLightAssetId: null,
          loginBackgroundDarkAssetId: null,
          showTenantName: true,
        },
      },
    },
  })
  @ApiResponse({ status: 409, description: TENANT_UPDATE_IN_PROGRESS_DESCRIPTION })
  async updateBranding(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTenantSelfBrandingDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<{ data: TenantResponseDto }> {
    const data = await this.tenantService.updateTenantBranding(id, dto, user.sub);
    return { data };
  }

  /**
   * POST /api/v1/tenants/:id/branding/assets
   * Sube y asigna un asset de branding sobre un tenant objetivo desde plataforma.
   */
  @PlatformAudience(PlatformRole.SYSTEM_ADMIN)
  @Post(':id/branding/assets')
  @Roles(PlatformRole.SYSTEM_ADMIN)
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ global: { ttl: 60000, limit: resolveRouteRateLimit(10) } })
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 5 * 1024 * 1024, files: 1 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file', 'usage', 'themeVariant'],
      example: {
        usage: 'seal',
        themeVariant: 'light',
      },
      properties: {
        file: { type: 'string', format: 'binary', description: 'Archivo de branding a subir' },
        usage: { type: 'string', enum: ['logo', 'seal', 'favicon', 'login_background'] },
        themeVariant: { type: 'string', enum: ['light', 'dark'] },
      },
    },
  })
  @ApiOperation({ summary: 'Subir y asignar un asset de branding a un tenant desde plataforma' })
  @ApiResponse({
    status: 201,
    description: 'Asset subido y asignado.',
    schema: {
      example: {
        data: MEDIA_ASSET_RESPONSE_EXAMPLE,
      },
    },
  })
  @ApiResponse({ status: 409, description: TENANT_UPDATE_IN_PROGRESS_DESCRIPTION })
  async uploadBrandingAsset(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UploadTenantBrandingAssetDto,
    @UploadedFile() file: Express.Multer.File | undefined,
    @CurrentUser() user: JwtPayload,
  ): Promise<{ data: MediaAssetResponseDto }> {
    if (!file) {
      throw new BadRequestException('Se requiere el campo "file" con el archivo a subir.');
    }

    const data = await this.tenantService.uploadTenantBrandingAsset(id, dto, file, user.sub);
    return { data };
  }

  /**
   * GET /api/v1/tenants/:id/settings
   * Retorna la configuracion funcional normalizada del tenant.
   */
  @PlatformAudience(PlatformRole.SYSTEM_ADMIN)
  @Get(':id/settings')
  @Roles(PlatformRole.SYSTEM_ADMIN)
  @ApiOperation({ summary: 'Obtener configuración funcional del tenant' })
  async getSettings(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ data: TenantSettingsResponseDto }> {
    const data = await this.tenantService.getSettings(id);
    return { data };
  }

  /**
   * PATCH /api/v1/tenants/:id/settings
   * Actualiza configuracion funcional del tenant con validacion explicita.
   */
  @PlatformAudience(PlatformRole.SYSTEM_ADMIN)
  @Patch(':id/settings')
  @Roles(PlatformRole.SYSTEM_ADMIN)
  @ApiOperation({ summary: 'Actualizar configuración funcional del tenant' })
  @ApiResponse({ status: 200, description: 'Configuración actualizada.' })
  @ApiResponse({ status: 409, description: TENANT_UPDATE_IN_PROGRESS_DESCRIPTION })
  async updateSettings(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTenantSettingsDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<{ data: TenantSettingsResponseDto }> {
    const data = await this.tenantService.updateSettings(id, dto, user.sub);
    return { data };
  }

  /**
   * PATCH /api/v1/tenants/:id
   * Actualiza parcialmente un tenant (nombre, status, email, limites).
   * slug y schemaName son inmutables post-creacion.
   * Solo SYSTEM_ADMIN.
   */
  @PlatformAudience(PlatformRole.SYSTEM_ADMIN)
  @Patch(':id')
  @Roles(PlatformRole.SYSTEM_ADMIN)
  @ApiOperation({ summary: 'Actualizar datos del tenant (slug y schema son inmutables)' })
  @ApiResponse({ status: 200, description: 'Tenant actualizado.' })
  @ApiResponse({
    status: 400,
    description:
      'Datos inválidos. `settings` es un cambio parcial que se fusiona con lo guardado: admite timezone (IANA), currency, language, country, fiberInstallationThresholdMeters y features (billing, mfa_required_all); rechaza otras claves y valores nulos.',
  })
  @ApiResponse({
    status: 409,
    description:
      'Transición de estado no permitida (code=TENANT_STATUS_TRANSITION_NOT_ALLOWED). DT-4 v1.1 §8.4. ' +
      TENANT_UPDATE_IN_PROGRESS_DESCRIPTION,
  })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTenantDto,
  ): Promise<{ data: TenantResponseDto }> {
    const tenant = await this.tenantService.update(id, dto);
    return { data: tenant };
  }

  /**
   * PATCH /api/v1/tenants/:id/suspend
   * Suspende un tenant para bloquear acceso operativo inmediato.
   */
  @PlatformAudience(PlatformRole.SYSTEM_ADMIN)
  @Patch(':id/suspend')
  @Roles(PlatformRole.SYSTEM_ADMIN)
  @ApiOperation({ summary: 'Suspender tenant — bloquea acceso operativo inmediato' })
  @ApiResponse({ status: 200, description: 'Tenant suspendido.' })
  @ApiResponse({
    status: 409,
    description:
      'Transición de estado no permitida (code=TENANT_STATUS_TRANSITION_NOT_ALLOWED). DT-4 v1.1 §8.4. ' +
      TENANT_UPDATE_IN_PROGRESS_DESCRIPTION,
  })
  async suspend(@Param('id', ParseUUIDPipe) id: string): Promise<{ data: TenantResponseDto }> {
    const tenant = await this.tenantService.suspend(id);
    return { data: tenant };
  }

  /**
   * PATCH /api/v1/tenants/:id/activate
   * Reactiva un tenant cuando la operación de plataforma lo autoriza.
   */
  @PlatformAudience(PlatformRole.SYSTEM_ADMIN)
  @Patch(':id/activate')
  @Roles(PlatformRole.SYSTEM_ADMIN)
  @ApiOperation({ summary: 'Reactivar tenant suspendido, inactivo o marcado para eliminación' })
  @ApiResponse({ status: 200, description: 'Tenant reactivado.' })
  @ApiResponse({
    status: 409,
    description:
      'Transición de estado no permitida (code=TENANT_STATUS_TRANSITION_NOT_ALLOWED). DT-4 v1.1 §8.4. ' +
      TENANT_UPDATE_IN_PROGRESS_DESCRIPTION,
  })
  async activate(@Param('id', ParseUUIDPipe) id: string): Promise<{ data: TenantResponseDto }> {
    const tenant = await this.tenantService.activate(id);
    return { data: tenant };
  }

  /**
   * PATCH /api/v1/tenants/:id/retry-provisioning
   * Reintenta el provisioning de un tenant en estado PROVISIONING o PROVISIONING_FAILED
   * (DT-4 v1.1 §8.2; la guarda vive en TenantProvisioningService).
   */
  @PlatformAudience(PlatformRole.SYSTEM_ADMIN)
  @Patch(':id/retry-provisioning')
  @Roles(PlatformRole.SYSTEM_ADMIN)
  @ApiOperation({ summary: 'Reintentar provisioning de tenant fallido' })
  @ApiResponse({ status: 200, description: 'Provisioning reencolado.' })
  @ApiResponse({
    status: 409,
    description:
      'Estado no reintentable (code=TENANT_NOT_RETRYABLE) o job en curso ' +
      '(code=TENANT_PROVISIONING_IN_PROGRESS). DT-4 v1.1 §8.2. ' +
      TENANT_UPDATE_IN_PROGRESS_DESCRIPTION,
  })
  async retryProvisioning(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ data: TenantResponseDto }> {
    const tenant = await this.tenantService.findOne(id);
    const updatedTenant = await this.provisioningService.retryProvisioning(
      tenant.id,
      tenant.schemaName,
      tenant.slug,
    );
    return { data: updatedTenant };
  }

  // `POST /tenants/:id/bootstrap-admin-credentials` se eliminó (contraseña fija compartida).
  // La credencial del administrador se emite con `POST /tenants/:id/admin-recovery`
  // (módulo de usuarios; ADR-120 D-7.4), que la muestra una sola vez.

  /**
   * DELETE /api/v1/tenants/:id
   * Marca el tenant como inactivo y eliminado logicamente.
   * El schema PostgreSQL queda retenido para recuperación/auditoría.
   */
  @PlatformAudience(PlatformRole.SYSTEM_ADMIN)
  @Delete(':id')
  @Roles(PlatformRole.SYSTEM_ADMIN)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Eliminar lógicamente un tenant' })
  @ApiResponse({ status: 204, description: 'Tenant marcado como eliminado.' })
  @ApiResponse({ status: 404, description: 'Tenant no encontrado.' })
  @ApiResponse({ status: 409, description: TENANT_UPDATE_IN_PROGRESS_DESCRIPTION })
  async delete(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.tenantService.delete(id);
  }

  private parseTenantStatus(status: string): TenantStatus {
    if (Object.values(TenantStatus).includes(status as TenantStatus)) {
      return status as TenantStatus;
    }

    throw new BadRequestException('status inválido para listado de tenants.');
  }
}

documentRoutePermissions(TenantController);
