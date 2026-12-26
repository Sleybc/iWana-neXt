import {
  InventoryItem,
  PurchaseOrderLine,
  PurchaseRequestLineAward,
  StockMovementLine,
  StockMovementTax,
  SupplierQuote,
  SupplierQuoteLine,
  SupplierQuoteTax,
} from '@iwana/db';
import { AccessPermissionKey } from '@iwana/shared';
import { getMetadataArgsStorage } from 'typeorm';
import { hideInventoryCosts } from './audit-inventory-costs.policy';

const COSTS = [AccessPermissionKey.INVENTORY_COSTS_READ];
const PURCHASING = [AccessPermissionKey.INVENTORY_PURCHASING_READ];
const OTHERS = [AccessPermissionKey.AUDIT_LOGS_READ, AccessPermissionKey.INVENTORY_STOCK_READ];

type Values = Parameters<typeof hideInventoryCosts>[1];
const created = (newValue: Record<string, unknown>): Values => ({
  oldValue: null,
  newValue,
  changedFields: null,
});

const movementLine = { id: 'l-1', movementId: 'm-1', quantity: '2.00', unitCost: '73.19' };
const visibleLine = { id: 'l-1', movementId: 'm-1', quantity: '2.00' };

/** Columnas de dinero de una entidad, por el nombre con que viajan en el registro. */
const moneyColumns = (...entities: unknown[]) =>
  getMetadataArgsStorage()
    .columns.filter(({ target }) => entities.includes(target))
    .map(({ propertyName }) => propertyName)
    .filter((name) => /cost|amount|price|value/i.test(name));

