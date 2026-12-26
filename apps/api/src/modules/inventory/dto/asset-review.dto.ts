import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Allow } from 'class-validator';
import { z } from 'zod';
import {
  ASSET_REVIEW_NOTES_MAX_LENGTH,
  FINISH_TESTING_OUTCOMES,
  SerializedAssetStatus,
  type AssetReviewResponse,
  type FinishRepairRequest,
  type FinishTestingOutcome,
  type FinishTestingRequest,
} from '@iwana/shared';

/** La nota se recorta; vacía o nula equivale a no enviarla. */
const notes = z.preprocess(
  (value) => (typeof value === 'string' ? value.trim() || undefined : (value ?? undefined)),
  z.string().max(ASSET_REVIEW_NOTES_MAX_LENGTH).optional(),
);

export const FinishTestingSchema = z
  .object({ outcome: z.enum(FINISH_TESTING_OUTCOMES), notes })
  .strict()
  .superRefine((value, ctx) => {
    if (value.outcome === 'NEEDS_REPAIR' && !value.notes) {
      ctx.addIssue({ code: 'custom', message: 'Describe qué hay que reparar.', path: ['notes'] });
    }
  });

export const FinishRepairSchema = z.object({ notes }).strict();

export type FinishTestingInput = z.infer<typeof FinishTestingSchema>;
export type FinishRepairInput = z.infer<typeof FinishRepairSchema>;

const NOTES_PROPERTY = {
  maxLength: ASSET_REVIEW_NOTES_MAX_LENGTH,
  description: 'Se recorta; vacía equivale a no enviarla.',
};

export class FinishTestingDto implements FinishTestingRequest {
  @ApiProperty({ enum: FINISH_TESTING_OUTCOMES })
  @Allow()
  outcome!: FinishTestingOutcome;

  @ApiPropertyOptional({ ...NOTES_PROPERTY, description: 'Obligatoria con NEEDS_REPAIR.' })
  @Allow()
  notes?: string;
}

export class FinishRepairDto implements FinishRepairRequest {
  @ApiPropertyOptional(NOTES_PROPERTY)
  @Allow()
  notes?: string;
}

export class AssetReviewResponseDto implements AssetReviewResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: SerializedAssetStatus }) currentStatus!: SerializedAssetStatus;
  @ApiProperty({ format: 'uuid' }) currentLocationId!: string;
}
