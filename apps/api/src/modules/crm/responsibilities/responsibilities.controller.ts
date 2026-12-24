import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { BlockedDataReadAlternative } from '../../access-control/decorators/blocked-data-read-alternative.decorator';
import { RequestPermissions } from '../../access-control/decorators/request-permissions.decorator';
import { CrmPersonalDataInterceptor } from '../crm-personal-data.interceptor';
import { ExpedienteSubresourceAccess } from '../expedientes/expediente-subresource-access';
import { GuardBlockedTitular } from '../expedientes/guards/guard-blocked-titular.decorator';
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

const READ_FORBIDDEN_RESPONSE = {
  status: 403,
  description:
    'PRIVACY_DATA_BLOCKED o CRM_EXPEDIENTES_READ_REQUIRED: sin permiso para leer este expediente.',
};
const READ_NOT_FOUND_RESPONSE = { status: 404, description: 'Expediente no encontrado.' };
const READ_UNAVAILABLE_RESPONSE = {
  status: 503,
  description:
    'PRIVACY_MARKS_UNAVAILABLE o PRIVACY_AUDIT_UNAVAILABLE: no se pudo proteger la lectura.',
};

@ApiTags('crm')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, AudienceGuard, RolesGuard, PermissionsGuard)
@Controller('crm/expedientes')
@TenantAudience(PlatformRole.SYSTEM_ADMIN)
export class ResponsibilitiesController {
  constructor(
    private readonly responsibilitiesService: ResponsibilitiesService,
    private readonly access: ExpedienteSubresourceAccess,
  ) {}

  @Get(':id/responsibility')
  @BlockedDataReadAlternative()
  @ApiResponse(READ_FORBIDDEN_RESPONSE)
  @ApiResponse(READ_NOT_FOUND_RESPONSE)
  @ApiResponse(READ_UNAVAILABLE_RESPONSE)
  @Permissions(AccessPermissionKey.CRM_EXPEDIENTES_RESPONSIBILITY_READ)
  @UseInterceptors(CrmPersonalDataInterceptor)
  @ApiOperation({ summary: 'Obtener responsable operativo actual del expediente' })
  async getResponsibility(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: JwtPayload,
    @RequestPermissions() permissions: readonly AccessPermissionKey[] | undefined,
  ) {
    const access = await this.access.assertRead(
      id,
      permissions,
      AccessPermissionKey.CRM_EXPEDIENTES_RESPONSIBILITY_READ,
    );
    const data = await this.responsibilitiesService.getResponsibility(id);
    await this.access.auditBlockedRead(id, user, access, 1);
    return { data };
  }

  @Patch(':id/responsibility')
  @GuardBlockedTitular()
  @ApiResponse({
    status: 409,
    description: 'PRIVACY_DATA_BLOCKED o PRIVACY_TITULAR_ANONYMIZED: el titular no admite cambios.',
  })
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
  @BlockedDataReadAlternative()
  @ApiResponse(READ_FORBIDDEN_RESPONSE)
  @ApiResponse(READ_NOT_FOUND_RESPONSE)
  @ApiResponse(READ_UNAVAILABLE_RESPONSE)
  @Permissions(AccessPermissionKey.CRM_EXPEDIENTES_RESPONSIBILITY_READ)
  @UseInterceptors(CrmPersonalDataInterceptor)
  @ApiOperation({ summary: 'Obtener historial operativo de reasignaciones del expediente' })
  async getResponsibilityHistory(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: JwtPayload,
    @RequestPermissions() permissions: readonly AccessPermissionKey[] | undefined,
    @Query('page', CrmListPagePipe) page?: number,
    @Query('limit', CrmListLimitPipe) limit?: number,
  ) {
    const access = await this.access.assertRead(
      id,
      permissions,
      AccessPermissionKey.CRM_EXPEDIENTES_RESPONSIBILITY_READ,
    );
    const result = await this.responsibilitiesService.getResponsibilityHistory(id, page, limit);
    await this.access.auditBlockedRead(id, user, access, result.data.length);
    return { data: result.data, total: result.total };
  }
}

documentRoutePermissions(ResponsibilitiesController);
