import { ConfigService } from '@nestjs/config';
import { PartyContactType } from '@iwana/shared';
import { decryptAes256Gcm, loadPiiAesGcmKeyPair } from '../../../common/crypto/aes-gcm.util';
import type {
  ComplementSubscriberInput,
  ImportedSubscriberInput,
} from '../../migration/ports/migration-import.ports';
import { CrmMigrationImportAdapter } from './crm-migration-import.adapter';

/**
 * Nota importada, avisos de facturación y su reversión (spec ola C §13). El SQL real y la guarda
 * de la 181/221 los ejercita la integración contra Postgres; aquí se fija la forma de las
 * sentencias, su orden y que el cuerpo nunca viaja en claro.
 */
const config = new ConfigService({
  PII_ENCRYPTION_KEY: '9a'.repeat(32),
  MFA_ENCRYPTION_KEY: '8b'.repeat(32),
  PII_HASH_KEY: '7c'.repeat(32),
  NODE_ENV: 'test',
});
const keys = loadPiiAesGcmKeyPair(config);
const subscriberId = '11111111-1111-4111-8111-111111111111';
const partyId = '44444444-4444-4444-8444-444444444444';
const note = { externalId: 'uisp:client_note:9001', body: 'Importada de UISP\nCliente con portón' };

const base: ImportedSubscriberInput = {
  externalId: 'uisp:client:9001',
  personType: 'NATURAL',
  documentType: 'CC',
  documentNumber: '1000000001',
  stratum: 3,
  firstName: 'Ana',
  lastName: 'Prueba',
  businessName: null,
  email: 'titular@example.invalid',
  phone: '3000000000',
  address: 'Calle 1',
  city: 'Medellín',
  latitude: null,
  longitude: null,
  registeredOn: null,
};

function setup() {
  const party = {
    ensurePartyWithRole: jest.fn().mockResolvedValue({ partyId, partyCreated: true }),
    addContactsIfAbsent: jest.fn().mockResolvedValue([]),
    removeContacts: jest.fn().mockResolvedValue(0),
    lockParties: jest.fn().mockResolvedValue(undefined),
  };
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const fail = { on: '' };
  const query = jest.fn(async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    if (fail.on && sql.includes(fail.on)) throw new Error('falla simulada');
    if (sql.includes('INSERT INTO subscribers')) return [{ id: subscriberId }];
    if (sql.includes('FOR UPDATE')) {
      return [
        {
          email: null,
          phone: null,
          altContactName: null,
          altContactPhone: null,
          address: 'Sin dirección registrada',
          city: null,
          latitude: null,
          longitude: null,
          email_hmac: null,
          phone_hmac: null,
          party_id: partyId,
        },
      ];
    }
    return [[], 0];
  });
  const adapter = new CrmMigrationImportAdapter(
    config,
    party as never,
    {} as never,
    { activeMarks: async () => ({}) } as never,
    { partyIdsWithRequestNotIn: async () => [] } as never,
  );
  const ctx = {
    manager: { query },
    tenantId: 'tenant-1',
    schemaName: 'tenant_x',
    batchId: 'batch-1',
    actorId: 'actor-1',
  } as never;
  return { adapter, party, calls, ctx, fail };
}

const sqlOf = (calls: Array<{ sql: string }>) => calls.map((call) => call.sql.trim());

