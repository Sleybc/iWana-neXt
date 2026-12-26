import {
  buildStockOverviewParams,
  parseStockLocation,
  parseStockSort,
  resolveStockView,
  STOCK_ASSET_STATUSES,
  stockLocationName,
} from './stock-existences';

describe('stock-existences', () => {
  it('recorta la búsqueda al máximo de la API y omite lo vacío', () => {
    expect(buildStockOverviewParams({ search: '   ', page: 2, limit: 20 })).toEqual({
      page: 2,
      limit: 20,
    });
    expect(
      buildStockOverviewParams({ search: 'a'.repeat(200), page: 1, limit: 10 }).search,
    ).toHaveLength(160);
  });

  it('solo admite ubicaciones y órdenes que la API entiende', () => {
    expect(parseStockLocation('custody')).toBe('custody');
    expect(parseStockLocation('loc-1')).toBeFalsy();
    expect(parseStockSort({ by: 'precio', dir: 'asc' })).toBeFalsy();
    expect(resolveStockView('otra')).toBe('existences');
  });

  it('los equipos «en poder» excluyen los que ya salieron', () => {
    const statuses = STOCK_ASSET_STATUSES.split(',');
    for (const gone of ['SOLD', 'INTERNAL_CONSUMED', 'WRITTEN_OFF', 'LOST', 'ORDERED']) {
      expect(statuses).not.toContain(gone);
    }
    expect(statuses.length).toBeGreaterThan(0);
  });

  it('en custodia nombra al técnico y en bodega, la bodega', () => {
    const users = new Map([['user-1', 'Técnico Norte']]);
    const location = { name: 'Bodega 3', responsibleRefId: 'user-1' };

    expect(stockLocationName({ ...location, group: 'custody' }, users)).toBe('Técnico Norte');
    expect(stockLocationName({ ...location, group: 'warehouse' }, users)).toBe('Bodega 3');
    expect(stockLocationName({ ...location, group: 'custody' }, new Map())).toBe('Bodega 3');
  });
});
