import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Allow } from 'class-validator';
import { z } from 'zod';
import {
  STOCK_LEVELS,
  STOCK_OVERVIEW_SORT_FIELDS,
  StockLocationType,
  type CustodySummaryRecord,
  type CustodySummaryResponse,
  type StockBreakdownLocation,
  type StockBreakdownResponse,
  type StockControlMode,
  type StockLevel,
  type StockLevelCounts,
  type StockLocationGroup,
  type StockOverviewRecord,
  type StockOverviewResponse,
  type StockOverviewSortField,
} from '@iwana/shared';
import { DEFAULT_LIMIT, ListMetaDto, MAX_LIMIT } from '../../../common/pagination';

const emptyToUndefined = (value: unknown) => (value === '' || value === null ? undefined : value);

const pageShape = {
  page: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).default(1)),
  limit: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT),
  ),
};

export const ListStockOverviewQuerySchema = z.object({
  search: z.preprocess(emptyToUndefined, z.string().trim().max(160).optional()),
  level: z.preprocess(emptyToUndefined, z.enum(STOCK_LEVELS).optional()),
  stockLocationId: z.preprocess(emptyToUndefined, z.string().uuid().optional()),
  custody: z.preprocess(
    // Idempotente: el controlador vuelve a pasar la salida del pipe por el esquema.
    (value) => (value === 'true' ? true : value === 'false' ? false : emptyToUndefined(value)),
    z.boolean().optional(),
  ),
  sortBy: z.preprocess(emptyToUndefined, z.enum(STOCK_OVERVIEW_SORT_FIELDS).default('urgency')),
  sortDir: z.preprocess(emptyToUndefined, z.enum(['asc', 'desc']).default('asc')),
  ...pageShape,
});
export type ListStockOverviewQuery = z.output<typeof ListStockOverviewQuerySchema>;

export const ListCustodySummaryQuerySchema = z.object(pageShape);
export type ListCustodySummaryQuery = z.output<typeof ListCustodySummaryQuerySchema>;

export class ListCustodySummaryQueryDto {
  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @Allow()
  page?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: MAX_LIMIT, default: DEFAULT_LIMIT })
  @Allow()
  limit?: number;
}

export class ListStockOverviewQueryDto extends ListCustodySummaryQueryDto {
  @ApiPropertyOptional({ description: 'Nombre, SKU, categoría o serial de un equipo.' })
  @Allow()
  search?: string;

  @ApiPropertyOptional({ enum: STOCK_LEVELS, description: '`below-minimum` incluye `out`.' })
  @Allow()
  level?: StockLevel;

  @ApiPropertyOptional({ format: 'uuid', description: 'Solo productos con existencia allí.' })
  @Allow()
  stockLocationId?: string;

  // Tipado como cadena: la conversión implícita del pipe global volvería `true` un "false".
  @ApiPropertyOptional({
    enum: ['true', 'false'],
    description: 'Solo productos con existencia en bodegas móviles.',
  })
  @Allow()
  custody?: string;

  @ApiPropertyOptional({ enum: STOCK_OVERVIEW_SORT_FIELDS, default: 'urgency' })
  @Allow()
  sortBy?: StockOverviewSortField;

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'asc' })
  @Allow()
  sortDir?: string;
}

const AVAILABLE_DESCRIPTION =
  'Existencia menos reservado de los saldos utilizables, sin los equipos en pruebas o en reparación.';
const UNAVAILABLE_DESCRIPTION =
  'Existencia menos reservado de lo no utilizable: sitio del cliente, cuarentena, reparación, ' +
  'desecho, consumo interno, condición dañada y equipos en pruebas o en reparación.';

class StockOverviewCategoryDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
}

export class StockOverviewRecordDto implements StockOverviewRecord {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() sku!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ type: StockOverviewCategoryDto }) category!: StockOverviewCategoryDto;
  @ApiProperty({ enum: ['SERIAL', 'QUANTITY'] }) controlMode!: StockControlMode;
  @ApiProperty() unitOfMeasure!: string;
  @ApiProperty({ example: '12.00', description: 'available + reserved + unavailable' })
  onHand!: string;
  @ApiProperty({ example: '2.00' }) reserved!: string;
  @ApiProperty({ example: '7.00', description: AVAILABLE_DESCRIPTION }) available!: string;
  @ApiProperty({ example: '3.00', description: UNAVAILABLE_DESCRIPTION }) unavailable!: string;
  @ApiProperty({ type: String, nullable: true }) locationOnHand!: string | null;
  @ApiProperty() minimumStock!: string;
  @ApiProperty() reorderPoint!: string;
  @ApiProperty({
    enum: STOCK_LEVELS,
    description: 'Sin control de inventario no se evalúa y es `ok`.',
  })
  level!: StockLevel;
  @ApiProperty({
    description:
      '`false`: se muestra porque tiene existencia y no entra en ningún conteo ni filtro de nivel.',
  })
  inventoryControlled!: boolean;
}

class StockLevelCountsDto implements StockLevelCounts {
  @ApiProperty({
    type: 'integer',
    description:
      'Suma de los tres niveles más los productos sin control de inventario que tienen existencia.',
  })
  all!: number;
  @ApiProperty({ type: 'integer' }) belowMinimum!: number;
  @ApiProperty({ type: 'integer' }) belowReorder!: number;
  @ApiProperty({ type: 'integer' }) ok!: number;
}

export class StockOverviewResponseDto implements StockOverviewResponse {
  @ApiProperty({ type: [StockOverviewRecordDto] }) data!: StockOverviewRecordDto[];
  @ApiProperty({ type: ListMetaDto }) meta!: ListMetaDto;
  @ApiProperty({ type: StockLevelCountsDto }) levelCounts!: StockLevelCountsDto;
}

class StockBreakdownLocationDto implements StockBreakdownLocation {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() code!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: StockLocationType }) type!: StockLocationType;
  @ApiProperty({ enum: ['warehouse', 'custody', 'other'] }) group!: StockLocationGroup;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) responsibleRefId!: string | null;
  @ApiProperty() onHand!: string;
  @ApiProperty() reserved!: string;
  @ApiProperty({ description: AVAILABLE_DESCRIPTION }) available!: string;
  @ApiProperty({ description: UNAVAILABLE_DESCRIPTION }) unavailable!: string;
}

export class StockBreakdownResponseDto implements StockBreakdownResponse {
  @ApiProperty({ format: 'uuid' }) itemId!: string;
  @ApiProperty() onHand!: string;
  @ApiProperty() reserved!: string;
  @ApiProperty({ description: AVAILABLE_DESCRIPTION }) available!: string;
  @ApiProperty({ description: UNAVAILABLE_DESCRIPTION }) unavailable!: string;
  @ApiProperty({ type: [StockBreakdownLocationDto] }) locations!: StockBreakdownLocationDto[];
}

class CustodySummaryRecordDto implements CustodySummaryRecord {
  @ApiProperty({ format: 'uuid' }) locationId!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: [StockLocationType.MOBILE_TECHNICIAN, StockLocationType.MOBILE_CREW] })
  type!: CustodySummaryRecord['type'];
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) responsibleRefId!: string | null;
  @ApiProperty({ type: 'integer' }) serializedUnits!: number;
  @ApiProperty({ type: 'integer' }) quantityProducts!: number;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) oldestSince!: string | null;
}

export class CustodySummaryResponseDto implements CustodySummaryResponse {
  @ApiProperty({ type: [CustodySummaryRecordDto] }) data!: CustodySummaryRecordDto[];
  @ApiProperty({ type: ListMetaDto }) meta!: ListMetaDto;
}
