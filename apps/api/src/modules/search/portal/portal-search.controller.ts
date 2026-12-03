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
  PortalSearchRequestSchema,
  UserRole,
  type PortalSearchRequest,
  type PortalSearchResponse,
} from '@iwana/shared';
import { SkipAudit } from '../../audit/decorators/skip-audit.decorator';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
import {
  PORTAL_SEARCH_RATE_LIMITED_OPENAPI_SCHEMA,
  PORTAL_SEARCH_REQUEST_OPENAPI_SCHEMA,
  PORTAL_SEARCH_RESPONSE_OPENAPI_SCHEMA,
} from './portal-search.openapi';
import { PortalSearchService } from './portal-search.service';
import { AudienceGuard } from '../../auth/guards/audience.guard';
import { TenantAudience } from '../../auth/decorators/audience.decorator';

/**
 * Unión de los roles de los proveedores que los declaran (D5): un rol que ningún listado canónico
 * admite no llega al servicio. Suscriptores no declara roles (ADR-120 ola 1): su grupo lo decide
 * `crm.subscribers.list`, pero solo dentro de esta unión. Los proveedores de facturación e
 * inventario se rigen por permiso (ADR-120 ola 3) y no amplían la unión. Solo roles de tenant: un token de
 * plataforma tampoco (D1, H3). La prueba de acceso canónico compara esta lista con la unión real.
 */
export const PORTAL_SEARCH_ROLES: readonly UserRole[] = [
  UserRole.ADMIN,
  UserRole.NOC,
  UserRole.SUPPORT,
  UserRole.SALES,
  UserRole.TECHNICIAN,
  UserRole.ACCOUNTANT,
  UserRole.CONTRACTOR,
  UserRole.AUDITOR,
];

@ApiTags('portal-search')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, AudienceGuard, RolesGuard)
@Controller('portal')
@TenantAudience()
export class PortalSearchController {
  constructor(private readonly portalSearchService: PortalSearchService) {}

  /** POST /api/v1/portal/search — contrato congelado v2 de `@iwana/shared`. */
  @Post('search')
  @HttpCode(HttpStatus.OK)
  // La respuesta lleva nombres de titulares: ningún proxy ni el navegador la guardan.
  @Header('Cache-Control', 'no-store')
  @Roles(...PORTAL_SEARCH_ROLES)
  // La auditoría es la de D9 (una entrada LIST_ACCESS por consulta), no la del interceptor CUD.
  @SkipAudit()
  @ApiOperation({
    summary: 'Buscar en el portal por identificador o texto libre',
    description:
      'Contrato v2 (ADR-119). El término viaja solo en el cuerpo. Cada grupo aparece solo si el rol y el permiso del listado canónico lo permiten, con su estado (ok, error o timeout). Sin documento, teléfono, correo ni dirección en la respuesta. Límite: 30 consultas por minuto y 120 por hora con documento, teléfono o correo.',
  })
  @ApiBody({ schema: PORTAL_SEARCH_REQUEST_OPENAPI_SCHEMA })
  @ApiResponse({ status: 200, schema: PORTAL_SEARCH_RESPONSE_OPENAPI_SCHEMA })
  @ApiBadRequestResponse({
    description: 'Cuerpo fuera de contrato (término vacío, límite o grupos inválidos).',
  })
  @ApiUnauthorizedResponse({ description: 'Requiere JWT de tenant válido.' })
  @ApiForbiddenResponse({ description: 'Token de plataforma o rol fuera de tenant.' })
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
