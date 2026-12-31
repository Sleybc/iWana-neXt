import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Ip,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  AccessPermissionKey,
  EndMobileUnitAbsenceSchema,
  MobileUnitReasonSchema,
  OpenMobileUnitAbsenceSchema,
  OpenMobileUnitHandoverSchema,
  ResolveMobileUnitDifferenceSchema,
  UpdateMobileUnitAbsenceSchema,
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
  EndMobileUnitAbsenceDto,
  MobileUnitDetailDto,
  MobileUnitReasonDto,
  OpenMobileUnitAbsenceDto,
  OpenMobileUnitHandoverDto,
  ResolveMobileUnitDifferenceDto,
  UpdateMobileUnitAbsenceDto,
} from './dto/mobile-units.dto';
import { toMobileUnitActor } from './mobile-units.controller';
import { MobileUnitAbsenceService } from './services/mobile-unit-absence.service';
import { MobileUnitHandoverService } from './services/mobile-unit-handover.service';

const PARTY = {
  status: 403,
  description: 'Quien decide es parte del hecho o integra o apoya hoy esa unidad (ADR-123 D11).',
};
const UNIT_NOT_FOUND = { status: 404, description: 'La unidad no existe.' };
const ABSENCE_NOT_FOUND = { status: 404, description: 'El apoyo o la ausencia no existe.' };
const CONFIRMATION_NOT_FOUND = { status: 404, description: 'La confirmación no existe.' };
const NOTE_REQUIRED = { status: 400, description: 'Falta el texto o supera el máximo.' };

/**
 * Relevos, apoyos, ausencias y diferencias de unidades móviles (ADR-123). Cada respuesta es el
 * detalle actualizado de la unidad. La auditoría la escribe el servicio en la misma transacción,
 * sin motivos ni notas; si algún día la escribiera la automática, tampoco los guardaría.
 */
@ApiTags('inventory')
@ApiBearerAuth('access-token')
@TenantAudience()
@UseGuards(JwtAuthGuard, AudienceGuard, PermissionsGuard)
@Permissions(AccessPermissionKey.INVENTORY_MOBILE_UNITS_MANAGE)
@SkipAudit()
@AuditOmitResponseFields(
  'cancelReason',
  'endReason',
  'voidReason',
  'closeNote',
  'differenceNote',
  'resolutionNote',
  'reason',
  'note',
)
@Controller('inventory/mobile-units')
export class MobileUnitChangesController {
  constructor(
    private readonly handovers: MobileUnitHandoverService,
    private readonly absences: MobileUnitAbsenceService,
  ) {}

