import { Controller, Get, Param, ParseUUIDPipe, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { AccessPermissionKey, type SubscriberUpcomingVisitsResponse } from '@iwana/shared';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Permissions } from '../access-control/decorators/permissions.decorator';
import { documentRoutePermissions } from '../access-control/decorators/document-route-permissions';
import { PermissionsGuard } from '../access-control/guards/permissions.guard';
import { RequestPermissions } from '../access-control/decorators/request-permissions.decorator';
import { projectVisitRequestSubscriberData } from './services/visit-request-subscriber-projection';
import { SubscriberUpcomingVisitsService } from './services/subscriber-upcoming-visits.service';
import { SUBSCRIBER_UPCOMING_VISITS_OPENAPI } from './subscriber-upcoming-visits.openapi';
import { AudienceGuard } from '../auth/guards/audience.guard';
import { TenantAudience } from '../auth/decorators/audience.decorator';

/** Visitas del suscriptor para la pestaña Soporte (spec 2026-11-20 v1.1, bloque I, H13). */
@ApiTags('wfm')
@ApiBearerAuth('access-token')
@Controller('wfm/subscribers')
@UseGuards(JwtAuthGuard, AudienceGuard, PermissionsGuard)
@TenantAudience()
export class WfmSubscriberVisitsController {
  constructor(private readonly upcomingVisitsService: SubscriberUpcomingVisitsService) {}

  @Get(':subscriberId/upcoming-visits')
  // Ola 8 (SR8-06): visitas de cualquier origen y de todo el personal: despacho, no agenda propia.
  @Permissions(AccessPermissionKey.WFM_DISPATCH_READ)
  @ApiOperation({
    summary: 'Listar las visitas activas del suscriptor, de cualquier origen',
    description:
      'Solicitudes y eventos activos vinculados al suscriptor, a su expediente CRM, a sus contratos o a sus tickets (resueltos por puerto de Assurance). Una fila por visita; tope de 50 con `truncated`. Exige wfm.dispatch.read; el tenant sale del JWT.',
  })
  @ApiParam({ name: 'subscriberId', format: 'uuid' })
  @ApiOkResponse({ schema: SUBSCRIBER_UPCOMING_VISITS_OPENAPI })
  @ApiResponse({ status: 400, description: 'subscriberId no es UUID' })
  @ApiResponse({
    status: 403,
    description: 'Token de plataforma o sin el permiso wfm.dispatch.read',
  })
  async listUpcomingVisits(
    @Param('subscriberId', ParseUUIDPipe) subscriberId: string,
    @RequestPermissions() permissions: readonly string[] | undefined,
  ): Promise<SubscriberUpcomingVisitsResponse> {
    // SECD2-02: la dirección de cada visita sigue el grupo `crm.subscribers.address.list`.
    const page = await this.upcomingVisitsService.list(subscriberId);
    return {
      ...page,
      items: page.items.map((item) => projectVisitRequestSubscriberData(item, permissions, 'list')),
    };
  }
}

documentRoutePermissions(WfmSubscriberVisitsController);
