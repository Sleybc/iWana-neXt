import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Allow } from 'class-validator';
import { z } from 'zod';
import { ConsentStatus, ConsentType, ConsentChannel } from '@iwana/shared';

const LegacyConsentTypeSchema = z.enum([
  'DATA_TREATMENT',
  'COMMERCIAL_CONTACT',
  'OPERATIONAL_CONTACT',
]);

// «Revocado» no se registra: revocar es una acción propia sobre una aceptación vigente.
const ConsentResponseSchema = z.enum([
  ConsentStatus.PENDIENTE,
  ConsentStatus.ACEPTADO,
  ConsentStatus.RECHAZADO,
]);
const LegacyConsentStatusSchema = z.enum(['PENDING', 'ACCEPTED', 'REJECTED']);

export const CreateConsentSchema = z.object({
  consentType: z.union([z.nativeEnum(ConsentType), LegacyConsentTypeSchema]),
  status: z.union([ConsentResponseSchema, LegacyConsentStatusSchema]),
  channel: z.nativeEnum(ConsentChannel),
  legalTextVersion: z.string().optional(),
  evidenceRef: z.string().max(255).optional(),
});

export class CreateConsentDto {
  @ApiProperty({
    enum: [...Object.values(ConsentType), ...LegacyConsentTypeSchema.options],
  })
  @Allow()
  consentType: ConsentType | z.infer<typeof LegacyConsentTypeSchema>;

  @ApiProperty({
    enum: [...ConsentResponseSchema.options, ...LegacyConsentStatusSchema.options],
    description: 'Respuesta de la persona. «Revocado» no se admite: usa el endpoint de revocación.',
  })
  @Allow()
  status: z.infer<typeof ConsentResponseSchema> | z.infer<typeof LegacyConsentStatusSchema>;

  @ApiProperty({ enum: ConsentChannel })
  @Allow()
  channel: ConsentChannel;

  @ApiPropertyOptional()
  @Allow()
  legalTextVersion?: string;

  @ApiPropertyOptional({ maxLength: 255 })
  @Allow()
  evidenceRef?: string;
}

export const RevokeConsentSchema = z.object({
  reason: z.string().min(1).max(255),
});

export class RevokeConsentDto {
  @ApiProperty({ minLength: 1, maxLength: 255 })
  @Allow()
  reason: string;
}
