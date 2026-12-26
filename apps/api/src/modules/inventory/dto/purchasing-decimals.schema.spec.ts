import type { ZodType } from 'zod';
import {
  AddSupplierQuoteSchema,
  ClosePurchaseOrderSchema,
  CreateCounterPurchaseSchema,
  CreatePurchaseOrderSchema,
  CreatePurchaseRequestAwardsSchema,
  CreatePurchaseRequestSchema,
  CreateStockAdjustmentSchema,
  ExecutionOrderMovementSchema,
  ListPurchaseOrdersQuerySchema,
  ReceivePurchaseOrderSchema,
  UpdateSupplierQuoteSchema,
} from './index';

const id = '11111111-1111-4111-8111-111111111111';
const QUANTITY = 'La cantidad admite hasta dos decimales.';
const COST = 'El valor admite hasta dos decimales.';

const quote = (fields: object) => ({
  partyRefId: id,
  quoteNumber: 'COT-1',
  currency: 'COP',
  amount: 10,
  ...fields,
});
const award = (fields: object) => ({
  awards: [{ purchaseRequestLineId: id, awardedPartyRefId: id, awardedQuantity: 1, ...fields }],
});
const order = (fields: object) => ({
  purchaseRequestId: id,
  partyRefId: id,
  lines: [{ itemId: id, quantity: 1, ...fields }],
});
const requestLine = (fields: object) => ({
  title: 'Solicitud',
  requestType: 'PROJECT',
  requestingArea: 'Bodega',
  lines: [
    {
      sourceKind: 'INVENTORY_ITEM',
      inventoryItemId: id,
      quantityRequested: 1,
      unitOfMeasure: 'UNIT',
      ...fields,
    },
  ],
});
const receipt = (fields: object) => ({
  destinationLocationId: id,
  lines: [{ purchaseOrderLineId: id, itemId: id, quantityReceived: 1, ...fields }],
});
const counterPurchase = (fields: object) => ({
  partyRefId: id,
  invoiceNumber: 'FV-1',
  destinationLocationId: id,
  lines: [{ itemId: id, quantityReceived: 1, unitCost: 1, ...fields }],
});
const adjustment = (quantityDelta: number | string) => ({
  itemId: id,
  locationId: id,
  quantityDelta,
  reason: 'OTHER',
  idempotencyKey: 'ajuste-sintetico',
});
const consumption = (quantity?: number | string) => ({
  executionOrderId: id,
  itemId: id,
  technicianCustodyId: id,
  quantity,
  action: 'CONSUME',
  finalDisposition: 'INTERNAL_CONSUMPTION',
});

describe('decimales en compras', () => {
  it.each<[string, ZodType, (value: number | string) => unknown, string]>([
    [
      'cantidad solicitada',
      CreatePurchaseRequestSchema,
      (quantityRequested) => requestLine({ quantityRequested }),
      QUANTITY,
    ],
    ['monto cotizado', AddSupplierQuoteSchema, (amount) => quote({ amount }), COST],
    ['envío cotizado', AddSupplierQuoteSchema, (shippingCost) => quote({ shippingCost }), COST],
    [
      'costo cotizado',
      AddSupplierQuoteSchema,
      (unitCost) => quote({ lines: [{ purchaseRequestLineId: id, unitCost }] }),
      COST,
    ],
    ['monto corregido', UpdateSupplierQuoteSchema, (amount) => quote({ amount }), COST],
    ['envío corregido', UpdateSupplierQuoteSchema, (shippingCost) => quote({ shippingCost }), COST],
    [
      'cantidad adjudicada',
      CreatePurchaseRequestAwardsSchema,
      (awardedQuantity) => award({ awardedQuantity }),
      QUANTITY,
    ],
    [
      'costo adjudicado',
      CreatePurchaseRequestAwardsSchema,
      (unitCost) => award({ unitCost }),
      COST,
    ],
    ['cantidad ordenada', CreatePurchaseOrderSchema, (quantity) => order({ quantity }), QUANTITY],
    ['costo ordenado', CreatePurchaseOrderSchema, (unitCost) => order({ unitCost }), COST],
    ['costo recibido', ReceivePurchaseOrderSchema, (unitCost) => receipt({ unitCost }), COST],
    [
      'cantidad de mostrador',
      CreateCounterPurchaseSchema,
      (quantityReceived) => counterPurchase({ quantityReceived }),
      QUANTITY,
    ],
    [
      'costo de mostrador',
      CreateCounterPurchaseSchema,
      (unitCost) => counterPurchase({ unitCost }),
      COST,
    ],
    ['ajuste manual', CreateStockAdjustmentSchema, adjustment, QUANTITY],
    ['consumo de la orden de trabajo', ExecutionOrderMovementSchema, consumption, QUANTITY],
  ])('%s: hasta dos', (_name, schema, build, message) => {
    expect(schema.safeParse(build(0.29)).success).toBe(true);
    expect(schema.safeParse(build('120000.50')).success).toBe(true);
    expect(schema.safeParse(build(1.005)).error?.issues.map((issue) => issue.message)).toEqual([
      message,
    ]);
  });
});

