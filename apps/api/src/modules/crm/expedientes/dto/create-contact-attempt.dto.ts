import { ApiProperty } from '@nestjs/swagger';
import { Allow } from 'class-validator';
import { z } from 'zod';
import { ContactChannel, ContactResult } from '@iwana/shared';

export const CreateContactAttemptSchema = z.object({
  channel: z.nativeEnum(ContactChannel),
  result: z.nativeEnum(ContactResult),
  durationMinutes: z.number().int().min(0).max(480).optional(),
  notes: z.string().max(2000).optional(),
  // Ausente conserva lo que haya; `null` lo quita.
  nextContactAt: z.string().datetime({ offset: true }).nullable().optional(),
});

export const UpdateNextContactSchema = z.object({
  nextContactAt: z.string().datetime({ offset: true }).nullable(),
});

export class UpdateNextContactDto {
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  @Allow()
  nextContactAt: string | null;
}

export class CreateContactAttemptDto {
  @Allow()
  channel: ContactChannel;

  @Allow()
  result: ContactResult;

  @Allow()
  durationMinutes?: number;

  @Allow()
  notes?: string;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    required: false,
    description:
      'Ausente conserva la fecha; null la quita. 400 NEXT_CONTACT_IN_PAST o NEXT_CONTACT_REQUIRED (con REPROGRAMADO); 409 EXPEDIENTE_STAGE_CLOSED.',
  })
  @Allow()
  nextContactAt?: string | null;
}