describe('CrmMigrationImportAdapter — nota importada (createSubscriber)', () => {
  it('inserta la nota cifrada tras el suscriptor, con actor, external_id y lote', async () => {
    const { adapter, calls, ctx } = setup();
    const result = await adapter.createSubscriber(ctx, { ...base, importedNote: note });
    expect(result).toMatchObject({ subscriberId });
    const sqls = sqlOf(calls);
    const subscriberIdx = sqls.findIndex((sql) => sql.startsWith('INSERT INTO subscribers'));
    const noteIdx = sqls.findIndex((sql) => sql.startsWith('INSERT INTO subscriber_note'));
    expect(noteIdx).toBeGreaterThan(subscriberIdx);
    const insert = calls[noteIdx]!;
    expect(insert.sql).toContain(
      '(subscriber_id, body_encrypted, created_by, external_id, import_batch_id)',
    );
    expect(insert.sql).not.toContain('ON CONFLICT');
    const [id, ciphertext, actor, externalId, batch] = insert.params as string[];
    expect([id, actor, externalId, batch]).toEqual([
      subscriberId,
      'actor-1',
      note.externalId,
      'batch-1',
    ]);
    expect(ciphertext).not.toContain('portón');
    expect(decryptAes256Gcm(ciphertext!, keys.activeKey)).toBe(note.body);
  });

  it('sin importedNote no inserta ninguna nota', async () => {
    const { adapter, calls, ctx } = setup();
    await adapter.createSubscriber(ctx, base);
    await adapter.createSubscriber(ctx, { ...base, importedNote: null });
    expect(sqlOf(calls).some((sql) => sql.includes('subscriber_note'))).toBe(false);
  });

  it('marca con avisosFacturacion solo los contactos con bandera', async () => {
    const { adapter, party, ctx } = setup();
    await adapter.createSubscriber(ctx, {
      ...base,
      primaryReceivesBillingNotices: true,
      additionalContacts: [
        { type: 'EMAIL', value: 'fact@example.invalid', receivesBillingNotices: true },
        { type: 'PHONE', value: '3000000009' },
      ],
    });
    const contacts = party.ensurePartyWithRole.mock.calls[0]![0].contacts as Array<
      Record<string, unknown>
    >;
    const flagged = { avisosFacturacion: true };
    expect(contacts).toEqual([
      { type: PartyContactType.EMAIL, value: base.email, isPrimary: true, metadata: flagged },
      { type: PartyContactType.PHONE, value: base.phone, isPrimary: true, metadata: flagged },
      {
        type: PartyContactType.EMAIL,
        value: 'fact@example.invalid',
        isPrimary: false,
        metadata: flagged,
      },
      { type: PartyContactType.PHONE, value: '3000000009', isPrimary: false },
    ]);
    expect('metadata' in contacts[3]!).toBe(false);
  });

  it('sin banderas ningún contacto lleva metadata', async () => {
    const { adapter, party, ctx } = setup();
    await adapter.createSubscriber(ctx, {
      ...base,
      additionalContacts: [{ type: 'EMAIL', value: 'otro@example.invalid' }],
    });
    const contacts = party.ensurePartyWithRole.mock.calls[0]![0].contacts as object[];
    for (const contact of contacts) expect('metadata' in contact).toBe(false);
  });
});

describe('CrmMigrationImportAdapter — nota importada (complemento)', () => {
  const input: ComplementSubscriberInput = {
    subscriberId,
    email: null,
    phone: null,
    altContactName: null,
    altContactPhone: null,
    additionalContacts: [
      { type: 'EMAIL', value: 'fact@example.invalid', receivesBillingNotices: true },
      { type: 'PHONE', value: '3000000009' },
    ],
    importedNote: note,
    address: null,
    city: null,
    latitude: null,
    longitude: null,
  };

  it('fillEmptyFields agrega la nota sin editar una existente y pasa la metadata de contactos', async () => {
    const { adapter, party, calls, ctx } = setup();
    await adapter.fillEmptyFields(ctx, input);
    const insert = calls.find((call) => call.sql.includes('INSERT INTO subscriber_note'))!;
    expect(insert.sql).toContain(
      'ON CONFLICT (external_id) WHERE external_id IS NOT NULL DO NOTHING',
    );
    expect(insert.params[0]).toBe(subscriberId);
    expect(insert.params.slice(2)).toEqual(['actor-1', note.externalId, 'batch-1']);
    expect(decryptAes256Gcm(insert.params[1] as string, keys.activeKey)).toBe(note.body);
    expect(calls.some((call) => /UPDATE subscriber_note/u.test(call.sql))).toBe(false);
    expect(party.addContactsIfAbsent).toHaveBeenCalledWith(
      partyId,
      [
        {
          type: PartyContactType.EMAIL,
          value: 'fact@example.invalid',
          metadata: { avisosFacturacion: true },
        },
        { type: PartyContactType.PHONE, value: '3000000009' },
      ],
      expect.anything(),
    );
  });

  it('sin nota no inserta nada', async () => {
    const { adapter, calls, ctx } = setup();
    await adapter.fillEmptyFields(ctx, { ...input, importedNote: null });
    expect(sqlOf(calls).some((sql) => sql.includes('INSERT INTO subscriber_note'))).toBe(false);
  });

  it('revertComplement borra la nota del lote entre el GUC on y off', async () => {
    const { adapter, calls, ctx } = setup();
    await adapter.revertComplement(ctx, [
      { subscriberId, linkedExternalId: null, filled: [], contactIds: [] },
    ]);
    const sqls = sqlOf(calls);
    expect(sqls).toEqual([
      "SELECT set_config('iwana.migration_revert', 'on', true)",
      'DELETE FROM subscriber_note WHERE subscriber_id = $1 AND import_batch_id = $2',
      "SELECT set_config('iwana.migration_revert', 'off', true)",
    ]);
    expect(calls[1]!.params).toEqual([subscriberId, 'batch-1']);
  });

  it('revertComplement propaga el error del DELETE y no ejecuta el off', async () => {
    const { adapter, calls, ctx, fail } = setup();
    fail.on = 'DELETE FROM subscriber_note';
    await expect(
      adapter.revertComplement(ctx, [
        { subscriberId, linkedExternalId: null, filled: [], contactIds: [] },
      ]),
    ).rejects.toThrow('falla simulada');
    expect(sqlOf(calls).some((sql) => sql.includes("'iwana.migration_revert', 'off'"))).toBe(false);
  });
});

