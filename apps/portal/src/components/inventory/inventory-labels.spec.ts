import {
  PurchaseRequestFulfillmentStatus,
  PurchaseRequestStatus,
  StockMovementOrigin,
} from '@iwana/shared';
import {
  formatInventoryDate,
  formatInventoryDateOnly,
  getPurchaseRequestDisplayStatus,
  getStockMovementOriginLabel,
} from './inventory-labels';

describe('formatInventoryDateOnly', () => {
  const originalTZ = process.env.TZ;

  beforeAll(() => {
    // América/Bogotá: UTC-5, sin horario de verano — reproduce el bug reportado
    // por el usuario, que un CI con TZ=UTC nunca habría detectado.
    process.env.TZ = 'America/Bogota';
  });

  afterAll(() => {
    process.env.TZ = originalTZ;
  });

  it('no retrocede un día en una zona horaria detrás de UTC (columna `date` pura)', () => {
    expect(formatInventoryDateOnly('2026-09-09')).toBe('9/09/2026');
  });

  it('retorna "Sin fecha" para valores vacíos', () => {
    expect(formatInventoryDateOnly(null)).toBe('Sin fecha');
    expect(formatInventoryDateOnly(undefined)).toBe('Sin fecha');
  });

  it('reproduce el bug si se usa formatInventoryDate (timestamps) sobre una fecha `date` pura', () => {
    // Documenta por qué formatInventoryDate no sirve para columnas `date`: sin
    // timeZone: 'UTC' explícito, América/Bogotá retrocede la medianoche UTC al día anterior.
    expect(formatInventoryDate('2026-09-09')).toBe('8/09/2026');
  });
});

describe('origen de movimientos', () => {
  it('todo origen tiene nombre en español, incluido el reacondicionamiento', () => {
    for (const origin of Object.values(StockMovementOrigin)) {
      expect(getStockMovementOriginLabel(origin)).not.toBe(origin);
      expect(getStockMovementOriginLabel(origin)).not.toMatch(/_|^[A-Z]{2,}/);
    }
    expect(getStockMovementOriginLabel(StockMovementOrigin.REFURBISH)).toBe('Reacondicionamiento');
  });
});

describe('getPurchaseRequestDisplayStatus', () => {
  const received = {
    status: PurchaseRequestStatus.CONVERTED_TO_PO,
    fulfillmentStatus: PurchaseRequestFulfillmentStatus.RECEIVED,
  };

  it('advierte cuando la orden se cerró con cantidades sin recibir', () => {
    expect(getPurchaseRequestDisplayStatus({ ...received, closedWithShortage: true })).toEqual({
      label: 'Cerrada con faltantes',
      variant: 'warning',
    });
  });

  it('conserva «Recibida y cerrada» cuando llegó todo', () => {
    expect(getPurchaseRequestDisplayStatus({ ...received, closedWithShortage: false })).toEqual({
      label: 'Recibida y cerrada',
      variant: 'success',
    });
  });

  it('con otra orden todavía por recibir no la da por cerrada', () => {
    expect(
      getPurchaseRequestDisplayStatus({
        ...received,
        fulfillmentStatus: PurchaseRequestFulfillmentStatus.PENDING_RECEIPT,
        closedWithShortage: true,
      }).label,
    ).not.toBe('Cerrada con faltantes');
  });
});
