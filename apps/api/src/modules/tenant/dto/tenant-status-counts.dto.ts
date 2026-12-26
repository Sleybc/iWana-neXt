import { ApiProperty } from '@nestjs/swagger';
import { TenantStatus, type TenantStatusCounts } from '@iwana/shared';

export class TenantStatusCountsDto implements TenantStatusCounts {
  @ApiProperty({ type: 'integer' })
  total: number;

  @ApiProperty({
    type: 'object',
    required: Object.values(TenantStatus),
    properties: Object.fromEntries(
      Object.values(TenantStatus).map((status) => [status, { type: 'integer' as const }]),
    ),
  })
  byStatus: Record<TenantStatus, number>;
}
