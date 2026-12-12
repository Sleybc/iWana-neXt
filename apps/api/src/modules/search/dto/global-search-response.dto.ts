import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class GlobalSearchItemDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ enum: ['tenant', 'user', 'module'] })
  type: 'tenant' | 'user' | 'module';

  @ApiProperty({
    description:
      'Nombre visible. Un usuario sin nombre lleva «Usuario sin nombre», nunca su correo.',
  })
  title: string;

  @ApiProperty({ description: 'Detalle sin datos personales (en usuarios, la empresa).' })
  subtitle: string;

  @ApiPropertyOptional()
  meta?: string;

  @ApiProperty({ description: 'Ruta de la consola armada con ids, sin datos personales.' })
  route: string;

  @ApiProperty({
    type: [String],
    description:
      'Fragmentos resaltados. Nunca incluyen el correo del usuario: ese campo coincide solo como `matchedBy`.',
  })
  highlights: string[];

  @ApiProperty({
    enum: ['email', 'slug'],
    nullable: true,
    description:
      'Identificador que coincidió con la búsqueda, sin su valor («Coincide el correo»). `null` si coincidió por texto.',
  })
  matchedBy: 'email' | 'slug' | null;
}

export class GlobalSearchExactMatchDto {
  @ApiProperty({ enum: ['tenants', 'users'] })
  type: 'tenants' | 'users';

  @ApiProperty()
  id: string;
}

export class GlobalSearchGroupDto {
  @ApiProperty({ enum: ['tenants', 'users', 'modules'] })
  type: 'tenants' | 'users' | 'modules';

  @ApiProperty()
  label: string;

  @ApiProperty()
  total: number;

  @ApiProperty({ type: [GlobalSearchItemDto] })
  items: GlobalSearchItemDto[];
}

export class GlobalSearchResponseDto {
  @ApiProperty()
  query: string;

  @ApiProperty({ type: [GlobalSearchGroupDto] })
  groups: GlobalSearchGroupDto[];

  @ApiProperty({
    type: GlobalSearchExactMatchDto,
    nullable: true,
    description:
      'Registro único cuyo identificador completo (slug de empresa o correo) es el texto buscado: alimenta «Mejor coincidencia». Solo tipo e id.',
  })
  exactMatch: GlobalSearchExactMatchDto | null;

  @ApiProperty()
  tookMs: number;
}

export class GlobalSearchRateLimitedDto {
  @ApiProperty({ enum: ['GLOBAL_SEARCH_RATE_LIMITED'] })
  code: 'GLOBAL_SEARCH_RATE_LIMITED';

  @ApiProperty()
  message: string;

  @ApiProperty({ enum: ['minute', 'hour'] })
  window: 'minute' | 'hour';

  @ApiProperty({ minimum: 1, maximum: 3600 })
  retryAfterSeconds: number;
}

export class GlobalSearchRebuildResponseDto {
  @ApiProperty({ type: [String] })
  collections: string[];

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'number' },
    description: 'Cantidad de documentos indexados por colección.',
  })
  counts: Record<string, number>;
}
