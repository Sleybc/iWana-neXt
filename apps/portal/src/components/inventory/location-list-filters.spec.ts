import { StockLocationStatus, StockLocationType } from '@iwana/shared';
import {
  EMPTY_LOCATION_LIST_FILTERS,
  hasActiveLocationListFilters,
  locationListFiltersToParams,
} from './location-list-filters';

describe('location-list-filters', () => {
  it('sin filtros no envía parámetros', () => {
    expect(locationListFiltersToParams(EMPTY_LOCATION_LIST_FILTERS)).toEqual({});
    expect(hasActiveLocationListFilters(EMPTY_LOCATION_LIST_FILTERS)).toBe(false);
  });

  it('traduce búsqueda, tipo, estado y «con material» a la consulta', () => {
    const filters = {
      search: '  norte ',
      typeFilter: StockLocationType.MAIN_WAREHOUSE,
      statusFilter: StockLocationStatus.ACTIVE,
      onlyWithStock: true,
    };

    expect(locationListFiltersToParams(filters)).toEqual({
      search: 'norte',
      type: StockLocationType.MAIN_WAREHOUSE,
      status: StockLocationStatus.ACTIVE,
      withStock: true,
    });
    expect(hasActiveLocationListFilters(filters)).toBe(true);
  });
});