describe('Costos de inventario en la lectura del historial (PRD MOD12, adenda 2026-12-25)', () => {
  it('producto: quita los costos de los valores y de la lista de cambios', () => {
    const item = {
      name: 'Conector',
      baseCost: '1.00',
      standardCost: '2.00',
      lastPurchaseCost: '3.00',
      averageCost: '4.00',
    };
    expect(
      hideInventoryCosts(
        'Inventory',
        {
          oldValue: { ...item, name: 'Viejo' },
          newValue: item,
          changedFields: ['name', 'averageCost', 'standardCost'],
        },
        OTHERS,
      ),
    ).toEqual({
      oldValue: { name: 'Viejo' },
      newValue: { name: 'Conector' },
      changedFields: ['name'],
    });
  });

  it.each([
    [
      'ajuste, traslado, venta, consumo, devolución o reacondicionado',
      (lines: unknown) => ({ lines }),
    ],
    ['aprobación de una baja', (lines: unknown) => ({ movementResult: { lines } })],
  ])('%s: quita el costo de cada línea', (_name, build) => {
    expect(
      hideInventoryCosts('Inventory', created(build([movementLine, movementLine])), OTHERS)
        .newValue,
    ).toEqual(build([visibleLine, visibleLine]));
  });

  it('compra de mostrador: quita también los totales que revelan el costo', () => {
    const { newValue } = hideInventoryCosts(
      'Inventory',
      created({
        lines: [movementLine],
        taxes: [{ code: 'IVA', rate: '19.00', baseAmount: '146.38', taxAmount: '27.81' }],
        payableAmount: '174.19',
      }),
      PURCHASING,
    );
    expect(newValue).toEqual({ lines: [visibleLine], taxes: [{ code: 'IVA', rate: '19.00' }] });
  });

  const quote = {
    id: 'q-1',
    currency: 'COP',
    amount: '100.00',
    shippingCost: '5.00',
    payableAmount: '124.00',
    lines: [{ quantity: '1.00', unitCost: '100.00', lineAmount: '100.00' }],
    taxes: [{ code: 'IVA', baseAmount: '100.00', taxAmount: '19.00' }],
  };

  it.each([
    ['compras', PURCHASING],
    ['costos', COSTS],
  ])('cotización: con el permiso de %s se ven los precios', (_name, permissions) => {
    const values = { ...created(quote), changedFields: ['amount', 'lines'] };
    expect(hideInventoryCosts('Purchasing', values, permissions)).toEqual(values);
  });

  it('cotización y adjudicación: sin ninguno de los dos permisos no salen precios', () => {
    expect(
      hideInventoryCosts(
        'Purchasing',
        { ...created(quote), changedFields: ['amount', 'shippingCost', 'lines'] },
        OTHERS,
      ),
    ).toEqual({
      oldValue: null,
      newValue: {
        id: 'q-1',
        currency: 'COP',
        lines: [{ quantity: '1.00' }],
        taxes: [{ code: 'IVA' }],
      },
      changedFields: ['lines'],
    });
    expect(
      hideInventoryCosts(
        'Purchasing',
        created({ awards: [{ awardedQuantity: '1.00', unitCost: '100.00' }] }),
        OTHERS,
      ).newValue,
    ).toEqual({ awards: [{ awardedQuantity: '1.00' }] });
  });

  it('recepción: el costo de su movimiento es de inventario, no lo abre el permiso de compras', () => {
    const receipt = created({ receipt: { receiptNumber: 'REC-1' }, lines: [movementLine] });
    expect(hideInventoryCosts('Purchasing', receipt, PURCHASING).newValue).toEqual({
      receipt: { receiptNumber: 'REC-1' },
      lines: [visibleLine],
    });
    expect(hideInventoryCosts('Purchasing', receipt, COSTS)).toEqual(receipt);
  });

  it('factura anulada: quita lo valorado con costo promedio y el valor real que lo suma', () => {
    const priced = {
      valueSource: 'PRECIO_COMERCIAL',
      unitReferenceValue: '10.00',
      referenceValue: '10.00',
    };
    const costed = {
      valueSource: 'COSTO_PROMEDIO',
      unitReferenceValue: '73.19',
      referenceValue: '146.38',
    };
    const document = (items: unknown[]) =>
      created({
        total: '119.00',
        lines: [{ unitPrice: '100.00', taxAmount: '19.00' }],
        installationBreakdown: { items, realValue: '156.38', chargedValue: '119.00' },
      });

    expect(
      hideInventoryCosts('BillingDocuments', document([priced, costed]), OTHERS).newValue,
    ).toEqual({
      total: '119.00',
      lines: [{ unitPrice: '100.00', taxAmount: '19.00' }],
      installationBreakdown: {
        items: [priced, { valueSource: 'COSTO_PROMEDIO' }],
        chargedValue: '119.00',
      },
    });
    const onlyPriced = document([priced]);
    expect(hideInventoryCosts('BillingDocuments', onlyPriced, OTHERS)).toEqual(onlyPriced);
    const withCost = document([priced, costed]);
    expect(hideInventoryCosts('BillingDocuments', withCost, COSTS)).toEqual(withCost);
  });

  it('sin permisos resueltos se ocultan', () => {
    expect(
      hideInventoryCosts('Inventory', created({ averageCost: '4.00' }), undefined).newValue,
    ).toEqual({});
    expect(
      hideInventoryCosts('Purchasing', created({ amount: '4.00' }), undefined).newValue,
    ).toEqual({});
  });

  it.each(['Plans', 'BillingPayments', 'Contracts', 'BillingInstallationBreakdown'])(
    'no toca campos de nombre parecido de %s',
    (entityType) => {
      const values = {
        oldValue: { amount: '1.00', unitCost: '2.00' },
        newValue: { amount: '3.00', payableAmount: '4.00', lines: [{ unitCost: '5.00' }] },
        changedFields: ['amount', 'averageCost'],
      };
      expect(hideInventoryCosts(entityType, values, undefined)).toEqual(values);
    },
  );

  it('cubre todas las columnas de dinero de lo que se registra', () => {
    const covered = (entityType: string, names: string[]) =>
      hideInventoryCosts(
        entityType,
        created(Object.fromEntries(names.map((name) => [name, '1.00']))),
        undefined,
      ).newValue;

    const inventory = moneyColumns(InventoryItem, StockMovementLine, StockMovementTax);
    const purchasing = moneyColumns(
      SupplierQuote,
      SupplierQuoteLine,
      SupplierQuoteTax,
      PurchaseOrderLine,
      PurchaseRequestLineAward,
    );
    expect(inventory).toEqual(expect.arrayContaining(['averageCost', 'unitCost', 'taxAmount']));
    expect(purchasing).toEqual(expect.arrayContaining(['amount', 'shippingCost', 'lineAmount']));
    expect(covered('Inventory', inventory)).toEqual({});
    expect(covered('Purchasing', purchasing)).toEqual({});
  });
});
