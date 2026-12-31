import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { Allow, ValidateNested } from 'class-validator';
import { z } from 'zod';
import {
  MOBILE_UNIT_ABSENCE_KINDS,
  MOBILE_UNIT_CONFIRMATION_STATUSES,
  MOBILE_UNIT_CONFIRMATION_SUBJECTS,
  MOBILE_UNIT_CONTENT_GROUPS,
  MOBILE_UNIT_HANDOVER_STATUSES,
  MOBILE_UNIT_LIST_STATUSES,
  MOBILE_UNIT_MEMBER_ROLES,
  MOBILE_UNIT_NOTE_MAX_LENGTH,
  MOBILE_UNIT_NOTE_NOTICE,
  MOBILE_UNIT_RESPONDERS_CHOICES,
  StockBalanceCondition,
  StockLocationStatus,
  UserRole,
  WRITE_OFF_RESPONDER_ROLES,
  WRITE_OFF_SIDES,
  type MobileUnitAbsenceKind,
  type MobileUnitAbsenceRecord,
  type MobileUnitCandidate,
  type MobileUnitCandidatesResponse,
  type MobileUnitConfirmationRecord,
  type MobileUnitConfirmationStatus,
  type MobileUnitConfirmationSubject,
  type MobileUnitContentCounts,
  type MobileUnitContentGroup,
  type MobileUnitContentLine,
  type MobileUnitDelivery,
  type MobileUnitDeliveryConfirmation,
  type MobileUnitDetail,
  type MobileUnitEntryLine,
  type MobileUnitHandoverLine,
  type MobileUnitHandoverRecord,
  type MobileUnitHandoverStatus,
  type MobileUnitHistoryEntry,
  type MobileUnitIndicators,
  type MobileUnitListResponse,
  type MobileUnitRespondersChoice,
  type MobileUnitRespondersPreview,
  type MobileUnitListStatus,
  type MobileUnitMember,
  type MobileUnitMemberRole,
  type MobileUnitPerson,
  type MobileUnitRecord,
  type MobileUnitRef,
  type MobileUnitSupporter,
  type MobileUnitTeam,
  type MobileUnitVehicle,
  type WriteOffResponder,
  type WriteOffResponderRole,
  type WriteOffResponders,
  type WriteOffSide,
} from '@iwana/shared';
import { ListMetaDto } from '../../../common/pagination';
import { ListCustodySummaryQueryDto, ListCustodySummaryQuerySchema } from './stock-overview.dto';

/** HH:mm, en la zona de la empresa. */
export const OccurredTimeSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'La hora debe ir como HH:mm.');

export const ListMobileUnitsQuerySchema = ListCustodySummaryQuerySchema.extend({
  search: z.preprocess(
    (value) => (value === '' || value === null ? undefined : value),
    z.string().trim().max(160).optional(),
  ),
  status: z.enum(MOBILE_UNIT_LIST_STATUSES).optional(),
});
export type ListMobileUnitsQuery = z.output<typeof ListMobileUnitsQuerySchema>;

export class ListMobileUnitsQueryDto extends ListCustodySummaryQueryDto {
  @ApiPropertyOptional({
    description:
      'Unidad, placa o responsable; también auxiliares con `inventory.mobile_units.manage`.',
  })
  @Allow()
  search?: string;
  @ApiPropertyOptional({
    enum: MOBILE_UNIT_LIST_STATUSES,
    description:
      'Mismo criterio que su indicador. Los indicadores cuentan siempre todas las activas.',
  })
  @Allow()
  status?: MobileUnitListStatus;
}

export class CreateMobileUnitDto {
  @ApiProperty({ maxLength: 200 }) @Allow() name!: string;
  @ApiProperty({ format: 'uuid', description: 'Técnico o Contratista.' })
  @Allow()
  leadUserId!: string;
  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    default: [],
    description: 'Solo técnicos. Un contratista no lleva auxiliares.',
  })
  @Allow()
  assistantUserIds?: string[];
  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      'Cualquier equipo con serial disponible en una bodega, sin importar su categoría; entra a la ' +
      'unidad por un traslado.',
  })
  @Allow()
  vehicleAssetId?: string | null;
}

export class UpdateMobileUnitDto {
  @ApiPropertyOptional({ maxLength: 200 }) @Allow() name?: string;
  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      'Cualquier equipo con serial que ya esté en la unidad, sin importar su categoría; `null` la ' +
      'deja sin vehículo.',
  })
  @Allow()
  vehicleAssetId?: string | null;
}

