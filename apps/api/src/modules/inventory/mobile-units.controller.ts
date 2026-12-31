import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Ip,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { AccessPermissionKey, CreateMobileUnitSchema, UpdateMobileUnitSchema } from '@iwana/shared';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { Permissions } from '../access-control/decorators/permissions.decorator';
import { RequestPermissions } from '../access-control/decorators/request-permissions.decorator';
import { PermissionsGuard } from '../access-control/guards/permissions.guard';
import { SkipAudit } from '../audit/decorators/skip-audit.decorator';
import { TenantAudience } from '../auth/decorators/audience.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AudienceGuard } from '../auth/guards/audience.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import {
  CreateMobileUnitDto,
  ListMobileUnitsQueryDto,
  ListMobileUnitsQuerySchema,
  MobileUnitCandidatesResponseDto,
  MobileUnitDetailDto,
  MobileUnitListResponseDto,
  MobileUnitRespondersPreviewDto,
  MobileUnitRespondersQueryDto,
  MobileUnitRespondersQuerySchema,
  UpdateMobileUnitDto,
} from './dto/mobile-units.dto';
import { MobileUnitService, type MobileUnitActor } from './services/mobile-unit.service';
import { WriteOffRespondersService } from './services/write-off-responders.service';
import { canReadResponders } from './utils/write-off-responders-access';

const TEAM_NOTE =
  'Integrantes, ausencias, relevos, entregas e historial solo llegan con `inventory.mobile_units.manage`.';

export function toMobileUnitActor(
  user: JwtPayload,
  ip: string,
  userAgent: string | undefined,
): MobileUnitActor {
  return {
    userId: user.sub,
    sessionJti: user.jti,
    ipAddress: ip,
    userAgent: userAgent?.slice(0, 512) ?? null,
  };
}

/**
 * Unidades móviles (ADR-123). La auditoría la escribe el servicio en la misma transacción y solo
 * con identificadores; la automática guardaría los nombres de la respuesta.
 */
@ApiTags('inventory')
@ApiBearerAuth('access-token')
@TenantAudience()
@UseGuards(JwtAuthGuard, AudienceGuard, PermissionsGuard)
@SkipAudit()
@Controller('inventory/mobile-units')
export class MobileUnitsController {
  constructor(
    private readonly mobileUnits: MobileUnitService,
    private readonly responders: WriteOffRespondersService,
  ) {}

  @Get()
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_READ)
  @ApiOperation({ summary: 'Unidades móviles activas', description: TEAM_NOTE })
  @ApiOkResponse({ type: MobileUnitListResponseDto })
  list(
    @Query(new ZodValidationPipe(ListMobileUnitsQuerySchema)) query: ListMobileUnitsQueryDto,
    @RequestPermissions() permissions: readonly AccessPermissionKey[] | undefined,
  ) {
    return this.mobileUnits.list(ListMobileUnitsQuerySchema.parse(query), permissions);
  }

  @Get('people')
  @Permissions(AccessPermissionKey.INVENTORY_MOBILE_UNITS_MANAGE)
  @ApiOperation({ summary: 'Técnicos y contratistas, con el motivo si hoy no pueden entrar' })
  @ApiOkResponse({ type: MobileUnitCandidatesResponseDto })
  listPeople() {
    return this.mobileUnits.listPeople();
  }

  @Get(':id')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_READ)
  @ApiOperation({ summary: 'Una unidad móvil y lo que tiene', description: TEAM_NOTE })
  @ApiOkResponse({ type: MobileUnitDetailDto })
  @ApiResponse({ status: 404, description: 'La unidad no existe.' })
  get(
    @Param('id', ParseUUIDPipe) id: string,
    @RequestPermissions() permissions: readonly AccessPermissionKey[] | undefined,
  ) {
    return this.mobileUnits.get(id, permissions);
  }

  @Get(':id/responders')
  @Permissions(AccessPermissionKey.INVENTORY_STOCK_MANAGE)
  @ApiOperation({
    summary: 'Quiénes respondían en una fecha, antes de solicitar la baja',
    description: 'No comprueba si lo perdido estaba en la unidad: eso se valida al solicitarla.',
  })
  @ApiOkResponse({ type: MobileUnitRespondersPreviewDto })
  @ApiResponse({ status: 400, description: 'Falta la fecha, no es válida o es futura.' })
  @ApiResponse({ status: 404, description: 'La unidad no existe.' })
  previewResponders(
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(MobileUnitRespondersQuerySchema))
    query: MobileUnitRespondersQueryDto,
    @RequestPermissions() permissions: readonly AccessPermissionKey[] | undefined,
  ) {
    return this.responders.preview(id, query, canReadResponders(permissions));
  }

  @Post()
  @Permissions(AccessPermissionKey.INVENTORY_MOBILE_UNITS_MANAGE)
  @ApiOperation({ summary: 'Crear una unidad móvil con su responsable, auxiliares y vehículo' })
  @ApiCreatedResponse({ type: MobileUnitDetailDto })
  @ApiResponse({
    status: 400,
    description:
      'Persona que no puede integrarla por su categoría o estado, o vehículo que no puede salir.',
  })
  @ApiResponse({ status: 409, description: 'Una persona ya está en otra unidad o apoya a otra.' })
  create(
    @Body(new ZodValidationPipe(CreateMobileUnitSchema)) body: CreateMobileUnitDto,
    @CurrentUser() user: JwtPayload,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.mobileUnits.create(body, toMobileUnitActor(user, ip, userAgent));
  }

  @Patch(':id')
  @Permissions(AccessPermissionKey.INVENTORY_MOBILE_UNITS_MANAGE)
  @ApiOperation({ summary: 'Cambiar el nombre o el vehículo de una unidad móvil' })
  @ApiOkResponse({ type: MobileUnitDetailDto })
  @ApiResponse({ status: 400, description: 'El vehículo no es un equipo con serial de la unidad.' })
  @ApiResponse({ status: 404, description: 'La unidad no existe.' })
  @ApiResponse({ status: 409, description: 'La unidad está cerrada.' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(UpdateMobileUnitSchema)) body: UpdateMobileUnitDto,
    @CurrentUser() user: JwtPayload,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.mobileUnits.update(id, body, toMobileUnitActor(user, ip, userAgent));
  }

  @Post(':id/close')
  @HttpCode(200)
  @Permissions(AccessPermissionKey.INVENTORY_MOBILE_UNITS_MANAGE)
  @ApiOperation({ summary: 'Cerrar una unidad móvil vacía' })
  @ApiOkResponse({ type: MobileUnitDetailDto })
  @ApiResponse({ status: 404, description: 'La unidad no existe.' })
  @ApiResponse({
    status: 409,
    description: 'Ya está cerrada, tiene contenido, o tiene un relevo, apoyo o ausencia abiertos.',
  })
  close(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: JwtPayload,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.mobileUnits.close(id, toMobileUnitActor(user, ip, userAgent));
  }
}
