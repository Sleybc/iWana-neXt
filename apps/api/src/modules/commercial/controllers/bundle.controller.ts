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
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiExtraModels,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { PlatformRole, AccessPermissionKey, CustomerSegment } from '@iwana/shared';
import { Permissions } from '../../access-control/decorators/permissions.decorator';
import { documentRoutePermissions } from '../../access-control/decorators/document-route-permissions';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../access-control/guards/permissions.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { BundleService } from '../services/bundle.service';
import { BundleListItemDto, CreateBundleDto, UpdateBundleDto } from '../dto/bundle.dto';
import { CommercialListMetaDto } from '../dto/commercial-list-query.dto';
import { CommercialOfferListQueryDto } from '../dto/commercial-offer-list-query.dto';
import { AudienceGuard } from '../../auth/guards/audience.guard';
import { TenantAudience } from '../../auth/decorators/audience.decorator';

@ApiTags('commercial-bundles')
@ApiExtraModels(BundleListItemDto, CommercialListMetaDto)
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, AudienceGuard, RolesGuard, PermissionsGuard)
@Controller('commercial/bundles')
@TenantAudience(PlatformRole.SYSTEM_ADMIN)
export class BundleController {
  constructor(private readonly bundleService: BundleService) {}

  @Get()
  @Permissions(AccessPermissionKey.COMMERCIAL_OFFERS_READ)
  @ApiOperation({
    summary: 'Listar bundles del tenant (paginación cursor)',
    description:
      'Incluye itemCount. ADR-064: limit default 20, max 100; meta.nextCursor + meta.total. Orden: name ASC, id ASC. ' +
      'Filtro `status`: `active` (default, solo activos), `inactive` o `all`. ' +
      'Filtro `offerStatus=expiring`: activos con vigencia en ≤7 días (compatible con `status`; con `inactive` no devuelve filas).',
  })
  @ApiResponse({
    status: 200,
    description: 'Respuesta `{ data, meta: { nextCursor, total } }` (ver BundleListItemDto).',
  })
  async findAll(@Query() query: CommercialOfferListQueryDto) {
    return this.bundleService.findAll(query);
  }

  @Get(':id')
  @Permissions(AccessPermissionKey.COMMERCIAL_OFFERS_READ)
  @ApiOperation({ summary: 'Obtener bundle por ID' })
  async findOne(@Param('id', ParseUUIDPipe) id: string) {
    const data = await this.bundleService.findOne(id);
    return { data };
  }

  @Post()
  @Permissions(AccessPermissionKey.COMMERCIAL_CATALOG_MANAGE)
  @ApiOperation({ summary: 'Crear bundle comercial' })
  @ApiResponse({ status: 201, description: 'Bundle creado' })
  @ApiResponse({ status: 400, description: 'Mínimo 2 ítems requeridos o ítems no activos' })
  async create(@Body() dto: CreateBundleDto) {
    const data = await this.bundleService.create(dto);
    return { data };
  }

  @Patch(':id')
  @Permissions(AccessPermissionKey.COMMERCIAL_CATALOG_MANAGE)
  @ApiOperation({ summary: 'Actualizar bundle' })
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateBundleDto) {
    const data = await this.bundleService.update(id, dto);
    return { data };
  }

  @Delete(':id')
  @Permissions(AccessPermissionKey.COMMERCIAL_CATALOG_MANAGE)
  @ApiOperation({ summary: 'Desactivar bundle' })
  async deactivate(@Param('id', ParseUUIDPipe) id: string) {
    await this.bundleService.deactivate(id);
    return { message: 'Bundle desactivado' };
  }

  @Get(':id/price')
  @Permissions(AccessPermissionKey.COMMERCIAL_PRICES_READ)
  @ApiOperation({
    summary:
      'Calcular precio dinámico del bundle para un segmento (con el precio base si falta el propio)',
  })
  @ApiQuery({ name: 'segment', enum: CustomerSegment, required: true })
  @ApiQuery({
    name: 'optionalItemIds',
    type: [String],
    required: false,
    description: 'UUIDs de ítems opcionales seleccionados',
  })
  async calculatePrice(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('segment', new ParseEnumPipe(CustomerSegment)) segment: CustomerSegment,
    @Query('optionalItemIds') optionalItemIds?: string[],
  ) {
    const data = await this.bundleService.calculatePrice(id, segment, optionalItemIds ?? []);
    return { data };
  }
}

documentRoutePermissions(BundleController);
