import { Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { PlatformRole } from '@iwana/shared';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { PlatformOnlyGuard } from '../auth/guards/platform-only.guard';
import { GlobalSearchQueryDto } from './dto/global-search-query.dto';
import {
  GlobalSearchRateLimitedDto,
  GlobalSearchRebuildResponseDto,
  GlobalSearchResponseDto,
} from './dto/global-search-response.dto';
import { SearchService } from './search.service';

@Controller('search')
@UseGuards(JwtAuthGuard, RolesGuard, PlatformOnlyGuard)
@ApiTags('search')
@ApiBearerAuth('access-token')
export class SearchController {
  constructor(private readonly searchService: SearchService) {}

  @Get('global')
  @Roles(PlatformRole.SYSTEM_ADMIN, PlatformRole.IWANA_SUPPORT)
  @ApiOperation({
    summary: 'Buscar empresas, usuarios de empresa y secciones desde la consola de plataforma',
    description:
      'Sin correo en la respuesta. Cada consulta deja una entrada LIST_ACCESS en el registro de la plataforma, sin el texto buscado. Límite por persona: 30 consultas por minuto y 120 por hora con un correo.',
  })
  @ApiOkResponse({ type: GlobalSearchResponseDto })
  @ApiUnauthorizedResponse({ description: 'Requiere JWT de plataforma válido.' })
  @ApiTooManyRequestsResponse({
    description: 'Límite superado: ventana y segundos restantes, sin el término.',
    type: GlobalSearchRateLimitedDto,
  })
  @ApiServiceUnavailableResponse({
    description: 'Búsqueda caída, o no se pudo aplicar el límite de uso o registrar la auditoría.',
  })
  async searchGlobal(
    @Query() query: GlobalSearchQueryDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<{ data: GlobalSearchResponseDto }> {
    const data = await this.searchService.searchGlobal(query.q, query.limit ?? 5, user.sub);
    return { data };
  }

  @Post('global/rebuild')
  @Roles(PlatformRole.SYSTEM_ADMIN)
  @ApiOperation({ summary: 'Reconstruir los índices de búsqueda global en Typesense' })
  @ApiOkResponse({ type: GlobalSearchRebuildResponseDto })
  async rebuildGlobalIndex(): Promise<{ data: GlobalSearchRebuildResponseDto }> {
    const data = await this.searchService.rebuildGlobalIndex();
    return { data };
  }
}
