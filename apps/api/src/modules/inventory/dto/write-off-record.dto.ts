import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { WriteOffReason, WriteOffStatus } from '@iwana/shared';
import type { WriteOffDetail } from '../services/write-off.service';
import { WriteOffRespondersDto } from './mobile-units.dto';

class WriteOffLocationDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() code!: string;
}

class WriteOffItemDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() sku!: string;
  @ApiProperty() name!: string;
}

class WriteOffSerializedAssetDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() serialNumber!: string;
  @ApiProperty({ format: 'uuid' }) inventoryItemId!: string;
}

class WriteOffMovementDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() movementNumber!: string;
}

/** Lectura de una baja. */
export class WriteOffRecordDto implements WriteOffDetail {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) tenantId!: string;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) serializedAssetId!: string | null;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) itemId!: string | null;
  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: '`null` si se perdió un equipo en tránsito.',
  })
  locationId!: string | null;
  @ApiProperty() quantity!: string;
  @ApiProperty({ type: String, nullable: true }) idempotencyKey!: string | null;
  @ApiProperty({ enum: WriteOffReason }) reason!: WriteOffReason;
  @ApiProperty({ enum: WriteOffStatus }) status!: WriteOffStatus;
  @ApiProperty({ format: 'uuid' }) requestedByUserId!: string;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) approvedByUserId!: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) approvedAt!: Date | null;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) stockMovementId!: string | null;
  @ApiProperty({ type: String, nullable: true }) notes!: string | null;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) rejectedByUserId!: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) rejectedAt!: Date | null;
  @ApiProperty({ type: String, nullable: true }) rejectionNotes!: string | null;
  @ApiProperty({
    type: String,
    format: 'date',
    nullable: true,
    description: 'Fecha de lo ocurrido, en la zona de la empresa.',
  })
  occurredOn!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    example: '14:30:00',
    description: 'Hora de lo ocurrido, HH:mm:ss; `null` si no se indicó.',
  })
  occurredTime!: string | null;
  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'Relevo de la unidad móvil cuyo faltante originó la baja.',
  })
  handoverId!: string | null;
  @ApiProperty({ format: 'date-time' }) createdAt!: Date;
  @ApiProperty({ format: 'date-time' }) updatedAt!: Date;
  @ApiProperty({ type: WriteOffLocationDto, nullable: true }) location!: WriteOffLocationDto | null;
  @ApiProperty({ type: WriteOffItemDto, nullable: true }) item!: WriteOffItemDto | null;
  @ApiProperty({ type: WriteOffSerializedAssetDto, nullable: true })
  serializedAsset!: WriteOffSerializedAssetDto | null;
  @ApiProperty({ type: WriteOffMovementDto, nullable: true }) movement!: WriteOffMovementDto | null;
  @ApiProperty({ description: 'Hay otra baja pendiente del mismo material.' })
  possibleDuplicate!: boolean;
  @ApiPropertyOptional({
    type: WriteOffRespondersDto,
    nullable: true,
    description: 'Solo llega con `inventory.mobile_units.manage` o `inventory.stock.adjust`.',
  })
  responders?: WriteOffRespondersDto | null;
}
