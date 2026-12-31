import { MigrationPromotionService } from './migration-promotion.service';
import {
  expectNoWorkOrderPortCalls,
  workOrderImportPortDouble,
} from './test/work-order-import-port.double';

/**
 * Nota importada y avisos de facturación en la promoción del titular (spec ola C §13.4, §13.5):
 * el módulo de migración arma la nota y las banderas, y las entrega por el puerto de CRM. El
 * camino con Postgres real lo cubre migration-promotion.postgres.integration.
 */
const subscriberId = '11111111-1111-4111-8111-111111111111';
const hmac = 'hmac-documento';

const rawClient = {
  id: 9001,
  firstName: 'Ana',
  lastName: 'Prueba',
  note: '  Cliente con portón azul  ',
  attributes: [
    { key: 'referencia', name: 'Referencia', value: 'Torre 2' },
    { key: 'cedula', name: 'Cédula', value: '1000000001' },
  ],
  contacts: [
    { isContact: true, isBilling: true, email: 'a@example.invalid', phone: '3000000000' },
    { email: 'fact@example.invalid', isBilling: true },
    { phone: '3000000009' },
  ],
};
const expectedNote = {
  externalId: 'uisp:client_note:9001',
  body: 'Importada de UISP\nCliente con portón azul\n\nReferencia: Torre 2',
};

function build(raw: Record<string, unknown>, complement: boolean) {
  const crm = {
    findSubscribers: jest.fn().mockResolvedValue(new Map()),
    linkComplement: jest.fn().mockResolvedValue(true),
    fillEmptyFields: jest.fn().mockResolvedValue({ filled: [], differing: [], contactIds: [] }),
    createSubscriber: jest
      .fn()
      .mockResolvedValue({ subscriberId, partyId: 'party-1', partyCreated: true }),
  };
  const titularLookup = {
    titularTarget: jest
      .fn()
      .mockResolvedValue({ subscriberId, externalId: null, restricted: false }),
    lookup: jest.fn().mockResolvedValue({
      subscriberIdByHmac: new Map([[hmac, subscriberId]]),
      existingHmacs: new Set<string>(),
      suppressedHmacs: new Set<string>(),
    }),
  };
  const workOrders = workOrderImportPortDouble();
  const service = new MigrationPromotionService(
    {} as never,
    {} as never,
    {} as never,
    { documentHmac: jest.fn().mockReturnValue(hmac) } as never,
    {} as never,
    titularLookup as never,
    crm as never,
    {} as never,
    {} as never,
    { assignForImport: jest.fn().mockResolvedValue({ assigned: true }) } as never,
    {} as never,
    {} as never,
    workOrders as never,
  );
  const qr = { query: jest.fn().mockResolvedValue([]), manager: {} };
  const row = {
    id: 'staging-1',
    entity: 'SUSCRIPTOR',
    external_id: 'uisp:client:9001',
    status: 'VALIDO',
    rejection_reason: null,
    payload: {
      source: { fileIndex: 0 },
      raw,
      derived: {
        documentNumber: '1000000001',
        documentType: 'CC',
        stratum: { value: 3 },
        tagRefs: [],
        ...(complement ? { complementSubscriberId: subscriberId } : {}),
      },
    },
  };
  const mappings = new Map([
    ['TITULAR', new Map([['9001', { action: 'EQUIVALE', target: subscriberId }]])],
  ]);
  const ctx = { manager: {}, tenantId: 't', schemaName: 's', batchId: 'b', actorId: 'a' };
  const promote = () =>
    (
      service as unknown as { promoteSubscriber: (...args: unknown[]) => Promise<string> }
    ).promoteSubscriber(qr, ctx, row, mappings);
  return { promote, crm, workOrders };
}

describe('MigrationPromotionService — nota importada del titular', () => {
  it('createSubscriber recibe la nota sin truncated y las banderas de facturación', async () => {
    const { promote, crm, workOrders } = build(rawClient, false);
    await promote();
    // Sin tareas en el lote, la promoción no toca el puerto de órdenes de trabajo.
    expectNoWorkOrderPortCalls(workOrders);
    const input = crm.createSubscriber.mock.calls[0]![1];
    expect(input.importedNote).toEqual(expectedNote);
    expect(Object.keys(input.importedNote).sort()).toEqual(['body', 'externalId']);
    expect(input.primaryReceivesBillingNotices).toBe(true);
    expect(input.additionalContacts).toEqual([
      { type: 'EMAIL', value: 'fact@example.invalid', receivesBillingNotices: true },
      { type: 'PHONE', value: '3000000009' },
    ]);
    expect(input.body).toBeUndefined();
    expect(input.importedNote.body).not.toContain('1000000001');
  });

  it('cliente sin nota ni atributos → importedNote null y sin avisos', async () => {
    const { promote, crm } = build(
      { id: 9001, firstName: 'Ana', lastName: 'Prueba', contacts: [] },
      false,
    );
    await promote();
    const input = crm.createSubscriber.mock.calls[0]![1];
    expect(input.importedNote).toBeNull();
    expect(input.primaryReceivesBillingNotices).toBe(false);
  });

  it('el complemento pasa la nota y los contactos con bandera a fillEmptyFields', async () => {
    const { promote, crm } = build(rawClient, true);
    await promote();
    expect(crm.createSubscriber).not.toHaveBeenCalled();
    const input = crm.fillEmptyFields.mock.calls[0]![1];
    expect(input.importedNote).toEqual(expectedNote);
    expect(input.additionalContacts).toEqual([
      { type: 'EMAIL', value: 'fact@example.invalid', receivesBillingNotices: true },
      { type: 'PHONE', value: '3000000009' },
    ]);
  });

  it('el complemento de un cliente sin nota envía importedNote null', async () => {
    const { promote, crm } = build({ id: 9001, contacts: [] }, true);
    await promote();
    expect(crm.fillEmptyFields.mock.calls[0]![1].importedNote).toBeNull();
  });
});