class HandoverAssetCountDto {
  @ApiProperty({ format: 'uuid' }) @Allow() serializedAssetId!: string;
  @ApiProperty({ description: '`false`: falta.' }) @Allow() present!: boolean;
}

class HandoverStockCountDto {
  @ApiProperty({ format: 'uuid' }) @Allow() itemId!: string;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) @Allow() lotId!: string | null;
  @ApiProperty({ enum: StockBalanceCondition }) @Allow() condition!: StockBalanceCondition;
  @ApiProperty({ minimum: 0, description: 'Hasta dos decimales y nunca más de lo que figura.' })
  @Allow()
  countedQuantity!: number;
}

export class OpenMobileUnitHandoverDto {
  @ApiProperty({ format: 'uuid', description: 'Técnico o Contratista. Puede ser el de hoy.' })
  @Allow()
  leadUserId!: string;
  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    default: [],
    description: 'Todos los auxiliares que quedan, también los que siguen.',
  })
  @Allow()
  assistantUserIds?: string[];
  @ApiProperty({ description: '`contentsVersion` del detalle que se contó.' })
  @Allow()
  contentsVersion!: string;
  @ApiPropertyOptional({
    type: [HandoverAssetCountDto],
    default: [],
    description: 'Cada equipo de `contents`, incluido el vehículo.',
  })
  @Allow()
  @ValidateNested({ each: true })
  @Type(() => HandoverAssetCountDto)
  assets?: HandoverAssetCountDto[];
  @ApiPropertyOptional({
    type: [HandoverStockCountDto],
    default: [],
    description: 'Cada línea de `contents` sin equipo.',
  })
  @Allow()
  @ValidateNested({ each: true })
  @Type(() => HandoverStockCountDto)
  stock?: HandoverStockCountDto[];
}

export class OpenMobileUnitAbsenceDto {
  @ApiProperty({ format: 'uuid' }) @Allow() userId!: string;
  @ApiProperty({ format: 'date', description: 'Regreso previsto, de hoy en adelante.' })
  @Allow()
  expectedReturnOn!: string;
}

export class UpdateMobileUnitAbsenceDto {
  @ApiProperty({ format: 'date', description: 'De hoy en adelante.' })
  @Allow()
  expectedReturnOn!: string;
}

export class EndMobileUnitAbsenceDto {
  @ApiPropertyOptional({
    maxLength: MOBILE_UNIT_NOTE_MAX_LENGTH,
    description: `Solo para cerrar un apoyo sin una confirmación que falta. ${MOBILE_UNIT_NOTE_NOTICE}`,
  })
  @Allow()
  reason?: string;
}

export class MobileUnitReasonDto {
  @ApiProperty({ maxLength: MOBILE_UNIT_NOTE_MAX_LENGTH, description: MOBILE_UNIT_NOTE_NOTICE })
  @Allow()
  reason!: string;
}

export class ResolveMobileUnitDifferenceDto {
  @ApiProperty({
    maxLength: MOBILE_UNIT_NOTE_MAX_LENGTH,
    description: `Cómo se resolvió. ${MOBILE_UNIT_NOTE_NOTICE}`,
  })
  @Allow()
  note!: string;
}

const MANAGE_ONLY = 'Solo llega con `inventory.mobile_units.manage`; sin él, el campo no existe.';

export class MobileUnitRefDto implements MobileUnitRef {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
}

export class MobileUnitPersonDto implements MobileUnitPerson {
  @ApiProperty({ format: 'uuid' }) userId!: string;
  @ApiProperty() displayName!: string;
  @ApiProperty({ description: '`false`: usuario inactivo o borrado.' }) active!: boolean;
}

class MobileUnitVehicleDto implements MobileUnitVehicle {
  @ApiProperty({ format: 'uuid' }) assetId!: string;
  @ApiProperty() itemName!: string;
  @ApiProperty({ type: String, nullable: true }) serialNumber!: string | null;
}

class MobileUnitContentCountsDto implements MobileUnitContentCounts {
  @ApiProperty({ type: 'integer' }) equipment!: number;
  @ApiProperty({ type: 'integer' }) materials!: number;
  @ApiProperty({ type: 'integer' }) tools!: number;
}

class MobileUnitAwayDto {
  @ApiProperty({ enum: MOBILE_UNIT_ABSENCE_KINDS }) kind!: MobileUnitAbsenceKind;
  @ApiProperty({ type: MobileUnitRefDto, nullable: true }) host!: MobileUnitRefDto | null;
  @ApiProperty({ format: 'date-time' }) startedAt!: string;
  @ApiProperty({ format: 'date' }) expectedReturnOn!: string;
}

