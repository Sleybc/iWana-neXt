import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiExtraModels, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PlatformRole,
  CatalogItemType,
  CustomerSegment,
  PlanPermanenceOfferUpdateSchema,
  type PlanPermanenceOffer,
  type PlanPermanenceOfferUpdate,
} from '@iwana/shared';
import { AccessPermissionKey, UserRole } from '@iwana/shared';
import { Roles } from '../../auth/decorators/roles.decorator';
import { Permissions } from '../../access-control/decorators/permissions.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../access-control/guards/permissions.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { CatalogService } from '../services/catalog.service';
import { PriceHistoryService } from '../services/price-history.service';
import { PlanPermanenceService } from '../services/plan-permanence.service';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
import { SkipAudit } from '../../audit/decorators/skip-audit.decorator';
import {
  CreateCatalogItemDto,
  CreatePlanCatalogItemDto,
  CreateProductCatalogItemDto,
  CreateServiceCatalogItemDto,
} from '../dto/create-catalog-item.dto';
import { UpdateCatalogItemDto } from '../dto/update-catalog-item.dto';
import { CatalogQueryDto } from '../dto/catalog-query.dto';
import { CommercialListMetaDto } from '../dto/commercial-list-query.dto';
import { CreatePriceDto } from '../dto/create-price.dto';
import {
  COMMERCIAL_BILLING_WRITE_ROLES,
  COMMERCIAL_CATALOG_READ_ROLES,
  COMMERCIAL_CATALOG_WRITE_ROLES,
  COMMERCIAL_PRICE_READ_ROLES,
} from '../utils/commercial-roles';
import { AudienceGuard } from '../../auth/guards/audience.guard';
import { TenantAudience } from '../../auth/decorators/audience.decorator';

@ApiTags('commercial-catalog')
@ApiExtraModels(CommercialListMetaDto)
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, AudienceGuard, RolesGuard, PermissionsGuard)
@Controller('commercial/catalog')
@TenantAudience(PlatformRole.SYSTEM_ADMIN)
export class CatalogController {
  constructor(
    private readonly catalogService: CatalogService,
    private readonly priceHistoryService: PriceHistoryService,
    private readonly planPermanenceService: PlanPermanenceService,
  ) {}

  @Get()
  @Roles(...COMMERCIAL_CATALOG_READ_ROLES, UserRole.AUDITOR)
  @Permissions(AccessPermissionKey.COMMERCIAL_CATALOG_READ)
  @ApiOperation({
    summary: 'Listar ítems del catálogo con filtros y paginación cursor/page',
    description:
      'ADR-064/065: `limit` default 20, max 100; `cursor` o `page` (excluyentes). ' +
      '`total` = tamaño del conjunto filtrado; el cursor aplica después del filtro. ' +
      'Orden default: name ASC, id ASC. `sort` = CATEGORY_NAME | ACTIVE_NAME | RECENTLY_UPDATED ' +
      '(keyset coherente; cambiar sort reinicia cursor). ' +
      'Filtros servidor: `type`, `name`, `isActive`, `missingPrice`, `category` (productos), ' +
      '`missingVatConcept` (ítems legacy sin concepto fiscal), `model` (SALE|LOAN), ' +
      '`charge` (servicios). Planes en modo page: `sortBy`/`sortDir` y ' +
      '`sortableFields` de columnas de dato. Cada fila incluye vatConcept; los planes también incluyen ' +
      'networkType. Productos/servicios y modo cursor: `sortableFields: []`. ' +
      'Productos y servicios incluyen vatTreatment y vatLegalBasis (IVA propio; STANDARD 19 % por defecto); los planes incluyen installationVatTreatment e installationVatLegalBasis (IVA del cargo de instalación) y su internet sigue el estrato (ADR-093).',
  })
  @ApiResponse({
    status: 200,
    description: 'Envelope H-11 `{ data: { data, meta } }` (ListMeta mode page|cursor)',
  })
  async findAll(@Query() query: CatalogQueryDto) {
    // Envelope H-11 (igual Users): { data: { data, meta } } → el FE desenvuelve / normaliza.
    const result = await this.catalogService.findAll(query);
    return { data: result };
  }

