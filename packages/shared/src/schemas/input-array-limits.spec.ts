import { z } from 'zod';
import { AllocateCreditCommandSchema, RegisterPaymentCommandSchema } from '../contracts/billing';
import { CreateRouterBodySchema } from '../contracts/network/network.bodies';
import { RUT_RESPONSIBILITIES } from '../enums/vat-responsibility.enum';
import { LifecycleSuspendCommandSchema } from './lifecycle.schema';
import { updatePurposeSettingsSchema } from './privacy/purposes';
import { rutResponsibilitiesSchema } from './subscriber.schema';

/**
 * GHSA-mrhx-c7xc-m3w5 (zod 3): todo arreglo de entrada externa lleva `.max()`.
 * Cada caso confirma que el tope exacto pasa y que `tope + 1` falla por `too_big`.
 */
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ids = (count: number) => Array.from({ length: count }, (_, i) => uuid(i + 1));

function expectTooBig(result: z.SafeParseReturnType<unknown, unknown>) {
  expect(result.success).toBe(false);
  if (!result.success) expect(result.error.issues.some((i) => i.code === 'too_big')).toBe(true);
}

describe('topes de arreglos en contratos de entrada', () => {
  it('lifecycle: contractIds admite 100 y rechaza 101', () => {
    const base = { reasonCode: 'MORA' };
    expect(
      LifecycleSuspendCommandSchema.safeParse({ ...base, contractIds: ids(100) }).success,
    ).toBe(true);
    expectTooBig(LifecycleSuspendCommandSchema.safeParse({ ...base, contractIds: ids(101) }));
  });

  it('billing: allocations de pago y de saldo a favor admiten 1000 y rechazan 1001', () => {
    const allocations = (count: number) =>
      ids(count).map((documentId) => ({ documentId, amount: 1 }));
    const payment = {
      subscriberId: uuid(900),
      method: 'TRANSFERENCIA',
      amount: 1,
      paidAt: '2026-11-03',
    };
    expect(
      RegisterPaymentCommandSchema.safeParse({ ...payment, allocations: allocations(1000) })
        .success,
    ).toBe(true);
    expectTooBig(
      RegisterPaymentCommandSchema.safeParse({ ...payment, allocations: allocations(1001) }),
    );

    const credit = (count: number) => ({
      subscriberId: uuid(900),
      allocations: ids(count).map((documentId) => ({
        paymentId: uuid(901),
        documentId,
        amount: 1,
      })),
    });
    expect(AllocateCreditCommandSchema.safeParse(credit(1000)).success).toBe(true);
    expectTooBig(AllocateCreditCommandSchema.safeParse(credit(1001)));
  });

  it('privacidad: items de finalidades no superan las finalidades existentes', () => {
    const item = { purpose: 'TRATAMIENTO_CONTRACTUAL', enabled: true };
    expectTooBig(updatePurposeSettingsSchema.safeParse({ items: Array(5).fill(item) }));
  });

  it('crm: responsabilidades RUT no superan las del catálogo', () => {
    expect(rutResponsibilitiesSchema.safeParse([...RUT_RESPONSIBILITIES]).success).toBe(true);
    expectTooBig(
      rutResponsibilitiesSchema.safeParse([...RUT_RESPONSIBILITIES, RUT_RESPONSIBILITIES[0]]),
    );
  });

  it('red: supportedControlMethods no supera los métodos de control', () => {
    const router = {
      name: 'router-1',
      managementHost: '10.0.0.1',
      supportedControlMethods: ['SIMPLE_QUEUE_STATIC_IP', 'PCQ_ADDRESS_LIST', 'PCQ_ADDRESS_LIST'],
    };
    expectTooBig(CreateRouterBodySchema.safeParse(router));
  });
});
