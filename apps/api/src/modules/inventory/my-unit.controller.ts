import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Ip,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  AccessPermissionKey,
  ConfirmMyUnitSchema,
  ReportMyUnitDifferenceSchema,
} from '@iwana/shared';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { Permissions } from '../access-control/decorators/permissions.decorator';
import { PermissionsGuard } from '../access-control/guards/permissions.guard';
import { AuditOmitResponseFields } from '../audit/decorators/audit-omit-response-fields.decorator';
import { SkipAudit } from '../audit/decorators/skip-audit.decorator';
import { TenantAudience } from '../auth/decorators/audience.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AudienceGuard } from '../auth/guards/audience.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import {
  ConfirmMyUnitDto,
  MyUnitConfirmationDto,
  MyUnitDto,
  ReportMyUnitDifferenceDto,
} from './dto/my-unit.dto';
import { toMobileUnitActor } from './mobile-units.controller';
import { MyUnitService } from './services/my-unit.service';

const NOT_FOUND = {
  status: 404,
  description: 'No existe o no es de la persona de la sesión; no se distingue.',
};
const NOT_PENDING = {
  status: 409,
  description:
    'La persona está fuera, ya reportó una diferencia, la confirmación se cerró o, en un apoyo o un ' +
    'relevo, la lista cambió desde que la vio.',
};
const VERSION_REQUIRED = {
  status: 400,
  description: 'Falta la versión de la lista, en un apoyo o un relevo.',
};

/**
 * Lo de la persona de la sesión (ADR-123 D8). Ninguna ruta recibe una persona ni una unidad. La
 * auditoría la escribe el servicio en la misma transacción, sin las notas; si algún día la
 * escribiera la automática, tampoco las guardaría.
 */
@ApiTags('inventory')
@ApiBearerAuth('access-token')
@TenantAudience()
@UseGuards(JwtAuthGuard, AudienceGuard, PermissionsGuard)
@Permissions(AccessPermissionKey.INVENTORY_OWN_UNIT_CONFIRM)
@SkipAudit()
@AuditOmitResponseFields('differenceNote', 'resolutionNote', 'note')
@Controller('inventory/my-unit')
export class MyUnitController {
  constructor(private readonly myUnit: MyUnitService) {}

  @Get()
  @ApiOperation({
    summary: 'Mi unidad: lo que tiene, quiénes la integran y lo que me falta confirmar',
    description: 'Sin unidad, `places` llega vacío. Quien ya salió ve solo sus confirmaciones.',
  })
  @ApiOkResponse({ type: MyUnitDto })
  get(@CurrentUser() user: JwtPayload) {
    return this.myUnit.get(user.sub);
  }

  @Post('confirmations/:id/confirm')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Confirmar una entrega, un apoyo o un relevo',
    description:
      'Se puede repetir. La última confirmación de un relevo o del cierre de un apoyo lo cierra.',
  })
  @ApiOkResponse({ type: MyUnitConfirmationDto })
  @ApiResponse(VERSION_REQUIRED)
  @ApiResponse(NOT_FOUND)
  @ApiResponse(NOT_PENDING)
  confirm(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(ConfirmMyUnitSchema)) body: ConfirmMyUnitDto,
    @CurrentUser() user: JwtPayload,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.myUnit.confirm(
      id,
      ConfirmMyUnitSchema.parse(body),
      toMobileUnitActor(user, ip, userAgent),
    );
  }

  @Post('confirmations/:id/difference')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Reportar una diferencia en una entrega, un apoyo o un relevo',
    description: 'No mueve existencias. Cuando se resuelve, la persona confirma de nuevo.',
  })
  @ApiOkResponse({ type: MyUnitConfirmationDto })
  @ApiResponse({
    status: 400,
    description:
      'Falta la nota o supera el máximo, o falta la versión de la lista en un apoyo o un relevo.',
  })
  @ApiResponse(NOT_FOUND)
  @ApiResponse(NOT_PENDING)
  reportDifference(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(ReportMyUnitDifferenceSchema)) body: ReportMyUnitDifferenceDto,
    @CurrentUser() user: JwtPayload,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.myUnit.reportDifference(id, body, toMobileUnitActor(user, ip, userAgent));
  }
}
