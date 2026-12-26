import {
  InventoryItemKind,
  InventoryTrackingMode,
  StockBalanceCondition,
  StockIssueType,
} from '@iwana/shared';
import type { InventoryItemRecord } from '@/lib/api-client';
import {
  buildCreateStockIssuePayload,
  buildUpdateStockIssuePayload,
  validateStockIssueDraftLines,
} from './stock-issue-submit';
import { UNREADABLE_NUMBER_MESSAGE } from './decimal-cents';

const itemsById = new Map<string, InventoryItemRecord>([
  [
    'item-1',
    {
      id: 'item-1',
      trackingMode: InventoryTrackingMode.CONSUMABLE,
      itemKind: InventoryItemKind.CONSUMABLE,
    } as InventoryItemRecord,
  ],
  [
    'item-2',
    {
      id: 'item-2',
      trackingMode: InventoryTrackingMode.CONSUMABLE,
      itemKind: InventoryItemKind.CONSUMABLE,
    } as InventoryItemRecord,
  ],
  [
    'item-serial',
    {
      id: 'item-serial',
      trackingMode: InventoryTrackingMode.SERIALIZED,
      itemKind: InventoryItemKind.SERIALIZED,
    } as InventoryItemRecord,
  ],
]);

const baseLine = {
  productLabel: 'Ítem',
  isManual: false,
  condition: StockBalanceCondition.NEW,
  lotId: '',
  serializedAssetId: '',
};