class MobileUnitMemberDto extends MobileUnitPersonDto implements MobileUnitMember {
  @ApiProperty({ enum: MOBILE_UNIT_MEMBER_ROLES }) role!: MobileUnitMemberRole;
  @ApiProperty({ format: 'date-time' }) startedAt!: string;
  @ApiProperty({ type: MobileUnitAwayDto, nullable: true }) away!: MobileUnitAwayDto | null;
}

class MobileUnitSupporterDto extends MobileUnitPersonDto implements MobileUnitSupporter {
  @ApiProperty({ type: MobileUnitRefDto, nullable: true }) home!: MobileUnitRefDto | null;
  @ApiProperty({ format: 'date-time' }) startedAt!: string;
  @ApiProperty({ format: 'date' }) expectedReturnOn!: string;
}

export class MobileUnitTeamDto implements MobileUnitTeam {
  @ApiProperty({ type: [MobileUnitMemberDto] }) members!: MobileUnitMemberDto[];
  @ApiProperty({ type: [MobileUnitSupporterDto] }) supporters!: MobileUnitSupporterDto[];
}

class MobileUnitRecordDto extends MobileUnitRefDto implements MobileUnitRecord {
  @ApiProperty() code!: string;
  @ApiProperty({ enum: StockLocationStatus }) status!: StockLocationStatus;
  @ApiProperty({ type: MobileUnitPersonDto, nullable: true }) lead!: MobileUnitPersonDto | null;
  @ApiProperty({ type: MobileUnitVehicleDto, nullable: true })
  vehicle!: MobileUnitVehicleDto | null;
  @ApiProperty({ type: MobileUnitContentCountsDto }) counts!: MobileUnitContentCountsDto;
  @ApiProperty({ type: 'integer', description: 'Entregas que aún no confirman todos.' })
  pendingDeliveries!: number;
  @ApiProperty({ type: 'integer' }) deliveriesWithDifference!: number;
  @ApiProperty() handoverOpen!: boolean;
  @ApiPropertyOptional({ type: MobileUnitTeamDto, description: MANAGE_ONLY })
  team?: MobileUnitTeamDto;
}

class MobileUnitIndicatorsDto implements MobileUnitIndicators {
  @ApiProperty({ type: 'integer' }) active!: number;
  @ApiProperty({ type: 'integer' }) withPendingDeliveries!: number;
  @ApiProperty({ type: 'integer' }) withDifference!: number;
  @ApiProperty({ type: 'integer' }) withOpenHandover!: number;
}

export class MobileUnitListResponseDto implements MobileUnitListResponse {
  @ApiProperty({ type: [MobileUnitRecordDto] }) data!: MobileUnitRecordDto[];
  @ApiProperty({ type: ListMetaDto }) meta!: ListMetaDto;
  @ApiProperty({ type: MobileUnitIndicatorsDto }) indicators!: MobileUnitIndicatorsDto;
}

export class MobileUnitContentLineDto implements MobileUnitContentLine {
  @ApiProperty({ format: 'uuid' }) itemId!: string;
  @ApiProperty() itemName!: string;
  @ApiProperty() sku!: string;
  @ApiProperty({ enum: MOBILE_UNIT_CONTENT_GROUPS }) group!: MobileUnitContentGroup;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) serializedAssetId!: string | null;
  @ApiProperty({ type: String, nullable: true }) serialNumber!: string | null;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) lotId!: string | null;
  @ApiProperty({ type: String, nullable: true }) lotNumber!: string | null;
  @ApiProperty({ enum: StockBalanceCondition, nullable: true })
  condition!: StockBalanceCondition | null;
  @ApiProperty({ example: '12.00' }) quantity!: string;
  @ApiProperty() unitOfMeasure!: string;
  @ApiProperty() isVehicle!: boolean;
}

class MobileUnitHistoryEntryDto extends MobileUnitPersonDto implements MobileUnitHistoryEntry {
  @ApiProperty({ enum: MOBILE_UNIT_MEMBER_ROLES }) role!: MobileUnitMemberRole;
  @ApiProperty({ format: 'date-time' }) startedAt!: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) endedAt!: string | null;
}

export class MobileUnitEntryLineDto implements MobileUnitEntryLine {
  @ApiProperty({ format: 'uuid' }) itemId!: string;
  @ApiProperty() itemName!: string;
  @ApiProperty({ type: String, nullable: true }) serialNumber!: string | null;
  @ApiProperty({ example: '12.00' }) quantity!: string;
  @ApiProperty() unitOfMeasure!: string;
}

