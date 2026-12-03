import { Controller, Get, Param, ParseUUIDPipe, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { AccessPermissionKey } from '@iwana/shared';
import { Permissions } from '../../access-control/decorators/permissions.decorator';
import { PermissionsGuard } from '../../access-control/guards/permissions.guard';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { MarksService } from './marks.service';
import { privacyMarksResponseSchema } from '../privacy-openapi.schemas';
import { AudienceGuard } from '../../auth/guards/audience.guard';
import { TenantAudience } from '../../auth/decorators/audience.decorator';

@ApiTags('privacy')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, AudienceGuard, PermissionsGuard)
@Controller('privacy/parties/:partyId/marks')
@TenantAudience()
export class MarksController {
  constructor(private readonly marksService: MarksService) {}

  @Get()
  @Permissions(AccessPermissionKey.PRIVACY_READ)
  @ApiOperation({ summary: 'Consultar marcas de privacidad activas del titular' })
  @ApiParam({ name: 'partyId', format: 'uuid' })
  @ApiOkResponse({ description: 'Marcas activas del titular.', schema: privacyMarksResponseSchema })
  @ApiUnauthorizedResponse({ description: 'La sesión no es válida.' })
  @ApiForbiddenResponse({ description: 'El rol o permiso no permite esta acción.' })
  async list(@Param('partyId', ParseUUIDPipe) partyId: string) {
    const data = await this.marksService.listForParty(partyId);
    return { data };
  }
}