  @Get(':id')
  @Roles(...COMMERCIAL_CATALOG_READ_ROLES, UserRole.AUDITOR)
  @Permissions(AccessPermissionKey.COMMERCIAL_CATALOG_READ)
  @ApiOperation({
    summary: 'Obtener ítem del catálogo por ID',
    description:
      'La respuesta incluye vatConcept; los planes también incluyen networkType. ' +
      'Productos y servicios incluyen vatTreatment y vatLegalBasis (IVA propio; STANDARD 19 % por defecto); los planes incluyen installationVatTreatment e installationVatLegalBasis (IVA del cargo de instalación) y su internet sigue el estrato (ADR-093).',
  })
  async findOne(@Param('id', ParseUUIDPipe) id: string) {
    const data = await this.catalogService.findOne(id);
    return { data };
  }

  @Post()
  @Roles(...COMMERCIAL_CATALOG_WRITE_ROLES)
  @Permissions(AccessPermissionKey.COMMERCIAL_CATALOG_MANAGE)
  @ApiOperation({
    summary: 'Crear ítem en el catálogo (plan, producto o servicio)',
    description:
      'Requiere vatConcept. Productos y servicios aceptan vatTreatment/vatLegalBasis; planes, ' +
      'installationVatTreatment/installationVatLegalBasis. EXEMPT o EXCLUDED exigen la base legal ' +
      '(400 VAT_LEGAL_BASIS_REQUIRED); un campo de otro tipo de ítem responde 400.',
  })
  @ApiResponse({ status: 201, description: 'Ítem creado exitosamente' })
  @ApiResponse({ status: 400, description: 'Datos inválidos o campos de detalle faltantes' })
  async create(@Body() dto: CreateCatalogItemDto) {
    const data = await this.catalogService.create(dto);
    return { data };
  }

  @Post('plans')
  @Roles(...COMMERCIAL_CATALOG_WRITE_ROLES)
  @Permissions(AccessPermissionKey.COMMERCIAL_CATALOG_MANAGE)
  @ApiOperation({
    summary: 'Crear plan comercial',
    description: 'networkType es opcional y usa FIXED por defecto; la respuesta incluye la red.',
  })
  async createPlan(@Body() dto: CreatePlanCatalogItemDto) {
    const data = await this.catalogService.create({ ...dto, type: CatalogItemType.PLAN });
    return { data };
  }

  @Post('products')
  @Roles(...COMMERCIAL_CATALOG_WRITE_ROLES)
  @Permissions(AccessPermissionKey.COMMERCIAL_CATALOG_MANAGE)
  @ApiOperation({ summary: 'Crear producto comercial' })
  async createProduct(@Body() dto: CreateProductCatalogItemDto) {
    const data = await this.catalogService.create({ ...dto, type: CatalogItemType.PRODUCT });
    return { data };
  }

  @Post('services')
  @Roles(...COMMERCIAL_CATALOG_WRITE_ROLES)
  @Permissions(AccessPermissionKey.COMMERCIAL_CATALOG_MANAGE)
  @ApiOperation({ summary: 'Crear servicio comercial adicional' })
  async createService(@Body() dto: CreateServiceCatalogItemDto) {
    const data = await this.catalogService.create({ ...dto, type: CatalogItemType.SERVICE });
    return { data };
  }

