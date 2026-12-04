import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiExtraModels, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Permissions } from '../access-control/decorators/permissions.decorator';
import { documentRoutePermissions } from '../access-control/decorators/document-route-permissions';
import { PermissionsGuard } from '../access-control/guards/permissions.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import { TaxApplicationService } from './services/tax-application.service';
import {
  CreateTaxRuleApplicationDto,
  CreateTaxRuleDto,
  SimulateTaxDto,
  TaxRuleListQueryDto,
  UpdateTaxRuleApplicationDto,
} from './dto/tax-rule.dto';
import { TaxationListMetaDto } from './dto/list-tax-definition-query.dto';
import { AccessPermissionKey, PlatformRole } from '@iwana/shared';
import { AudienceGuard } from '../auth/guards/audience.guard';
import { TenantAudience } from '../auth/decorators/audience.decorator';

@ApiTags('taxation-rules')
@ApiExtraModels(TaxationListMetaDto)
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, AudienceGuard, RolesGuard, PermissionsGuard)
@Controller('taxation')
@TenantAudience(PlatformRole.SYSTEM_ADMIN)
export class TaxRulesController {
  constructor(private readonly taxApplicationService: TaxApplicationService) {}

  @Get('tax-rules')
  @Permissions(AccessPermissionKey.TAXATION_READ)
  @ApiOperation({ summary: 'Listar reglas tributarias del tenant (paginación cursor)' })
  findAllRules(@Query() query: TaxRuleListQueryDto) {
    return this.taxApplicationService.listRules(query);
  }

  @Post('tax-rules')
  @Permissions(AccessPermissionKey.TAXATION_MANAGE)
  @ApiOperation({ summary: 'Crear regla tributaria del tenant' })
  async createRule(@Body() dto: CreateTaxRuleDto, @Request() req: { user: JwtPayload }) {
    const data = await this.taxApplicationService.createRule(dto, req.user.sub);
    return { data };
  }

  @Post('tax/simulate')
  @Permissions(AccessPermissionKey.TAXATION_SIMULATE)
  @ApiOperation({
    summary: 'Simulador tributario: explica qué impuestos aplican a un cliente y qué regla ganó',
  })
  async simulateTax(@Body() dto: SimulateTaxDto) {
    const data = await this.taxApplicationService.simulate({
      personType: dto.personType,
      segment: dto.segment,
      ...(dto.stratum != null ? { stratum: dto.stratum } : {}),
      ...(dto.municipalityCode ? { municipalityCode: dto.municipalityCode } : {}),
    });
    return { data };
  }

  @Get('tax-rule-applications')
  @Permissions(AccessPermissionKey.TAXATION_READ)
  @ApiOperation({ summary: 'Listar aplicaciones tributarias (paginación cursor)' })
  listApplications(@Query() query: TaxRuleListQueryDto) {
    return this.taxApplicationService.listApplications(query);
  }

  @Post('tax-rule-applications')
  @Permissions(AccessPermissionKey.TAXATION_MANAGE)
  @ApiOperation({ summary: 'Crear aplicación tributaria (vincular regla con definición)' })
  async createApplication(@Body() dto: CreateTaxRuleApplicationDto) {
    const data = await this.taxApplicationService.createApplication(dto);
    return { data };
  }

  @Patch('tax-rule-applications/:id')
  @Permissions(AccessPermissionKey.TAXATION_MANAGE)
  @ApiOperation({ summary: 'Actualizar aplicación tributaria' })
  async updateApplication(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTaxRuleApplicationDto,
  ) {
    const data = await this.taxApplicationService.updateApplication(id, dto);
    return { data };
  }

  @Delete('tax-rule-applications/:id')
  @Permissions(AccessPermissionKey.TAXATION_MANAGE)
  @ApiOperation({ summary: 'Eliminar aplicación tributaria' })
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteApplication(@Param('id', ParseUUIDPipe) id: string) {
    await this.taxApplicationService.deleteApplication(id);
  }
}

documentRoutePermissions(TaxRulesController);