describe('decimales en movimientos', () => {
  it('el ajuste sigue admitiendo negativos y rechaza cero', () => {
    expect(CreateStockAdjustmentSchema.safeParse(adjustment(-2.25)).success).toBe(true);
    expect(CreateStockAdjustmentSchema.safeParse(adjustment(-2.255)).success).toBe(false);
    expect(CreateStockAdjustmentSchema.safeParse(adjustment(0)).success).toBe(false);
  });

  it('el consumo sin cantidad sigue siendo de una unidad', () => {
    expect(ExecutionOrderMovementSchema.parse(consumption()).quantity).toBe(1);
  });
});

describe('ids en compras', () => {
  it.each<[string, ZodType, (value: string) => unknown]>([
    [
      'solicitud en el filtro de órdenes',
      ListPurchaseOrdersQuerySchema,
      (purchaseRequestId) => ({ purchaseRequestId }),
    ],
    [
      'producto solicitado',
      CreatePurchaseRequestSchema,
      (inventoryItemId) => requestLine({ inventoryItemId }),
    ],
    [
      'proveedor sugerido',
      CreatePurchaseRequestSchema,
      (suggestedPartyRefId) => requestLine({ suggestedPartyRefId }),
    ],
    ['proveedor cotizado', AddSupplierQuoteSchema, (partyRefId) => quote({ partyRefId })],
    [
      'línea adjudicada',
      CreatePurchaseRequestAwardsSchema,
      (purchaseRequestLineId) => award({ purchaseRequestLineId }),
    ],
    [
      'proveedor adjudicado',
      CreatePurchaseRequestAwardsSchema,
      (awardedPartyRefId) => award({ awardedPartyRefId }),
    ],
    [
      'cotización adjudicada',
      CreatePurchaseRequestAwardsSchema,
      (supplierQuoteId) => award({ supplierQuoteId }),
    ],
    [
      'solicitud de la orden',
      CreatePurchaseOrderSchema,
      (purchaseRequestId) => ({ ...order({}), purchaseRequestId }),
    ],
    [
      'proveedor de la orden',
      CreatePurchaseOrderSchema,
      (partyRefId) => ({ ...order({}), partyRefId }),
    ],
    [
      'proveedor de una de las órdenes',
      CreatePurchaseOrderSchema,
      (partyRefId) => ({
        purchaseRequestId: id,
        orders: [{ partyRefId, lines: [{ itemId: id, quantity: 1 }] }],
      }),
    ],
    ['producto ordenado', CreatePurchaseOrderSchema, (itemId) => order({ itemId })],
    [
      'línea de solicitud ordenada',
      CreatePurchaseOrderSchema,
      (purchaseRequestLineId) => order({ purchaseRequestLineId }),
    ],
    [
      'bodega que recibe',
      ReceivePurchaseOrderSchema,
      (destinationLocationId) => ({ ...receipt({}), destinationLocationId }),
    ],
    [
      'línea recibida',
      ReceivePurchaseOrderSchema,
      (purchaseOrderLineId) => receipt({ purchaseOrderLineId }),
    ],
    ['producto recibido', ReceivePurchaseOrderSchema, (itemId) => receipt({ itemId })],
  ])('%s: exige un UUID', (_name, schema, build) => {
    expect(schema.safeParse(build(id)).success).toBe(true);
    expect(schema.safeParse(build('no-es-un-id')).success).toBe(false);
  });

  it('los ids opcionales siguen admitiendo vacío como ausente', () => {
    const [line] = CreatePurchaseRequestSchema.parse(
      requestLine({ suggestedPartyRefId: '' }),
    ).lines;
    expect(line!.suggestedPartyRefId).toBeNull();
  });
});

describe('ClosePurchaseOrderSchema', () => {
  it('admite petición sin cuerpo, motivo vacío como ausente y motivo de 5 a 4000 caracteres', () => {
    expect(ClosePurchaseOrderSchema.parse(undefined).reason).toBeNull();
    expect(ClosePurchaseOrderSchema.parse({}).reason).toBeUndefined();
    expect(ClosePurchaseOrderSchema.parse({ reason: '' }).reason).toBeNull();
    expect(ClosePurchaseOrderSchema.parse({ reason: '  Incompleta ' }).reason).toBe('Incompleta');
    expect(ClosePurchaseOrderSchema.safeParse({ reason: 'no' }).success).toBe(false);
    expect(ClosePurchaseOrderSchema.safeParse({ reason: 'x'.repeat(4001) }).success).toBe(false);
  });
});
