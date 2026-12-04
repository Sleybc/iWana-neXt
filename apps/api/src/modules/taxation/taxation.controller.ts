import {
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
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiExtraModels, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Permissions } from '../access-control/decorators/permissions.decorator';
import { documentRoutePermissions } from '../access-control/decorators/document-route-permissions';
import { PermissionsGuard } from '../access-control/guards/permissions.guard';
import { AccessPermissionKey, PlatformRole } from '@iwana/shared';
import { TaxDefinitionService } from './services/tax-definition.service';
import {
  CreateTaxDefinitionInput,
  ListTaxDefinitionQueryDto,
  TaxationListMetaDto,
  UpdateTaxDefinitionInput,
} from './dto';
import { TaxDefinition } from './entities/tax-definition.entity';
import { TaxationPaginatedResult } from '../../common/pagination';
import { AudienceGuard } from '../auth/guards/audience.guard';
import { TenantAudience } from '../auth/decorators/audience.decorator';

/**
 * Controlador de gestión de definiciones tributarias por tenant.
 *
 * Todos los endpoints requieren JWT válido y resolución de tenant por TenantMiddleware.
 *
 * Accesos:
 * - GET: `taxation.read`; POST, PATCH: `taxation.manage`
 * - DELETE: `taxation.definitions.delete` (solo categorías de máxima autoridad)
 *
 * Reglas:
 * - CREATE siempre fuerza origin=CUSTOM.
 *
 * HLD-MOD07-TRIBUTACION §5 — Endpoints REST versionada
 */
@ApiTags('taxation')
@ApiBearerAuth('access-token')
@ApiExtraModels(TaxationListMetaDto)
@UseGuards(JwtAuthGuard, AudienceGuard, RolesGuard, PermissionsGuard)
@Controller('taxation')
@TenantAudience(PlatformRole.SYSTEM_ADMIN)
export class TaxationController {
  constructor(private readonly taxDefinitionService: TaxDefinitionService) {}

  /**
   * Lista definiciones tributarias con filtros y paginación cursor (ADR-064).
   * Por defecto excluye inactivas; usar `isActive=false` para incluirlas.
   */
  @Get('definitions')
  @Permissions(AccessPermissionKey.TAXATION_READ)
  @ApiOperation({
    summary: 'Listar definiciones tributarias del tenant con filtros',
    description:
      'ADR-064: limit default 20, max 100; meta.nextCursor + meta.total. Orden: code ASC, id ASC. ' +
      'Filtros: category, context, origin, isActive.',
  })
  @ApiResponse({
    status: 200,
    description: 'Respuesta `{ data, meta: { nextCursor, total } }`.',
  })
  @ApiResponse({ status: 401, description: 'Token inválido o expirado.' })
  async findAll(
    @Query() query: ListTaxDefinitionQueryDto,
  ): Promise<TaxationPaginatedResult<TaxDefinition>> {
    return this.taxDefinitionService.findAll(query);
  }

  /**
   * Obtiene una definición tributaria por ID.
   */
  @Get('definitions/:id')
  @Permissions(AccessPermissionKey.TAXATION_READ)
  @ApiOperation({ summary: 'Obtener definición tributaria por ID' })
  @ApiResponse({ status: 200, description: 'Definición tributaria encontrada.' })
  @ApiResponse({ status: 401, description: 'Token inválido o expirado.' })
  @ApiResponse({ status: 404, description: 'Definición no encontrada.' })
  async findOne(@Param('id', ParseUUIDPipe) id: string): Promise<{ data: TaxDefinition }> {
    const data = await this.taxDefinitionService.findOne(id);
    return { data };
  }

  /**
   * Crea una nueva definición tributaria con origen CUSTOM.
   * Valida unicidad del código (case-insensitive, normalizado a UPPER).
   */
  @Post('definitions')
  @Permissions(AccessPermissionKey.TAXATION_MANAGE)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Crear definición tributaria personalizada (origen CUSTOM)' })
  @ApiResponse({ status: 201, description: 'Definición tributaria creada exitosamente.' })
  @ApiResponse({ status: 400, description: 'Datos inválidos o código duplicado.' })
  @ApiResponse({ status: 401, description: 'Token inválido o expirado.' })
  async create(@Body() dto: CreateTaxDefinitionInput): Promise<{ data: TaxDefinition }> {
    const data = await this.taxDefinitionService.create(dto);
    return { data };
  }

  /**
   * Actualiza una definición tributaria existente.
   */
  @Patch('definitions/:id')
  @Permissions(AccessPermissionKey.TAXATION_MANAGE)
  @ApiOperation({ summary: 'Actualizar definición tributaria' })
  @ApiResponse({ status: 200, description: 'Definición tributaria actualizada exitosamente.' })
  @ApiResponse({ status: 400, description: 'Datos inválidos.' })
  @ApiResponse({ status: 401, description: 'Token inválido o expirado.' })
  @ApiResponse({ status: 404, description: 'Definición no encontrada.' })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTaxDefinitionInput,
  ): Promise<{ data: TaxDefinition }> {
    const data = await this.taxDefinitionService.update(id, dto);
    return { data };
  }

  /**
   * Elimina (soft delete) una definición tributaria.
   * Exige `taxation.definitions.delete`, que solo traen las categorías de máxima autoridad.
   */
  @Delete('definitions/:id')
  @Permissions(AccessPermissionKey.TAXATION_DEFINITIONS_DELETE)
  @ApiOperation({ summary: 'Eliminar definición tributaria' })
  @ApiResponse({ status: 200, description: 'Definición tributaria desactivada exitosamente.' })
  @ApiResponse({ status: 401, description: 'Token inválido o expirado.' })
  @ApiResponse({ status: 404, description: 'Definición no encontrada.' })
  async softDelete(@Param('id', ParseUUIDPipe) id: string): Promise<{ message: string }> {
    await this.taxDefinitionService.softDelete(id);
    return { message: 'Definición de impuesto desactivada' };
  }
}

documentRoutePermissions(TaxationController);