class MobileUnitDeliveryConfirmationDto
  extends MobileUnitPersonDto
  implements MobileUnitDeliveryConfirmation
{
  @ApiProperty({ format: 'uuid' }) confirmationId!: string;
  @ApiProperty({ enum: MOBILE_UNIT_CONFIRMATION_STATUSES }) status!: MobileUnitConfirmationStatus;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) decidedAt!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Lo último que reportó.' })
  differenceNote!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Cómo se resolvió.' })
  resolutionNote!: string | null;
}

class MobileUnitDeliveryDto implements MobileUnitDelivery {
  @ApiProperty({ format: 'uuid' }) movementId!: string;
  @ApiProperty() movementNumber!: string;
  @ApiProperty({ format: 'date-time' }) deliveredAt!: string;
  @ApiProperty({ type: [MobileUnitEntryLineDto] }) lines!: MobileUnitEntryLineDto[];
  @ApiProperty({ type: [MobileUnitDeliveryConfirmationDto] })
  confirmations!: MobileUnitDeliveryConfirmationDto[];
}

class MobileUnitConfirmationRecordDto
  extends MobileUnitDeliveryConfirmationDto
  implements MobileUnitConfirmationRecord
{
  @ApiProperty({ enum: MOBILE_UNIT_CONFIRMATION_SUBJECTS }) subject!: MobileUnitConfirmationSubject;
  @ApiProperty({ type: String, nullable: true, description: 'Motivo del cierre o la anulación.' })
  closeNote!: string | null;
}

class MobileUnitHandoverLineDto extends MobileUnitEntryLineDto implements MobileUnitHandoverLine {
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) serializedAssetId!: string | null;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) lotId!: string | null;
  @ApiProperty({ type: String, nullable: true }) lotNumber!: string | null;
  @ApiProperty({ enum: StockBalanceCondition, nullable: true })
  condition!: StockBalanceCondition | null;
  @ApiProperty({ example: '10.00', description: '`quantity` es lo que figuraba al contar.' })
  countedQuantity!: string;
}

class MobileUnitHandoverRecordDto implements MobileUnitHandoverRecord {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: MOBILE_UNIT_HANDOVER_STATUSES }) status!: MobileUnitHandoverStatus;
  @ApiProperty({ format: 'date-time' }) openedAt!: string;
  @ApiProperty({ type: MobileUnitPersonDto }) openedBy!: MobileUnitPersonDto;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) closedAt!: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) cancelledAt!: string | null;
  @ApiProperty({ type: String, nullable: true }) cancelReason!: string | null;
  @ApiProperty({ type: MobileUnitPersonDto }) nextLead!: MobileUnitPersonDto;
  @ApiProperty({ type: [MobileUnitPersonDto] }) leaving!: MobileUnitPersonDto[];
  @ApiProperty({
    type: [MobileUnitPersonDto],
    description: 'Quien entra y no confirma no queda como integrante.',
  })
  entering!: MobileUnitPersonDto[];
  @ApiProperty({ type: [MobileUnitHandoverLineDto] }) lines!: MobileUnitHandoverLineDto[];
  @ApiProperty({ type: [MobileUnitConfirmationRecordDto] })
  confirmations!: MobileUnitConfirmationRecordDto[];
}

class MobileUnitAbsenceRecordDto implements MobileUnitAbsenceRecord {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: MOBILE_UNIT_ABSENCE_KINDS }) kind!: MobileUnitAbsenceKind;
  @ApiProperty({ type: MobileUnitPersonDto }) person!: MobileUnitPersonDto;
  @ApiProperty({ type: MobileUnitRefDto, nullable: true }) home!: MobileUnitRefDto | null;
  @ApiProperty({ type: MobileUnitRefDto, nullable: true }) host!: MobileUnitRefDto | null;
  @ApiProperty({ format: 'date-time' }) startedAt!: string;
  @ApiProperty({ format: 'date' }) expectedReturnOn!: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) endRequestedAt!:
    | string
    | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) endedAt!: string | null;
  @ApiProperty({ type: String, nullable: true }) endReason!: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) voidedAt!: string | null;
  @ApiProperty({ type: String, nullable: true }) voidReason!: string | null;
  @ApiProperty({ type: [MobileUnitConfirmationRecordDto] })
  confirmations!: MobileUnitConfirmationRecordDto[];
}

