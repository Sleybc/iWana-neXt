import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  RESCHEDULE_VISIT_REASON_MAX_LENGTH,
  RescheduleVisitRequestSchema,
  type RescheduleVisitRequest,
} from '@iwana/shared';
import { Transform } from 'class-transformer';
import { IsDateString, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

/** Cuerpo de reagendar: el contrato congelado vive en `@iwana/shared` (reschedule-visit.ts). */
export const RescheduleEventSchema = RescheduleVisitRequestSchema;

export type RescheduleEventInput = RescheduleVisitRequest;

/** DTO HTTP de `POST /wfm/events/:id/reschedule`; el servicio vuelve a validar con el esquema. */
export class RescheduleEventDto {
  @ApiProperty({
    example: '2026-06-02T09:00:00Z',
    description: 'Nuevo inicio programado (ISO 8601 con desfase)',
  })
  @IsDateString({ strict: false })
  scheduledStartAt: string;

  @ApiProperty({
    example: '2026-06-02T11:00:00Z',
    description: 'Nuevo fin programado; la duración mínima es de 15 minutos',
  })
  @IsDateString({ strict: false })
  scheduledEndAt: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Nuevo responsable. Sin él no cambia. Mismas reglas que al agendar',
  })
  @IsOptional()
  @IsUUID()
  assignedUserId?: string;

  @ApiProperty({
    example: 'Solicitud del cliente por indisponibilidad',
    maxLength: RESCHEDULE_VISIT_REASON_MAX_LENGTH,
    description: 'Motivo del reagendamiento, de 1 a 120 caracteres sin espacios sobrantes',
  })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(RESCHEDULE_VISIT_REASON_MAX_LENGTH)
  reason: string;

  @ApiProperty({
    example: '2026-06-01T15:00:00.123Z',
    description: '`updatedAt` que leyó el cliente; se compara al milisegundo con la visita vigente',
  })
  @IsDateString({ strict: false })
  expectedUpdatedAt: string;

  @ApiPropertyOptional({ description: 'Notas adicionales del reagendamiento' })
  @IsOptional()
  @IsString()
  notes?: string | null;
}

/** Entrada del historial de `GET /wfm/events/:id/reschedules` (contrato en `@iwana/shared`). */
export class RescheduleHistoryItemDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ format: 'date-time' }) changedAt: string;
  @ApiProperty({ format: 'uuid', description: 'Quien reagendó' }) changedBy: string;
  @ApiProperty({ format: 'date-time' }) fromStartAt: string;
  @ApiProperty({ format: 'date-time' }) fromEndAt: string;
  @ApiProperty({ format: 'date-time' }) toStartAt: string;
  @ApiProperty({ format: 'date-time' }) toEndAt: string;
  @ApiProperty({ maxLength: RESCHEDULE_VISIT_REASON_MAX_LENGTH }) reason: string;
  @ApiProperty({
    format: 'uuid',
    nullable: true,
    description: 'Responsable anterior; null en los registros previos a guardarlo',
  })
  fromAssignedUserId: string | null;
  @ApiProperty({
    format: 'uuid',
    nullable: true,
    description: 'Responsable nuevo; null en los registros previos a guardarlo',
  })
  toAssignedUserId: string | null;
}
