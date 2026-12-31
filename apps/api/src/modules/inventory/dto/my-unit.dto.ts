import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Allow } from 'class-validator';
import {
  MOBILE_UNIT_CONFIRMATION_STATUSES,
  MOBILE_UNIT_CONFIRMATION_SUBJECTS,
  MOBILE_UNIT_NOTE_MAX_LENGTH,
  MOBILE_UNIT_NOTE_NOTICE,
  type MobileUnitConfirmationStatus,
  type MobileUnitConfirmationSubject,
  type MyUnit,
  type MyUnitConfirmation,
  type MyUnitPlace,
  type MyUnitUnconfirmedEntry,
} from '@iwana/shared';
import {
  MobileUnitContentLineDto,
  MobileUnitEntryLineDto,
  MobileUnitPersonDto,
  MobileUnitRefDto,
  MobileUnitTeamDto,
} from './mobile-units.dto';

const VERSION =
  '`version` de la confirmación que se revisó. Obligatoria en un apoyo o un relevo; una entrega no la lleva.';

export class ConfirmMyUnitDto {
  @ApiPropertyOptional({ description: VERSION }) @Allow() version?: string;
}

export class ReportMyUnitDifferenceDto {
  @ApiProperty({
    maxLength: MOBILE_UNIT_NOTE_MAX_LENGTH,
    description: `Qué no coincide. ${MOBILE_UNIT_NOTE_NOTICE}`,
  })
  @Allow()
  note!: string;
  @ApiPropertyOptional({ description: VERSION }) @Allow() version?: string;
}

class MyUnitHandoverDto {
  @ApiProperty({ type: MobileUnitPersonDto }) nextLead!: MobileUnitPersonDto;
  @ApiProperty({ type: [MobileUnitPersonDto] }) leaving!: MobileUnitPersonDto[];
  @ApiProperty({ type: [MobileUnitPersonDto] }) entering!: MobileUnitPersonDto[];
}

export class MyUnitConfirmationDto implements MyUnitConfirmation {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: MOBILE_UNIT_CONFIRMATION_SUBJECTS }) subject!: MobileUnitConfirmationSubject;
  @ApiProperty({ type: MobileUnitRefDto }) unit!: MobileUnitRefDto;
  @ApiProperty({ enum: MOBILE_UNIT_CONFIRMATION_STATUSES }) status!: MobileUnitConfirmationStatus;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) decidedAt!: string | null;
  @ApiProperty({
    type: [MobileUnitEntryLineDto],
    description:
      'Entrega: lo que entró. Relevo: lo que quedó según el conteo. Apoyo: lo que hay ahora o, si ' +
      'ya confirmó, la lista que confirmó.',
  })
  lines!: MobileUnitEntryLineDto[];
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Se envía al decidir un apoyo o un relevo; `null` si no aplica.',
  })
  version!: string | null;
  @ApiProperty({ type: [MobileUnitEntryLineDto], description: 'Lo que faltó en el conteo.' })
  missing!: MobileUnitEntryLineDto[];
  @ApiProperty({ type: MobileUnitPersonDto, nullable: true, description: 'Quién apoya.' })
  supporter!: MobileUnitPersonDto | null;
  @ApiProperty({ type: MyUnitHandoverDto, nullable: true, description: 'Qué cambia el relevo.' })
  handover!: MyUnitHandoverDto | null;
  @ApiProperty({ type: 'integer' }) confirmedCount!: number;
  @ApiProperty({ type: 'integer', description: 'Personas a las que se les pidió.' })
  requestedCount!: number;
  @ApiProperty({ type: String, nullable: true, description: 'Lo último que reporté.' })
  differenceNote!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Cómo se resolvió.' })
  resolutionNote!: string | null;
}

class MyUnitUnconfirmedEntryDto implements MyUnitUnconfirmedEntry {
  @ApiProperty({ format: 'uuid' }) movementId!: string;
  @ApiProperty({ format: 'date-time' }) enteredAt!: string;
  @ApiProperty({ type: [MobileUnitEntryLineDto] }) lines!: MobileUnitEntryLineDto[];
}

class MyUnitPlaceDto implements MyUnitPlace {
  @ApiProperty({ enum: ['MEMBER', 'SUPPORT'] }) relation!: MyUnitPlace['relation'];
  @ApiProperty({ type: MobileUnitRefDto }) unit!: MobileUnitRefDto;
  @ApiProperty({ description: 'Estoy fuera temporalmente o apoyando a otra.' }) away!: boolean;
  @ApiProperty({ type: [MobileUnitContentLineDto] }) contents!: MobileUnitContentLineDto[];
  @ApiProperty({ type: MobileUnitTeamDto }) team!: MobileUnitTeamDto;
  @ApiProperty({
    type: [MyUnitUnconfirmedEntryDto],
    description: 'Sin entrega confirmada: ajustes, conteos y retiros en cliente desde que estoy.',
  })
  entriesWithoutDelivery!: MyUnitUnconfirmedEntryDto[];
}

export class MyUnitDto implements MyUnit {
  @ApiProperty({ type: [MyUnitPlaceDto] }) places!: MyUnitPlaceDto[];
  @ApiProperty({ type: [MyUnitConfirmationDto] }) confirmations!: MyUnitConfirmationDto[];
}