  @Post(':id/handovers')
  @ApiOperation({
    summary: 'Abrir un relevo: equipo nuevo y conteo de todo lo que hay',
    description:
      'Los integrantes cambian al cerrar, cuando nadie falta por confirmar; una unidad sin ' +
      'contenido lo cierra en el acto. Cada faltante abre una baja a nombre de quien abrió el relevo.',
  })
  @ApiCreatedResponse({ type: MobileUnitDetailDto })
  @ApiResponse({
    status: 400,
    description:
      'Falta algo por contar o se contó de más, el equipo queda igual, o alguien no puede ' +
      'integrarla por su categoría o estado.',
  })
  @ApiResponse(UNIT_NOT_FOUND)
  @ApiResponse({
    status: 409,
    description:
      'Ya hay un relevo abierto, la unidad está cerrada, lo que hay cambió desde que se vio, o ' +
      'alguien está en otra unidad, fuera o apoyando.',
  })
  openHandover(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(OpenMobileUnitHandoverSchema)) body: OpenMobileUnitHandoverDto,
    @CurrentUser() user: JwtPayload,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.handovers.open(id, body, toMobileUnitActor(user, ip, userAgent));
  }

  @Post(':id/handovers/:handoverId/cancel')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Descartar un relevo abierto para volver a contar',
    description: 'Conserva lo que ya se confirmó y anula lo pendiente con ese motivo.',
  })
  @ApiOkResponse({ type: MobileUnitDetailDto })
  @ApiResponse(NOTE_REQUIRED)
  @ApiResponse(PARTY)
  @ApiResponse({ status: 404, description: 'El relevo no existe en esa unidad.' })
  @ApiResponse({ status: 409, description: 'El relevo ya se cerró o se descartó.' })
  cancelHandover(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('handoverId', ParseUUIDPipe) handoverId: string,
    @Body(new ZodValidationPipe(MobileUnitReasonSchema)) body: MobileUnitReasonDto,
    @CurrentUser() user: JwtPayload,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.handovers.cancel(id, handoverId, body, toMobileUnitActor(user, ip, userAgent));
  }

  @Post(':id/supports')
  @ApiOperation({
    summary: 'Abrir un apoyo temporal a esta unidad',
    description: 'Empieza ahora. Confirman quien apoya y el responsable de la unidad.',
  })
  @ApiCreatedResponse({ type: MobileUnitDetailDto })
  @ApiResponse({
    status: 400,
    description:
      'No es un técnico activo, la unidad es de un contratista, el regreso ya pasó o el cuerpo ' +
      'trae otro campo.',
  })
  @ApiResponse(UNIT_NOT_FOUND)
  @ApiResponse({
    status: 409,
    description: 'Es responsable de una unidad, ya apoya o está fuera, o ya es de esta unidad.',
  })
  openSupport(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(OpenMobileUnitAbsenceSchema)) body: OpenMobileUnitAbsenceDto,
    @CurrentUser() user: JwtPayload,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.absences.open('SUPPORT', id, body, toMobileUnitActor(user, ip, userAgent));
  }

  @Post(':id/absences')
  @ApiOperation({
    summary: 'Marcar a un auxiliar «Fuera temporalmente»',
    description: 'No recibe el motivo: cualquier otro campo se rechaza.',
  })
  @ApiCreatedResponse({ type: MobileUnitDetailDto })
  @ApiResponse({ status: 400, description: 'El regreso ya pasó o el cuerpo trae otro campo.' })
  @ApiResponse(UNIT_NOT_FOUND)
  @ApiResponse({
    status: 409,
    description: 'No es de esta unidad, es su responsable, o ya está fuera o apoyando.',
  })
  openAbsence(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(OpenMobileUnitAbsenceSchema)) body: OpenMobileUnitAbsenceDto,
    @CurrentUser() user: JwtPayload,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.absences.open('AWAY', id, body, toMobileUnitActor(user, ip, userAgent));
  }

  @Patch('absences/:absenceId')
  @ApiOperation({ summary: 'Cambiar el regreso previsto de un apoyo o una ausencia' })
  @ApiOkResponse({ type: MobileUnitDetailDto })
  @ApiResponse({ status: 400, description: 'La fecha ya pasó.' })
  @ApiResponse(ABSENCE_NOT_FOUND)
  @ApiResponse({ status: 409, description: 'Ya terminó.' })
  updateAbsence(
    @Param('absenceId', ParseUUIDPipe) absenceId: string,
    @Body(new ZodValidationPipe(UpdateMobileUnitAbsenceSchema)) body: UpdateMobileUnitAbsenceDto,
    @CurrentUser() user: JwtPayload,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.absences.update(absenceId, body, toMobileUnitActor(user, ip, userAgent));
  }

  @Post('absences/:absenceId/end')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Pedir el cierre de un apoyo, o terminar una ausencia',
    description:
      'Un apoyo termina cuando confirman quien apoya y el responsable; con `reason` se cierra ya, ' +
      'sin la confirmación que falte. «Fuera temporalmente» termina en el acto.',
  })
  @ApiOkResponse({ type: MobileUnitDetailDto })
  @ApiResponse({ status: 400, description: '«Fuera temporalmente» no admite motivo.' })
  @ApiResponse(PARTY)
  @ApiResponse(ABSENCE_NOT_FOUND)
  @ApiResponse({
    status: 409,
    description:
      'Ya terminó, falta confirmar el inicio, el cierre ya se pidió o, con motivo, nadie falta.',
  })
  endAbsence(
    @Param('absenceId', ParseUUIDPipe) absenceId: string,
    @Body(new ZodValidationPipe(EndMobileUnitAbsenceSchema)) body: EndMobileUnitAbsenceDto,
    @CurrentUser() user: JwtPayload,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.absences.end(
      absenceId,
      EndMobileUnitAbsenceSchema.parse(body),
      toMobileUnitActor(user, ip, userAgent),
    );
  }

  @Post('absences/:absenceId/void')
  @HttpCode(200)
  @ApiOperation({ summary: 'Anular un apoyo que quien apoya aún no confirma' })
  @ApiOkResponse({ type: MobileUnitDetailDto })
  @ApiResponse({ status: 400, description: 'Falta el motivo, o no es un apoyo.' })
  @ApiResponse(PARTY)
  @ApiResponse(ABSENCE_NOT_FOUND)
  @ApiResponse({ status: 409, description: 'Ya terminó, o quien apoya ya confirmó.' })
  voidSupport(
    @Param('absenceId', ParseUUIDPipe) absenceId: string,
    @Body(new ZodValidationPipe(MobileUnitReasonSchema)) body: MobileUnitReasonDto,
    @CurrentUser() user: JwtPayload,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.absences.void(absenceId, body, toMobileUnitActor(user, ip, userAgent));
  }

  @Post('confirmations/:id/resolve')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Resolver una diferencia',
    description:
      'La persona vuelve a confirmar; si ya no es de la unidad, queda «salió sin confirmar».',
  })
  @ApiOkResponse({ type: MobileUnitDetailDto })
  @ApiResponse(NOTE_REQUIRED)
  @ApiResponse(PARTY)
  @ApiResponse(CONFIRMATION_NOT_FOUND)
  @ApiResponse({ status: 409, description: 'No tiene una diferencia por resolver.' })
  resolveDifference(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(ResolveMobileUnitDifferenceSchema))
    body: ResolveMobileUnitDifferenceDto,
    @CurrentUser() user: JwtPayload,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.handovers.resolveDifference(id, body, toMobileUnitActor(user, ip, userAgent));
  }

  @Post('confirmations/:id/close-without')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Cerrar con motivo la confirmación pendiente de un relevo',
    description: 'Quien entraba y no confirma no queda como integrante.',
  })
  @ApiOkResponse({ type: MobileUnitDetailDto })
  @ApiResponse(NOTE_REQUIRED)
  @ApiResponse(PARTY)
  @ApiResponse(CONFIRMATION_NOT_FOUND)
  @ApiResponse({
    status: 409,
    description:
      'No es de un relevo, no está pendiente, tiene una diferencia, o es de quien entra a cargo.',
  })
  closeWithout(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(MobileUnitReasonSchema)) body: MobileUnitReasonDto,
    @CurrentUser() user: JwtPayload,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.handovers.closeWithout(id, body, toMobileUnitActor(user, ip, userAgent));
  }
}
