import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PlatformRole, AccessPermissionKey } from '@iwana/shared';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { Permissions } from '../../access-control/decorators/permissions.decorator';
import { PermissionsGuard } from '../../access-control/guards/permissions.guard';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { ZodBodyValidationPipe } from '../pipes/zod-body-validation.pipe';
import { AttributionsService } from './attributions.service';
import { CreateAttributionDto, CreateAttributionSchema } from './dto/create-attribution.dto';
import { RevokeAttributionDto, RevokeAttributionSchema } from './dto/revoke-attribution.dto';
import { AudienceGuard } from '../../auth/guards/audience.guard';
import { TenantAudience } from '../../auth/decorators/audience.decorator';
import { documentRoutePermissions } from '../../access-control/decorators/document-route-permissions';

@ApiTags('crm')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, AudienceGuard, RolesGuard, PermissionsGuard)
@Controller('crm/expedientes/:id/attribution')
@TenantAudience(PlatformRole.SYSTEM_ADMIN)
export class AttributionsController {
  constructor(private readonly attributionsService: AttributionsService) {}

  @Post()
  @Permissions(AccessPermissionKey.CRM_EXPEDIENTES_ATTRIBUTION_MANAGE)
  @ApiOperation({ summary: 'Crear o reatribuir originador comercial del expediente' })
  async create(
    @Param('id', ParseUUIDPipe) expedienteId: string,
    @Body(new ZodBodyValidationPipe(CreateAttributionSchema)) dto: CreateAttributionDto,
    @CurrentUser() user: JwtPayload,
  ) {
    const data = await this.attributionsService.createAttribution(expedienteId, dto, user.sub);
    return { data };
  }

  @Get()
  @Permissions(AccessPermissionKey.CRM_EXPEDIENTES_ATTRIBUTION_READ)
  @ApiOperation({ summary: 'Obtener atribución activa del expediente' })
  async getCurrent(@Param('id', ParseUUIDPipe) expedienteId: string) {
    const data = await this.attributionsService.getCurrentAttribution(expedienteId);
    return { data };
  }

  @Delete()
  @Permissions(AccessPermissionKey.CRM_EXPEDIENTES_ATTRIBUTION_MANAGE)
  @ApiOperation({ summary: 'Revocar atribución activa del expediente' })
  async revoke(
    @Param('id', ParseUUIDPipe) expedienteId: string,
    @Body(new ZodBodyValidationPipe(RevokeAttributionSchema)) dto: RevokeAttributionDto,
    @CurrentUser() user: JwtPayload,
  ) {
    const data = await this.attributionsService.revokeAttribution(
      expedienteId,
      dto.reason,
      user.sub,
    );
    return { data };
  }

  @Get('history')
  @Permissions(AccessPermissionKey.CRM_EXPEDIENTES_ATTRIBUTION_READ)
  @ApiOperation({ summary: 'Obtener historial de atribuciones del expediente' })
  async getHistory(@Param('id', ParseUUIDPipe) expedienteId: string) {
    const data = await this.attributionsService.getAttributionHistory(expedienteId);
    return { data };
  }
}

documentRoutePermissions(AttributionsController);