describe('CrmMigrationImportAdapter — reversión del lote y bloqueo', () => {
  it('revertBatch borra las notas del lote bajo el GUC y antes de borrar suscriptores', async () => {
    const { adapter, calls, ctx } = setup();
    await adapter.revertBatch(ctx, []);
    const sqls = sqlOf(calls);
    const on = sqls.findIndex((sql) => sql.includes("'iwana.migration_revert', 'on'"));
    const del = sqls.findIndex((sql) => sql.startsWith('DELETE FROM subscriber_note'));
    const off = sqls.findIndex((sql) => sql.includes("'iwana.migration_revert', 'off'"));
    const subscribers = sqls.findIndex((sql) => sql.startsWith('DELETE FROM subscribers'));
    expect(on).toBeGreaterThanOrEqual(0);
    expect(del).toBe(on + 1);
    expect(off).toBe(del + 1);
    expect(subscribers).toBeGreaterThan(off);
    expect(calls[del]!.sql).toContain('import_batch_id = $2');
    expect(calls[del]!.sql).toContain(
      'SELECT id FROM subscribers WHERE tenant_id = $1 AND import_batch_id = $2',
    );
    expect(calls[del]!.params).toEqual(['tenant-1', 'batch-1']);
  });

  it('revertBatch propaga el error, no ejecuta el off ni borra suscriptores si el DELETE de notas falla', async () => {
    const { adapter, calls, ctx, fail } = setup();
    fail.on = 'DELETE FROM subscriber_note';
    await expect(adapter.revertBatch(ctx, [])).rejects.toThrow('falla simulada');
    const sqls = sqlOf(calls);
    expect(sqls.some((sql) => sql.includes("'iwana.migration_revert', 'off'"))).toBe(false);
    expect(sqls.some((sql) => sql.startsWith('DELETE FROM subscribers'))).toBe(false);
  });

  it('revertBlockers excluye de SOPORTE_POSTERIOR las notas del propio lote', async () => {
    const { adapter, calls, ctx } = setup();
    await adapter.revertBlockers(ctx, 'batch-1', {
      subscriberIds: [subscriberId],
      contractIds: [],
    });
    const query = calls.find((call) => call.sql.includes('AS documents'))!;
    expect(query.sql.replace(/\s+/gu, ' ')).toContain(
      'FROM subscriber_note WHERE subscriber_id = ANY($2::uuid[]) AND import_batch_id IS DISTINCT FROM $4',
    );
    expect(query.params[3]).toBe('batch-1');
  });
});
