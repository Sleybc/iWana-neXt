import { Transform, Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';

export class GlobalSearchQueryDto {
  @ApiProperty({
    example: 'lili',
    minLength: 3,
    description: 'Texto de búsqueda global. Requiere mínimo 3 caracteres (§3.38).',
  })
  // El mínimo se mide sin espacios: `  *` no puede llegar a Typesense como comodín.
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(3)
  @MaxLength(120)
  q: string;

  @ApiPropertyOptional({
    example: 5,
    default: 5,
    minimum: 1,
    maximum: 10,
    description: 'Cantidad máxima de resultados por grupo.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10)
  limit?: number;
}
