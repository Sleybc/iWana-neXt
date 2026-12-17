import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import {
  COMMERCIAL_OFFER_ACTIVE_STATE_VALUES,
  type CommercialOfferActiveState,
} from '../utils/commercial-offer-filters';
import { CommercialListQueryDto } from './commercial-list-query.dto';

/** Filtro de ofertas en riesgo / por vencer (alineado a FE `offerStatus=expiring`). */
export const COMMERCIAL_OFFER_STATUS_VALUES = ['expiring'] as const;
export type CommercialOfferStatusFilter = (typeof COMMERCIAL_OFFER_STATUS_VALUES)[number];

/**
 * Query de listado cursor para bundles / promociones (ADR-064).
 * `offerStatus=expiring` aplica la ventana de 7 días + umbral de usos (promos).
 * `status` elige activas (default), inactivas o todas; combinado con `expiring` solo cuentan las
 * activas, igual que «Ofertas en riesgo» del tablero.
 */
export class CommercialOfferListQueryDto extends CommercialListQueryDto {
  @ApiPropertyOptional({
    enum: COMMERCIAL_OFFER_STATUS_VALUES,
    description:
      'Filtra ofertas por vencer: vigencia en ≤7 días (y, en promociones, cerca del límite de usos).',
    example: 'expiring',
  })
  @IsOptional()
  @IsIn(COMMERCIAL_OFFER_STATUS_VALUES)
  offerStatus?: CommercialOfferStatusFilter;

  @ApiPropertyOptional({
    enum: COMMERCIAL_OFFER_ACTIVE_STATE_VALUES,
    default: 'active',
    description:
      'Estado de las ofertas listadas: `active` (default, la respuesta de siempre), `inactive` o `all`. ' +
      'Con `offerStatus=expiring` solo se listan las activas por vencer.',
    example: 'inactive',
  })
  @IsOptional()
  @IsIn(COMMERCIAL_OFFER_ACTIVE_STATE_VALUES)
  status?: CommercialOfferActiveState;
}
