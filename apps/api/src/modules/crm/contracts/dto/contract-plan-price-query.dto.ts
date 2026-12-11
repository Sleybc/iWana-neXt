import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEnum, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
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

  @ApiPropertyOptional({
    enum: CustomerSegment,
    description:
      'Segmento del servicio. Si se omite se usa el del suscriptor; sin ninguno responde 422 CUSTOMER_SEGMENT_REQUIRED.',
  })
  @IsOptional()
  @IsEnum(CustomerSegment)
  customerSegment?: CustomerSegment;
}

export class ContractPlanPriceResponseDto {
  @ApiProperty({ format: 'uuid' })
  planId: string;

  @ApiProperty({ enum: CustomerSegment, description: 'Segmento efectivo con el que se calculó.' })
  customerSegment: CustomerSegment;

  @ApiProperty({
    type: Number,
    description:
      'Tarifa mensual vigente; es el valor que el alta acepta como expectedMonthlyPrice.',
  })
  monthlyPrice: number;
}
