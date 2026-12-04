import { Body, Controller, Header, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBadRequestResponse,
  ApiBody,
  ApiForbiddenResponse,
  ApiOperation,
  ApiResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  AccessPermissionKey,
  PortalSearchRequestSchema,
  type PortalSearchRequest,
  type PortalSearchResponse,
} from '@iwana/shared';
import { SkipAudit } from '../../audit/decorators/skip-audit.decorator';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
import { Permissions } from '../../access-control/decorators/permissions.decorator';
import { documentRoutePermissions } from '../../access-control/decorators/document-route-permissions';
import { PermissionsGuard } from '../../access-control/guards/permissions.guard';
import {
  PORTAL_SEARCH_RATE_LIMITED_OPENAPI_SCHEMA,
  PORTAL_SEARCH_REQUEST_OPENAPI_SCHEMA,
  PORTAL_SEARCH_RESPONSE_OPENAPI_SCHEMA,
} from './portal-search.openapi';
import { PortalSearchService } from './portal-search.service';
import { AudienceGuard } from '../../auth/guards/audience.guard';
import { TenantAudience } from '../../auth/decorators/audience.decorator';

@ApiTags('portal-search')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, AudienceGuard, PermissionsGuard)
@Controller('portal')
@TenantAudience()
export class PortalSearchController {
  constructor(private readonly portalSearchService: PortalSearchService) {}

  /** POST /api/v1/portal/search — contrato congelado v2 de `@iwana/shared`. */
  @Post('search')
  @HttpCode(HttpStatus.OK)
  // La respuesta lleva nombres de titulares: ningún proxy ni el navegador la guardan.
  @Header('Cache-Control', 'no-store')
  // Ola 8 (D-8): la caja de búsqueda la abre el permiso, sin techo de rol; cada grupo sigue con
  // el de su listado. Solo tokens de tenant (AudienceGuard).
  @Permissions(AccessPermissionKey.PORTAL_SEARCH_USE)
  // La auditoría es la de D9 (una entrada LIST_ACCESS por consulta), no la del interceptor CUD.
  @SkipAudit()
  @ApiOperation({
    summary: 'Buscar en el portal por identificador o texto libre',
    description:
      'Contrato v2 (ADR-119). El término viaja solo en el cuerpo. Exige portal.search.use. Cada grupo aparece solo si el permiso del listado canónico lo permite, con su estado (ok, error o timeout). Sin documento, teléfono, correo ni dirección en la respuesta. Límite: 30 consultas por minuto y 120 por hora con documento, teléfono o correo.',
  })
  @ApiBody({ schema: PORTAL_SEARCH_REQUEST_OPENAPI_SCHEMA })
  @ApiResponse({ status: 200, schema: PORTAL_SEARCH_RESPONSE_OPENAPI_SCHEMA })
  @ApiBadRequestResponse({
    description: 'Cuerpo fuera de contrato (término vacío, límite o grupos inválidos).',
  })
  @ApiUnauthorizedResponse({ description: 'Requiere JWT de tenant válido.' })
  @ApiForbiddenResponse({
    description: 'Token de plataforma o sin el permiso portal.search.use.',
  })
  @ApiTooManyRequestsResponse({
    description: 'Límite superado: ventana y segundos restantes, sin el término.',
    schema: PORTAL_SEARCH_RATE_LIMITED_OPENAPI_SCHEMA,
  })
  @ApiServiceUnavailableResponse({
    description: 'No se pudo aplicar el límite de uso o registrar la auditoría.',
  })
  async search(
    @Body(new ZodValidationPipe(PortalSearchRequestSchema)) body: PortalSearchRequest,
    @CurrentUser() user: JwtPayload,
  ): Promise<PortalSearchResponse> {
    return { data: await this.portalSearchService.search(user, body) };
  }
}

documentRoutePermissions(PortalSearchController);
