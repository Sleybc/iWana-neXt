import { Controller, Get, UseGuards } from '@nestjs/common';
import { AccessPermissionKey, PrivacyInventory, privacyInventorySchema } from '@iwana/shared';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Permissions } from '../../access-control/decorators/permissions.decorator';
import { PermissionsGuard } from '../../access-control/guards/permissions.guard';
import { AuditEntity } from '../../audit/decorators/audit-entity.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { privacyInventoryResponseSchema } from '../privacy-openapi.schemas';
import { PrivacyInventoryService } from './inventory.service';
import { AudienceGuard } from '../../auth/guards/audience.guard';
import { TenantAudience } from '../../auth/decorators/audience.decorator';

@ApiTags('privacy')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, AudienceGuard, PermissionsGuard)
@AuditEntity('PrivacyInventory')
@Controller('privacy/inventory')
@TenantAudience()
export class PrivacyInventoryController {
  constructor(private readonly inventoryService: PrivacyInventoryService) {}

  @Get()
  @Permissions(AccessPermissionKey.PRIVACY_READ)
  @ApiOperation({ summary: 'Consultar el inventario declarativo de datos personales' })
  @ApiOkResponse({
    description: 'Inventario declarativo sin conteos de registros.',
    schema: privacyInventoryResponseSchema,
  })
  @ApiUnauthorizedResponse({ description: 'La sesión no es válida.' })
  @ApiForbiddenResponse({ description: 'El rol o permiso no permite esta acción.' })
  async getInventory(): Promise<{ data: PrivacyInventory }> {
    const data = privacyInventorySchema.parse(await this.inventoryService.getInventory());
    return { data };
  }
}
