import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PlatformRole, AccessPermissionKey } from '@iwana/shared';
import { Permissions } from '../../access-control/decorators/permissions.decorator';
import { RequestPermissions } from '../../access-control/decorators/request-permissions.decorator';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { documentRoutePermissions } from '../../access-control/decorators/document-route-permissions';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../access-control/guards/permissions.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { CommercialDashboardSummaryDto } from '../dto/dashboard-summary.dto';
import { CommercialDashboardService } from '../services/commercial-dashboard.service';
import { AudienceGuard } from '../../auth/guards/audience.guard';
import { TenantAudience } from '../../auth/decorators/audience.decorator';

@ApiTags('commercial-dashboard')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, AudienceGuard, RolesGuard, PermissionsGuard)
@Controller('commercial/dashboard')
@TenantAudience(PlatformRole.SYSTEM_ADMIN)
export class CommercialDashboardController {
  constructor(private readonly commercialDashboardService: CommercialDashboardService) {}

  @Get('summary')
  @Permissions(AccessPermissionKey.COMMERCIAL_CATALOG_READ)
  @ApiOperation({
    summary: 'Obtener KPIs del dashboard comercial',
    description:
      'Resumen operativo H8: conteos legacy + ofertas en riesgo, catálogo vendible, huecos de reglas y lista de atención (máx. 5). Sin PII. ' +
      'Sin `commercial.offers.read`, `attentionItems` y `recentChanges` no incluyen filas de combos ni promociones (los conteos sí).',
  })
  @ApiOkResponse({ type: CommercialDashboardSummaryDto })
  getSummary(
    @CurrentUser() actor: JwtPayload,
    @RequestPermissions() permissions: readonly string[] | undefined,
  ) {
    // Un token de plataforma no trae permisos efectivos (el guard lo deja pasar): ve todo.
    const canReadOffers =
      actor.type === 'platform' ||
      (permissions?.includes(AccessPermissionKey.COMMERCIAL_OFFERS_READ) ?? false);
    return this.commercialDashboardService.getSummary({ canReadOffers });
  }
}

documentRoutePermissions(CommercialDashboardController);
