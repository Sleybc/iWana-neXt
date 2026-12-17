import { CustomerSegment } from '@iwana/shared';
import type { CommercialPriceHistoryEntry } from '@/lib/api-client';
import { parsePriceInput } from './CatalogPriceDialog';
import { residentialPriceRows } from './CatalogPriceSection';

function entry(overrides: Partial<CommercialPriceHistoryEntry>): CommercialPriceHistoryEntry {
  return {
    id: 'p1',
    itemId: 'item-1',
    customerSegment: CustomerSegment.RESIDENTIAL,
    basePrice: '89900.00',
    installationFee: '0.00',
    validFrom: '2026-01-01T00:00:00.000Z',
    validTo: null,
    isCurrent: true,
    ...overrides,
  };
}

describe('parsePriceInput', () => {
  it('valida en el orden del contrato y devuelve el precio entero', () => {
    expect(parsePriceInput('', 1000, false)).toEqual({ error: 'Escribe el precio nuevo.' });
    expect(parsePriceInput('89,9', 1000, false)).toEqual({
      error: 'Escribe solo números enteros, por ejemplo 89900.',
    });
    expect(parsePriceInput('0', 1000, false)).toEqual({
      error: 'El precio debe ser mayor que cero.',
    });
    expect(parsePriceInput('1000', 1000, false)).toEqual({
      error: 'El precio nuevo debe ser distinto del vigente.',
    });
    expect(parsePriceInput(' 99000 ', 1000, false)).toEqual({ price: 99000 });
  });

  it('comodato admite cero', () => {
    expect(parsePriceInput('0', 1000, true)).toEqual({ price: 0 });
  });
});

describe('residentialPriceRows', () => {
  it('deja solo el segmento residencial, del más reciente al más antiguo y un único vigente', () => {
    const rows = residentialPriceRows([
      entry({
        id: 'old',
        validFrom: '2025-01-01T00:00:00.000Z',
        validTo: '2026-01-01T00:00:00.000Z',
        isCurrent: false,
      }),
      entry({ id: 'other', customerSegment: CustomerSegment.CORPORATE, isCurrent: true }),
      entry({ id: 'now' }),
    ]);

    expect(rows.map((row) => row.id)).toEqual(['now', 'old']);
    expect(rows.filter((row) => row.current)).toHaveLength(1);
  });
});
