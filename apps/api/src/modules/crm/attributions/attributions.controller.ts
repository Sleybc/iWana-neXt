import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AuditOmitResponseFields } from '../../audit/decorators/audit-omit-response-fields.decorator';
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
import { AttributionsService } from './attributions.service';
import { CreateAttributionDto, CreateAttributionSchema } from './dto/create-attribution.dto';
import { RevokeAttributionDto, RevokeAttributionSchema } from './dto/revoke-attribution.dto';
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

const BLOCKED_WRITE_RESPONSE = {
  status: 409,
  description: 'PRIVACY_DATA_BLOCKED o PRIVACY_TITULAR_ANONYMIZED: el titular no admite cambios.',
};

@ApiTags('crm')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, AudienceGuard, RolesGuard, PermissionsGuard)
@Controller('crm/expedientes/:id/attribution')
@TenantAudience(PlatformRole.SYSTEM_ADMIN)
export class AttributionsController {
  constructor(
    private readonly attributionsService: AttributionsService,
    private readonly access: ExpedienteSubresourceAccess,
  ) {}

  @Post()
  @GuardBlockedTitular()
  // La nota es texto libre sobre el titular: no se copia a la auditoría, que es de solo escritura.
  @AuditOmitResponseFields('notes', 'revokedReason')
  @ApiResponse(BLOCKED_WRITE_RESPONSE)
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
  @BlockedDataReadAlternative()
  @ApiResponse(READ_FORBIDDEN_RESPONSE)
  @ApiResponse(READ_NOT_FOUND_RESPONSE)
  @ApiResponse(READ_UNAVAILABLE_RESPONSE)
  @Permissions(AccessPermissionKey.CRM_EXPEDIENTES_ATTRIBUTION_READ)
  @UseInterceptors(CrmPersonalDataInterceptor)
  @ApiOperation({ summary: 'Obtener atribución activa del expediente' })
  async getCurrent(
    @Param('id', ParseUUIDPipe) expedienteId: string,
    @CurrentUser() user: JwtPayload,
    @RequestPermissions() permissions: readonly AccessPermissionKey[] | undefined,
  ) {
    const access = await this.access.assertRead(
      expedienteId,
      permissions,
      AccessPermissionKey.CRM_EXPEDIENTES_ATTRIBUTION_READ,
    );
    const data = await this.attributionsService.getCurrentAttribution(expedienteId);
    await this.access.auditBlockedRead(expedienteId, user, access, data ? 1 : 0);
    return { data };
  }

  @Delete()
  @GuardBlockedTitular()
  @UseInterceptors(CrmPersonalDataInterceptor)
  @ApiResponse(BLOCKED_WRITE_RESPONSE)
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
  @BlockedDataReadAlternative()
  @ApiResponse(READ_FORBIDDEN_RESPONSE)
  @ApiResponse(READ_NOT_FOUND_RESPONSE)
  @ApiResponse(READ_UNAVAILABLE_RESPONSE)
  @Permissions(AccessPermissionKey.CRM_EXPEDIENTES_ATTRIBUTION_READ)
  @UseInterceptors(CrmPersonalDataInterceptor)
  @ApiOperation({ summary: 'Obtener historial de atribuciones del expediente' })
  async getHistory(
    @Param('id', ParseUUIDPipe) expedienteId: string,
    @CurrentUser() user: JwtPayload,
    @RequestPermissions() permissions: readonly AccessPermissionKey[] | undefined,
  ) {
    const access = await this.access.assertRead(
      expedienteId,
      permissions,
      AccessPermissionKey.CRM_EXPEDIENTES_ATTRIBUTION_READ,
    );
    const data = await this.attributionsService.getAttributionHistory(expedienteId);
    await this.access.auditBlockedRead(expedienteId, user, access, data.length);
    return { data };
  }
}

documentRoutePermissions(AttributionsController);
