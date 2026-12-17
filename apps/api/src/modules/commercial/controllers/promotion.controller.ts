import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiExtraModels, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { PlatformRole, AccessPermissionKey } from '@iwana/shared';
import { Permissions } from '../../access-control/decorators/permissions.decorator';
import { documentRoutePermissions } from '../../access-control/decorators/document-route-permissions';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../access-control/guards/permissions.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { PromotionService } from '../services/promotion.service';
import { CreatePromotionDto, UpdatePromotionDto } from '../dto/promotion.dto';
import { CommercialListMetaDto } from '../dto/commercial-list-query.dto';
import { CommercialOfferListQueryDto } from '../dto/commercial-offer-list-query.dto';
import { AudienceGuard } from '../../auth/guards/audience.guard';
import { TenantAudience } from '../../auth/decorators/audience.decorator';

@ApiTags('commercial-promotions')
@ApiExtraModels(CommercialListMetaDto)
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, AudienceGuard, RolesGuard, PermissionsGuard)
@Controller('commercial/promotions')
@TenantAudience(PlatformRole.SYSTEM_ADMIN)
export class PromotionController {
  constructor(private readonly promotionService: PromotionService) {}

  @Get()
  @Permissions(AccessPermissionKey.COMMERCIAL_OFFERS_READ)
  @ApiOperation({
    summary: 'Listar promociones del tenant (paginación cursor)',
    description:
      'ADR-064: limit default 20, max 100; meta.nextCursor + meta.total. Orden: validFrom DESC, id DESC. ' +
      'Filtro `status`: `active` (default, solo activas), `inactive` o `all`. ' +
      'Filtro `offerStatus=expiring`: activas con vigencia ≤7 días o cerca del límite de usos (compatible con `status`; con `inactive` no devuelve filas).',
  })
  @ApiResponse({
    status: 200,
    description: 'Respuesta `{ data, meta: { nextCursor, total } }`',
  })
  async findAll(@Query() query: CommercialOfferListQueryDto) {
    return this.promotionService.findAll(query);
  }

  @Get(':id')
  @Permissions(AccessPermissionKey.COMMERCIAL_OFFERS_READ)
  @ApiOperation({ summary: 'Obtener promoción por ID' })
  async findOne(@Param('id', ParseUUIDPipe) id: string) {
    const data = await this.promotionService.findOne(id);
    return { data };
  }

  @Post()
  @Permissions(AccessPermissionKey.COMMERCIAL_PRICING_MANAGE)
  @ApiOperation({ summary: 'Crear promoción comercial' })
  @ApiResponse({ status: 201, description: 'Promoción creada' })
  @ApiResponse({ status: 409, description: 'Código de promoción ya existe en el tenant' })
  async create(@Body() dto: CreatePromotionDto, @Request() req: { user: JwtPayload }) {
    const data = await this.promotionService.create(dto, req.user.sub);
    return { data };
  }

  @Patch(':id')
  @Permissions(AccessPermissionKey.COMMERCIAL_PRICING_MANAGE)
  @ApiOperation({ summary: 'Actualizar promoción' })
  @ApiResponse({
    status: 409,
    description:
      'PROMOTION_USES_EXHAUSTED: se pidió activar una promoción inactiva que ya agotó sus usos (maxUses no es editable)',
  })
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdatePromotionDto) {
    const data = await this.promotionService.update(id, dto);
    return { data };
  }

  @Delete(':id')
  @Permissions(AccessPermissionKey.COMMERCIAL_PRICING_MANAGE)
  @ApiOperation({ summary: 'Desactivar promoción' })
  async deactivate(@Param('id', ParseUUIDPipe) id: string) {
    await this.promotionService.deactivate(id);
    return { message: 'Promoción desactivada' };
  }
}

documentRoutePermissions(PromotionController);