class WriteOffResponderDto extends MobileUnitPersonDto implements WriteOffResponder {
  @ApiProperty({ enum: WRITE_OFF_RESPONDER_ROLES }) role!: WriteOffResponderRole;
  @ApiProperty({ type: Boolean, nullable: true, description: 'Solo de quien apoyaba.' })
  supportConfirmed!: boolean | null;
  @ApiProperty({ description: 'Apoyo ya anulado al solicitar la baja.' }) voided!: boolean;
  @ApiProperty({ type: String, nullable: true }) voidReason!: string | null;
  @ApiProperty({ enum: MOBILE_UNIT_ABSENCE_KINDS, nullable: true })
  away!: MobileUnitAbsenceKind | null;
  @ApiProperty() startedThatDay!: boolean;
  @ApiProperty() endedThatDay!: boolean;
}

class WriteOffRespondersTeamDto {
  @ApiProperty({ enum: WRITE_OFF_SIDES, nullable: true }) side!: WriteOffSide | null;
  @ApiProperty({
    type: [WriteOffResponderDto],
    description: 'Vacío: sin registro de integrantes para esa fecha.',
  })
  people!: WriteOffResponderDto[];
}

/** `responders` de una baja. */
export class WriteOffRespondersDto implements WriteOffResponders {
  @ApiProperty({ enum: WRITE_OFF_SIDES, nullable: true }) side!: WriteOffSide | null;
  @ApiProperty({ type: MobileUnitPersonDto, nullable: true }) chosenBy!: MobileUnitPersonDto | null;
  @ApiProperty({
    type: [WriteOffRespondersTeamDto],
    description: 'Los dos equipos si ese día hubo relevo y no se indicó la hora.',
  })
  teams!: WriteOffRespondersTeamDto[];
}

export const MobileUnitRespondersQuerySchema = z.object({
  occurredOn: z.iso.date(),
  occurredTime: OccurredTimeSchema.optional(),
});

export class MobileUnitRespondersQueryDto {
  @ApiProperty({ format: 'date', description: 'En la zona de la empresa; nunca futura.' })
  @Allow()
  occurredOn!: string;
  @ApiPropertyOptional({ example: '14:30', description: 'HH:mm.' })
  @Allow()
  occurredTime?: string;
}

export class MobileUnitRespondersPreviewDto implements MobileUnitRespondersPreview {
  @ApiProperty({
    enum: MOBILE_UNIT_RESPONDERS_CHOICES,
    description:
      'Qué falta para solicitar la baja: nada, `side` (hubo un relevo) o la hora (hubo más de uno).',
  })
  choice!: MobileUnitRespondersChoice;
  @ApiPropertyOptional({
    type: [WriteOffRespondersTeamDto],
    description:
      'Los dos equipos con `SIDE`; vacío con `TIME`. Solo llega con `inventory.mobile_units.manage` ' +
      'o `inventory.stock.adjust`.',
  })
  teams?: WriteOffRespondersTeamDto[];
}

export class MobileUnitDetailDto extends MobileUnitRecordDto implements MobileUnitDetail {
  @ApiProperty({ type: [MobileUnitContentLineDto] }) contents!: MobileUnitContentLineDto[];
  @ApiPropertyOptional({ type: [MobileUnitDeliveryDto], description: MANAGE_ONLY })
  deliveries?: MobileUnitDeliveryDto[];
  @ApiPropertyOptional({ type: [MobileUnitHistoryEntryDto], description: MANAGE_ONLY })
  history?: MobileUnitHistoryEntryDto[];
  @ApiPropertyOptional({ description: `Se devuelve al abrir un relevo. ${MANAGE_ONLY}` })
  contentsVersion?: string;
  @ApiPropertyOptional({ type: [MobileUnitHandoverRecordDto], description: MANAGE_ONLY })
  handovers?: MobileUnitHandoverRecordDto[];
  @ApiPropertyOptional({ type: [MobileUnitAbsenceRecordDto], description: MANAGE_ONLY })
  absences?: MobileUnitAbsenceRecordDto[];
}

class MobileUnitCandidateDto implements MobileUnitCandidate {
  @ApiProperty({ format: 'uuid' }) userId!: string;
  @ApiProperty() displayName!: string;
  @ApiProperty({ enum: [UserRole.TECHNICIAN, UserRole.CONTRACTOR] }) category!: UserRole;
  @ApiProperty({ description: 'Un contratista solo puede ser responsable.' }) canAssist!: boolean;
  @ApiProperty({ type: String, nullable: true, example: 'Ya está en Unidad norte' })
  unavailableReason!: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Por qué hoy no puede apoyar a otra unidad.',
    example: 'Es responsable de Unidad norte',
  })
  supportUnavailableReason?: string | null;
}

export class MobileUnitCandidatesResponseDto implements MobileUnitCandidatesResponse {
  @ApiProperty({ type: [MobileUnitCandidateDto] }) data!: MobileUnitCandidateDto[];
}