describe('stock-issue-submit', () => {
  it('maps multiple lines into the create payload', () => {
    const result = buildCreateStockIssuePayload({
      type: StockIssueType.TECHNICIAN_CUSTODY,
      sourceLocationId: 'loc-1',
      destinationLocationId: 'loc-2',
      commercialRefId: '',
      originRefId: '',
      costCenter: '',
      reason: '',
      itemsById,
      lines: [
        {
          ...baseLine,
          itemId: 'item-1',
          productLabel: 'ONT-001 · ONT WiFi 6',
          requestedQty: '2',
        },
        {
          ...baseLine,
          itemId: 'item-2',
          productLabel: 'CAB-010 · Cable drop',
          requestedQty: '3',
        },
      ],
    });

    expect(result.error).toBeNull();
    expect(result.payload?.lines).toEqual([
      { itemId: 'item-1', requestedQty: 2, condition: StockBalanceCondition.NEW },
      { itemId: 'item-2', requestedQty: 3, condition: StockBalanceCondition.NEW },
    ]);
  });

  it('rejects duplicate items in the draft', () => {
    const result = buildCreateStockIssuePayload({
      type: StockIssueType.TECHNICIAN_CUSTODY,
      sourceLocationId: 'loc-1',
      destinationLocationId: 'loc-2',
      commercialRefId: '',
      originRefId: '',
      costCenter: '',
      reason: '',
      itemsById,
      lines: [
        {
          ...baseLine,
          itemId: 'item-1',
          requestedQty: '1',
        },
        {
          ...baseLine,
          itemId: 'item-1',
          requestedQty: '2',
        },
      ],
    });

    expect(result.payload).toBeNull();
    expect(result.error).toMatch(/duplicadas/i);
  });

  it('requires serialized asset for serialized items', () => {
    const result = buildCreateStockIssuePayload({
      type: StockIssueType.TECHNICIAN_CUSTODY,
      sourceLocationId: 'loc-1',
      destinationLocationId: 'loc-2',
      commercialRefId: '',
      originRefId: '',
      costCenter: '',
      reason: '',
      itemsById,
      lines: [
        {
          ...baseLine,
          itemId: 'item-serial',
          requestedQty: '1',
        },
      ],
    });

    expect(result.payload).toBeNull();
    expect(result.error).toMatch(/serial/i);
  });

  it('builds update payload with lot and condition', () => {
    const result = buildUpdateStockIssuePayload({
      type: StockIssueType.TECHNICIAN_CUSTODY,
      sourceLocationId: 'loc-1',
      destinationLocationId: 'loc-2',
      commercialRefId: '',
      originRefId: '',
      costCenter: '',
      reason: '',
      itemsById,
      lines: [
        {
          ...baseLine,
          itemId: 'item-1',
          requestedQty: '1',
          condition: StockBalanceCondition.REFURBISHED,
          lotId: 'lot-abc',
        },
      ],
    });

    expect(result.error).toBeNull();
    expect(result.payload?.lines).toEqual([
      {
        itemId: 'item-1',
        requestedQty: 1,
        condition: StockBalanceCondition.REFURBISHED,
        lotId: 'lot-abc',
      },
    ]);
  });

  it('bloquea la línea serializada desde el trackingMode de la línea (S1/C3)', () => {
    // Sin itemsById: el flag sale de la línea, como ocurre con ítems agregados
    // desde Catálogo tras eliminar knownItems.
    const result = buildCreateStockIssuePayload({
      type: StockIssueType.TECHNICIAN_CUSTODY,
      sourceLocationId: 'loc-1',
      destinationLocationId: 'loc-2',
      commercialRefId: '',
      originRefId: '',
      costCenter: '',
      reason: '',
      itemsById: new Map(),
      lines: [
        {
          ...baseLine,
          itemId: 'item-serial',
          productLabel: 'SER-9 · Router',
          requestedQty: '1',
          trackingMode: InventoryTrackingMode.SERIALIZED,
        },
      ],
    });

    expect(result.payload).toBeNull();
    expect(result.error).toMatch(/serial/i);
  });

  it('exige serial también para FIXED_ASSET (D2/B3)', () => {
    const result = buildCreateStockIssuePayload({
      type: StockIssueType.TECHNICIAN_CUSTODY,
      sourceLocationId: 'loc-1',
      destinationLocationId: 'loc-2',
      commercialRefId: '',
      originRefId: '',
      costCenter: '',
      reason: '',
      itemsById: new Map(),
      lines: [
        {
          ...baseLine,
          itemId: 'item-fixed',
          requestedQty: '1',
          trackingMode: InventoryTrackingMode.FIXED_ASSET,
        },
      ],
    });

    expect(result.payload).toBeNull();
    expect(result.error).toMatch(/serial/i);
  });

  it('validateStockIssueDraftLines devuelve un error por línea con control a enfocar', () => {
    const errors = validateStockIssueDraftLines(
      [
        {
          lineId: 'line-ok',
          itemId: 'item-1',
          productLabel: 'CAB-010 · Cable',
          requestedQty: '2',
          isManual: false,
          condition: StockBalanceCondition.NEW,
          lotId: '',
          serializedAssetId: '',
          trackingMode: InventoryTrackingMode.CONSUMABLE,
        },
        {
          lineId: 'line-serial',
          itemId: 'item-serial',
          productLabel: 'SER-9 · Router',
          requestedQty: '1',
          isManual: false,
          condition: StockBalanceCondition.NEW,
          lotId: '',
          serializedAssetId: '',
          trackingMode: InventoryTrackingMode.SERIALIZED,
        },
        {
          lineId: 'line-qty',
          itemId: 'item-serial',
          productLabel: 'SER-9 · Router',
          requestedQty: '3',
          isManual: false,
          condition: StockBalanceCondition.NEW,
          lotId: '',
          serializedAssetId: 'asset-1',
          serializedAssetIds: ['asset-1'],
          trackingMode: InventoryTrackingMode.SERIALIZED,
        },
      ],
      new Map(),
    );

    expect(errors).toHaveLength(2);
    expect(errors[0]).toMatchObject({
      lineIndex: 1,
      controlId: 'issue-draft-modify-line-serial',
    });
    expect(errors[0]?.message).toMatch(/seriales/i);
    expect(errors[1]).toMatchObject({
      lineIndex: 2,
      controlId: 'issue-draft-modify-line-qty',
    });
    expect(errors[1]?.message).toMatch(/coincidir con el número de seriales/);
  });

  it('una línea con N seriales se envía como una línea de cantidad N (D2/S2)', () => {
    const result = buildCreateStockIssuePayload({
      type: StockIssueType.TECHNICIAN_CUSTODY,
      sourceLocationId: 'loc-1',
      destinationLocationId: 'loc-2',
      commercialRefId: '',
      originRefId: '',
      costCenter: '',
      reason: '',
      itemsById: new Map(),
      lines: [
        {
          ...baseLine,
          itemId: 'item-serial',
          productLabel: 'SER-9 · Router',
          requestedQty: '3',
          trackingMode: InventoryTrackingMode.SERIALIZED,
          serializedAssetIds: ['asset-3', 'asset-1', 'asset-2'],
        },
      ],
    });

    expect(result.error).toBeNull();
    expect(result.payload?.lines).toEqual([
      {
        itemId: 'item-serial',
        requestedQty: 3,
        condition: StockBalanceCondition.NEW,
        serializedAssetIds: ['asset-3', 'asset-1', 'asset-2'],
      },
    ]);
  });

  it('un serial repetido entre líneas bloquea el envío con mensaje en español', () => {
    const result = buildCreateStockIssuePayload({
      type: StockIssueType.TECHNICIAN_CUSTODY,
      sourceLocationId: 'loc-1',
      destinationLocationId: 'loc-2',
      commercialRefId: '',
      originRefId: '',
      costCenter: '',
      reason: '',
      itemsById: new Map(),
      lines: [
        {
          ...baseLine,
          itemId: 'item-serial',
          productLabel: 'SER-9 · Router',
          requestedQty: '1',
          trackingMode: InventoryTrackingMode.SERIALIZED,
          serializedAssetIds: ['asset-1'],
        },
        {
          ...baseLine,
          itemId: 'item-serial',
          productLabel: 'SER-9 · Router',
          requestedQty: '1',
          trackingMode: InventoryTrackingMode.SERIALIZED,
          serializedAssetIds: ['asset-1'],
        },
      ],
    });

    expect(result.payload).toBeNull();
    expect(result.error).toMatch(/seriales repetidos entre líneas/i);
  });

  it('requires commercial or origin reference for sale dispatch', () => {
    const result = buildCreateStockIssuePayload({
      type: StockIssueType.SALE_DISPATCH,
      sourceLocationId: 'loc-1',
      destinationLocationId: '',
      commercialRefId: '',
      originRefId: '',
      costCenter: '',
      reason: '',
      itemsById,
      lines: [
        {
          ...baseLine,
          itemId: 'item-1',
          requestedQty: '1',
        },
      ],
    });

    expect(result.payload).toBeNull();
    expect(result.error).toMatch(/referencia comercial/i);
  });

  // Paridad con optionalTrimmedString del API (incidente 2026-09-12): los
  // inputs de cabecera no tienen maxLength y un texto largo llegaba al 400 con
  // mensaje en inglés del schema, sin valla previa en el builder.
  it('bloquea una referencia comercial que supera 160 caracteres con mensaje en español', () => {
    const result = buildCreateStockIssuePayload({
      type: StockIssueType.SALE_DISPATCH,
      sourceLocationId: 'loc-1',
      destinationLocationId: '',
      commercialRefId: 'R'.repeat(161),
      originRefId: '',
      costCenter: '',
      reason: '',
      itemsById,
      lines: [
        {
          ...baseLine,
          itemId: 'item-1',
          requestedQty: '1',
        },
      ],
    });

    expect(result.payload).toBeNull();
    expect(result.error).toBe('La referencia comercial no puede superar 160 caracteres.');
  });

  it('bloquea un origen de venta que supera 160 caracteres con mensaje en español', () => {
    const result = buildCreateStockIssuePayload({
      type: StockIssueType.SALE_DISPATCH,
      sourceLocationId: 'loc-1',
      destinationLocationId: '',
      commercialRefId: '',
      originRefId: 'O'.repeat(161),
      costCenter: '',
      reason: '',
      itemsById,
      lines: [
        {
          ...baseLine,
          itemId: 'item-1',
          requestedQty: '1',
        },
      ],
    });

    expect(result.payload).toBeNull();
    expect(result.error).toBe('El origen de la venta no puede superar 160 caracteres.');
  });

  it('bloquea un centro de costo que supera 80 caracteres con mensaje en español', () => {
    const result = buildCreateStockIssuePayload({
      type: StockIssueType.INTERNAL_CONSUMPTION,
      sourceLocationId: 'loc-1',
      destinationLocationId: '',
      commercialRefId: '',
      originRefId: '',
      costCenter: 'C'.repeat(81),
      reason: 'Consumo de obra',
      itemsById,
      lines: [
        {
          ...baseLine,
          itemId: 'item-1',
          requestedQty: '1',
        },
      ],
    });

    expect(result.payload).toBeNull();
    expect(result.error).toBe('El centro de costo no puede superar 80 caracteres.');
  });

  it('bloquea un motivo que supera 2000 caracteres con mensaje en español', () => {
    const result = buildCreateStockIssuePayload({
      type: StockIssueType.INTERNAL_CONSUMPTION,
      sourceLocationId: 'loc-1',
      destinationLocationId: '',
      commercialRefId: '',
      originRefId: '',
      costCenter: 'CC-01',
      reason: 'M'.repeat(2001),
      itemsById,
      lines: [
        {
          ...baseLine,
          itemId: 'item-1',
          requestedQty: '1',
        },
      ],
    });

    expect(result.payload).toBeNull();
    expect(result.error).toBe('El motivo de la salida no puede superar 2000 caracteres.');
  });

  it('acepta textos de cabecera exactamente en el límite del API', () => {
    const result = buildCreateStockIssuePayload({
      type: StockIssueType.INTERNAL_CONSUMPTION,
      sourceLocationId: 'loc-1',
      destinationLocationId: '',
      commercialRefId: 'R'.repeat(160),
      originRefId: 'O'.repeat(160),
      costCenter: 'C'.repeat(80),
      reason: 'M'.repeat(2000),
      itemsById,
      lines: [
        {
          ...baseLine,
          itemId: 'item-1',
          requestedQty: '1',
        },
      ],
    });

    expect(result.error).toBeNull();
    expect(result.payload?.commercialRefId).toHaveLength(160);
    expect(result.payload?.costCenter).toHaveLength(80);
    expect(result.payload?.reason).toHaveLength(2000);
  });

  it('el payload de edición aplica las mismas longitudes de cabecera', () => {
    const result = buildUpdateStockIssuePayload({
      type: StockIssueType.SALE_DISPATCH,
      sourceLocationId: 'loc-1',
      destinationLocationId: '',
      commercialRefId: '',
      originRefId: 'O'.repeat(161),
      costCenter: '',
      reason: '',
      itemsById,
      lines: [
        {
          ...baseLine,
          itemId: 'item-1',
          requestedQty: '1',
        },
      ],
    });

    expect(result.payload).toBeNull();
    expect(result.error).toBe('El origen de la venta no puede superar 160 caracteres.');
  });
});

describe('stock-issue-submit · números escritos', () => {
  it.each([
    ['1,5', 1.5],
    ['1.000', null],
  ])('lee «%s» como %s', (typed, expected) => {
    const result = buildCreateStockIssuePayload({
      type: StockIssueType.TECHNICIAN_CUSTODY,
      sourceLocationId: 'loc-1',
      destinationLocationId: 'loc-2',
      commercialRefId: '',
      originRefId: '',
      costCenter: '',
      reason: '',
      itemsById,
      lines: [{ ...baseLine, itemId: 'item-1', requestedQty: typed }],
    });

    expect(result.payload?.lines[0]?.requestedQty ?? null).toBe(expected);
    if (expected === null) expect(result.error).toBe(UNREADABLE_NUMBER_MESSAGE);
  });
});
