import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { CustomerSegment } from '@iwana/shared';
import { CONTRACT_PLAN_ID_MAX_LENGTH } from '../utils/contract-plan-id.util';

/** Consulta de la tarifa que el alta aceptará como `expectedMonthlyPrice`. */
export class ContractPlanPriceQueryDto {
  @ApiProperty({
    format: 'uuid',
    description:
      'ID del plan del catálogo. Un identificador que no es UUID responde 422 PLAN_UNAVAILABLE, igual que el alta.',
  })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(CONTRACT_PLAN_ID_MAX_LENGTH)
  planId: string;
}

/** Consulta de la tarifa que el cambio de plan aceptará; el segmento es el del suscriptor. */
export class ContractPlanChangePriceQueryDto {
  @ApiProperty({
    description:
      'ID del plan del catálogo. Un identificador que no es UUID responde 422 PLAN_UNAVAILABLE, igual que el cambio.',
    minLength: 1,
    maxLength: CONTRACT_PLAN_ID_MAX_LENGTH,
  })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(CONTRACT_PLAN_ID_MAX_LENGTH)
  planId: string;
}

export class ContractPlanPriceResponseDto {
  @ApiProperty({ format: 'uuid' })
  planId: string;

  @ApiProperty({
    enum: CustomerSegment,
    description: 'Segmento del suscriptor con el que se calculó la tarifa.',
  })
  customerSegment: CustomerSegment;

  @ApiProperty({
    type: Number,
    description:
      'Tarifa mensual vigente; es el valor que el alta o el cambio de plan aceptan como expectedMonthlyPrice.',
  })
  monthlyPrice: number;
}
