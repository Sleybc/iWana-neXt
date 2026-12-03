import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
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
import { CrmListLimitPipe, CrmListPagePipe } from '../pipes/crm-list-pagination.pipe';
import { ResponsibilitiesService } from './responsibilities.service';
import { UpdateResponsibilityDto, UpdateResponsibilitySchema } from './dto';
import { AudienceGuard } from '../../auth/guards/audience.guard';
import { TenantAudience } from '../../auth/decorators/audience.decorator';
import { documentRoutePermissions } from '../../access-control/decorators/document-route-permissions';

@ApiTags('crm')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, AudienceGuard, RolesGuard, PermissionsGuard)
@Controller('crm/expedientes')
@TenantAudience(PlatformRole.SYSTEM_ADMIN)
export class ResponsibilitiesController {
  constructor(private readonly responsibilitiesService: ResponsibilitiesService) {}

  @Get(':id/responsibility')
  @Permissions(AccessPermissionKey.CRM_EXPEDIENTES_RESPONSIBILITY_READ)
  @ApiOperation({ summary: 'Obtener responsable operativo actual del expediente' })
  async getResponsibility(@Param('id', ParseUUIDPipe) id: string) {
    const data = await this.responsibilitiesService.getResponsibility(id);
    return { data };
  }

  @Patch(':id/responsibility')
  @Permissions(AccessPermissionKey.CRM_EXPEDIENTES_RESPONSIBILITY_MANAGE)
  @ApiOperation({ summary: 'Reasignar responsable operativo del expediente' })
  async updateResponsibility(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodBodyValidationPipe(UpdateResponsibilitySchema)) dto: UpdateResponsibilityDto,
    @CurrentUser() user: JwtPayload,
  ) {
    const data = await this.responsibilitiesService.updateResponsibility(id, dto, user.sub);
    return { data };
  }

  @Get(':id/responsibility/history')
  @Permissions(AccessPermissionKey.CRM_EXPEDIENTES_RESPONSIBILITY_READ)
  @ApiOperation({ summary: 'Obtener historial operativo de reasignaciones del expediente' })
  async getResponsibilityHistory(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('page', CrmListPagePipe) page?: number,
    @Query('limit', CrmListLimitPipe) limit?: number,
  ) {
    const result = await this.responsibilitiesService.getResponsibilityHistory(id, page, limit);
    return { data: result.data, total: result.total };
  }
}

documentRoutePermissions(ResponsibilitiesController);
