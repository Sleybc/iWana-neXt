'use client';

import { ListToolbar } from '@iwana/ui';
import type { OfferState } from '@/components/commercial/commercial-offer-params';

interface OfferFilterBarProps {
  /** Promociones (femenino): «Todas / Activas / Inactivas». */
  feminine?: boolean;
  offerState: OfferState;
  atRisk: boolean;
  onStateChange: (state: OfferState) => void;
  onAtRiskChange: (atRisk: boolean) => void;
  busy: boolean;
}

/**
 * Barra de filtros de Combos y Promociones: el estado es de valor único y «En riesgo» una marca
 * independiente (`toggleFilters`). Sin buscador (la API de ofertas no lo tiene) y sin conteos.
 */
export function OfferFilterBar({
  feminine = false,
  offerState,
  atRisk,
  onStateChange,
  onAtRiskChange,
  busy,
}: OfferFilterBarProps) {
  return (
    <ListToolbar
      busy={busy}
      statusFilter={{
        label: 'Filtrar por estado',
        value: offerState,
        onValueChange: (value) => onStateChange(value as OfferState),
        options: [
          { value: 'all', label: feminine ? 'Todas' : 'Todos' },
          { value: 'active', label: feminine ? 'Activas' : 'Activos' },
          { value: 'inactive', label: feminine ? 'Inactivas' : 'Inactivos' },
        ],
      }}
      toggleFilters={{
        label: 'Filtrar por riesgo',
        value: atRisk ? ['risk'] : [],
        onValueChange: (value) => onAtRiskChange(value.includes('risk')),
        options: [{ value: 'risk', label: 'En riesgo' }],
      }}
    />
  );
}