  @Patch(':id')
  @Roles(...COMMERCIAL_CATALOG_WRITE_ROLES)
  @Permissions(AccessPermissionKey.COMMERCIAL_CATALOG_MANAGE)
  @ApiOperation({
    summary: 'Actualizar ítem del catálogo',
    description:
      'vatConcept y, para planes, networkType son opcionales. La respuesta conserva ambos campos. ' +
      'vatTreatment/vatLegalBasis (productos y servicios) e installationVatTreatment/' +
      'installationVatLegalBasis (planes) son opcionales: omitidos conservan el valor; el cambio ' +
      'solo afecta contratos nuevos (el contrato congela el tratamiento al crearse).',
  })
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCatalogItemDto) {
    const data = await this.catalogService.update(id, dto);
    return { data };
  }

  @Delete(':id')
  @Roles(...COMMERCIAL_CATALOG_WRITE_ROLES)
  @Permissions(AccessPermissionKey.COMMERCIAL_CATALOG_MANAGE)
  @ApiOperation({ summary: 'Eliminar ítem del catálogo (soft delete)' })
  async remove(@Param('id', ParseUUIDPipe) id: string) {
    await this.catalogService.remove(id);
    return { message: 'Ítem eliminado' };
  }

  // ─── Precios SCD ─────────────────────────────────────────────────────────

  @Get(':id/prices')
  @Roles(...COMMERCIAL_PRICE_READ_ROLES, UserRole.AUDITOR)
  @Permissions(AccessPermissionKey.COMMERCIAL_CATALOG_READ)
  @ApiOperation({ summary: 'Historial de precios de un ítem' })
  async getPriceHistory(@Param('id', ParseUUIDPipe) id: string) {
    const data = await this.priceHistoryService.getPriceHistory(id);
    return { data };
  }

  @Get(':id/price')
  @Roles(...COMMERCIAL_PRICE_READ_ROLES, UserRole.AUDITOR)
  @Permissions(AccessPermissionKey.COMMERCIAL_CATALOG_READ)
  @ApiOperation({ summary: 'Precio vigente de un ítem para un segmento' })
  async getCurrentPrice(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('segment', new ParseEnumPipe(CustomerSegment)) segment: CustomerSegment,
  ) {
    const data = await this.priceHistoryService.getCurrentPrice(id, segment);
    return { data };
  }

  @Post(':id/prices')
  @Roles(...COMMERCIAL_BILLING_WRITE_ROLES)
  @Permissions(AccessPermissionKey.COMMERCIAL_CATALOG_MANAGE)
  @ApiOperation({ summary: 'Registrar nuevo precio (SCD Tipo 2)' })
  @ApiResponse({ status: 201, description: 'Precio creado y anterior cerrado atómicamente' })
  @ApiResponse({ status: 409, description: 'Precio idéntico ya vigente' })
  async createPrice(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreatePriceDto,
    @Request() req: { user: JwtPayload },
  ) {
    const data = await this.priceHistoryService.createPrice(id, dto, req.user.sub);
    return { data };
  }

  // ─── Oferta de permanencia sobre installation_fee (cierre de venta, bloque H; fase 2 D1) ─

  @Get(':id/permanence-offer')
  @Roles(...COMMERCIAL_CATALOG_READ_ROLES, UserRole.AUDITOR)
  @Permissions(AccessPermissionKey.COMMERCIAL_CATALOG_READ)
  @ApiOperation({
    summary: 'Oferta de permanencia del plan y su cargo de instalación vigente',
    description:
      'PlanPermanenceOffer (@iwana/shared). installationFee es el installation_fee vigente del plan ' +
      '(segmento RESIDENTIAL; null sin precio vigente). Sin oferta, months y ' +
      'discountedOrDeferredAmount van en null. ' +
      'La opción sin permanencia siempre existe en el contrato.',
  })
  @ApiResponse({ status: 404, description: 'Plan no encontrado en el tenant' })
  async getPermanenceOffer(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ data: PlanPermanenceOffer }> {
    const data = await this.planPermanenceService.getOfferOrThrow(id);
    return { data };
  }

  @Put(':id/permanence-offer')
  @Roles(...COMMERCIAL_CATALOG_WRITE_ROLES)
  @Permissions(AccessPermissionKey.COMMERCIAL_CATALOG_MANAGE)
  @SkipAudit()
  @ApiOperation({
    summary: 'Definir la oferta de permanencia del plan',
    description:
      'Cuerpo PlanPermanenceOfferUpdate (sin cargo: el cargo es el installation_fee del historial de ' +
      'precios). Con oferta, months 1..12 y 0 < discountedOrDeferredAmount ≤ installation_fee vigente ' +
      'de cada segmento del plan; sin oferta, ambos en null. Auditado como PlanPermanenceOffer.',
  })
  @ApiResponse({ status: 400, description: 'VALIDATION_ERROR' })
  @ApiResponse({
    status: 409,
    description: 'PERMANENCE_EXCEEDS_INSTALLATION_FEE | PLAN_INSTALLATION_FEE_REQUIRED',
  })
  @ApiResponse({ status: 404, description: 'Plan no encontrado en el tenant' })
  async updatePermanenceOffer(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(PlanPermanenceOfferUpdateSchema)) body: PlanPermanenceOfferUpdate,
    @Request() req: { user: JwtPayload },
  ): Promise<{ data: PlanPermanenceOffer }> {
    const data = await this.planPermanenceService.updateOffer(id, body, req.user.sub);
    return { data };
  }
}
