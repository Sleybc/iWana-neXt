import { ApiProperty } from '@nestjs/swagger';
import { PartyContactType } from '@iwana/shared';
import type { PartyContact } from '../entities/party-contact.entity';

/** Contacto tal como sale de la API: nunca lleva el valor cifrado ni su huella de búsqueda. */
export class PartyContactResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  partyId: string;

  @ApiProperty({ enum: PartyContactType })
  type: PartyContactType;

  @ApiProperty({ nullable: true, type: String })
  value: string | null;

  @ApiProperty()
  isPrimary: boolean;

  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  verifiedAt: Date | null;

  @ApiProperty({ nullable: true, type: Object })
  metadata: Record<string, unknown> | null;

  @ApiProperty({ format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ format: 'date-time' })
  updatedAt: Date;
}

/** `value` es el ya descifrado; los campos cifrados se quedan en el servidor. */
export function toPartyContactResponse(
  contact: PartyContact,
  value: string | null,
): PartyContactResponseDto {
  return {
    id: contact.id,
    partyId: contact.partyId,
    type: contact.type,
    value,
    isPrimary: contact.isPrimary,
    verifiedAt: contact.verifiedAt,
    metadata: contact.metadata,
    createdAt: contact.createdAt,
    updatedAt: contact.updatedAt,
  };
}
