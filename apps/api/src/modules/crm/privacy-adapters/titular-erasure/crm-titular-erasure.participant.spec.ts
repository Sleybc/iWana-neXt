import { TenantContext } from '@iwana/db';
import { calculateNitVerificationDigit, DocumentTypeParty } from '@iwana/shared';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { QueryRunner } from 'typeorm';
import { encryptAes256Gcm } from '../../../../common/crypto/aes-gcm.util';
import { hmacPii } from '../../../../common/crypto/pii-hash-key.util';
import { CrmTitularErasureParticipant } from './crm-titular-erasure.participant';
import type { ErasureKeys, TenantColumn } from './titular-erasure-sql';
import type { TitularErasureScope } from './titular-erasure.types';

const SUBSCRIBER_ID = '00000000-0000-4000-8000-000000000001';
const EXPEDIENTE_ID = '00000000-0000-4000-8000-000000000002';
const CONTRACT_ID = '00000000-0000-4000-8000-000000000003';
const PROFILE_ID = '00000000-0000-4000-8000-000000000004';
const ASSIGNMENT_ID = '00000000-0000-4000-8000-000000000005';
const REQUEST_ID = '00000000-0000-4000-8000-000000000006';
const LIFECYCLE_CHANGE_ID = '00000000-0000-4000-8000-000000000007';
const OTHER_LIFECYCLE_CHANGE_ID = '00000000-0000-4000-8000-000000000008';
const OTHER_SUBSCRIBER_ID = '00000000-0000-4000-8000-000000000009';

interface LifecycleChangeFixture {
  id: string;
  subscriberId: string;
  noteEncrypted: string | null;
}

const KEYS: ErasureKeys = {
  hashKey: Buffer.alloc(32, 1),
  activeEncryptionKey: Buffer.alloc(32, 2),
  previousEncryptionKey: null,
};

const TABLE_COLUMNS: Record<string, string[]> = {
  expediente_records: ['id', 'source'],
  subscribers: ['id'],
  contracts: [
    'id',
    'subscriber_id',
    'stratum_evidence_media_id',
    'installation_address',
    'installation_postal_code',
    'installation_notes',
    'installation_city',
    'installation_department',
    'installation_stratum',
    'fiscal_name',
    'fiscal_document',
    'fiscal_document_encrypted',
    'fiscal_document_hmac',
    'fiscal_address',
    'alias',
    'vat_snapshot',
    'plan_snapshot_json',
  ],
  operational_responsibility_history: ['id', 'expediente_id', 'notes'],
  status_changes: ['id', 'expediente_id', 'reason'],
  sales_attributions: ['id', 'expediente_id', 'notes', 'revoked_reason'],
  subscriber_tax_profiles: ['id', 'subscriber_id'],
  subscriber_tax_assignments: ['id', 'profile_id', 'reason'],
  crm_contract_alias_backup_168: ['contract_id', 'alias'],
  crm_lifecycle_changes: ['id', 'subscriber_id', 'note_encrypted'],
};

const COLUMNS = Object.entries(TABLE_COLUMNS).flatMap(([table_name, columns]) =>
  columns.map(
    (column_name): TenantColumn => ({
      table_name,
      column_name,
      is_nullable: 'YES',
      data_type: 'text',
      udt_name: 'text',
    }),
  ),
);

function createQueryRunner(lifecycleChanges: LifecycleChangeFixture[] = []): {
  queryRunner: QueryRunner;
  queries: string[];
  queryArguments: unknown[][];
} {
  const queries: string[] = [];
  const queryArguments: unknown[][] = [];
  const query = jest.fn(async (sql: string, parameters: unknown[] = []): Promise<unknown> => {
    queries.push(sql);
    queryArguments.push(parameters);
    if (sql.includes('information_schema.columns')) return COLUMNS;
    if (/\bAS selected\b/iu.test(sql)) {
      return [{ selected: sql.includes('"sales_attributions"') ? '2' : '1' }];
    }
    if (
      sql.includes('FROM "contracts"') &&
      sql.includes('"installation_stratum"') &&
      /^\s*SELECT\b/iu.test(sql)
    ) {
      return [
        {
          id: CONTRACT_ID,
          installation_city: 'Ciudad sintética',
          installation_department: 'Departamento sintético',
          installation_stratum: 3,
          installation_address: 'Dirección sintética',
          installation_postal_code: '00000',
          installation_notes: 'Nota sintética',
        },
      ];
    }
    if (/^\s*UPDATE "contracts"/iu.test(sql)) return [{ id: CONTRACT_ID }];
    if (sql.includes('SELECT id::text FROM contracts WHERE subscriber_id')) {
      return [{ id: CONTRACT_ID }];
    }
    if (sql.includes('SELECT "id"::text AS id FROM "crm_lifecycle_changes"')) {
      const subscriberIds = parameters[0] as string[];
      return lifecycleChanges
        .filter((row) => row.noteEncrypted !== null && subscriberIds.includes(row.subscriberId))
        .map(({ id }) => ({ id }));
    }
    if (
      sql.includes('FROM "crm_lifecycle_changes"') &&
      sql.includes('WHERE id = ANY($1::uuid[])')
    ) {
      const selectedIds = parameters[0] as string[];
      return lifecycleChanges
        .filter((row) => selectedIds.includes(row.id))
        .map(({ id, noteEncrypted }) => ({ id, note_encrypted: noteEncrypted }));
    }
    if (sql.includes('SELECT "id"::text AS id FROM "subscriber_tax_profiles"')) {
      return [{ id: PROFILE_ID }];
    }
    if (sql.includes('SELECT "id"::text AS id FROM "subscriber_tax_assignments"')) {
      return [{ id: ASSIGNMENT_ID }];
    }
    if (
      sql.includes('SELECT "id"::text AS id FROM "operational_responsibility_history"') ||
      sql.includes('SELECT "id"::text AS id FROM "status_changes"') ||
      sql.includes('SELECT "id"::text AS id FROM "sales_attributions"')
    ) {
      return [{ id: EXPEDIENTE_ID }];
    }
    return [];
  });
  return { queryRunner: { query } as unknown as QueryRunner, queries, queryArguments };
}

describe('CrmTitularErasureParticipant', () => {
  const participant = new CrmTitularErasureParticipant(new ConfigService({}));

  it('publica los contratos del suscriptor en relatedIds.contractIds', async () => {
    const { queryRunner } = createQueryRunner();
    const relatedIds: NonNullable<TitularErasureScope['relatedIds']> & {
      contractIds?: string[];
    } = {};
    const scope = {
      partyId: null,
      subscriberIds: [SUBSCRIBER_ID],
      expedienteIds: [],
      userIds: [],
      relatedIds,
    };

    await participant.resolveScope(scope, queryRunner);

    expect(relatedIds.contractIds).toEqual([CONTRACT_ID]);
  });

  it('incluye las reglas D-BT-3 y planifica el respaldo de alias sin borrarlo', async () => {
    const { queryRunner, queries } = createQueryRunner();

    await participant.plan(
      {
        partyId: null,
        subscriberIds: [SUBSCRIBER_ID],
        expedienteIds: [EXPEDIENTE_ID],
        userIds: [],
        relatedIds: {},
        cryptoKeys: KEYS,
      },
      queryRunner,
    );

    expect(
      queries.some((sql) => sql.includes('"source"') && sql.includes('FROM "expediente_records"')),
    ).toBe(true);
    expect(
      queries.some(
        (sql) =>
          sql.includes('"notes"') && sql.includes('FROM "operational_responsibility_history"'),
      ),
    ).toBe(true);
    expect(
      queries.some((sql) => sql.includes('"reason"') && sql.includes('FROM "status_changes"')),
    ).toBe(true);
    expect(
      queries.some(
        (sql) =>
          sql.includes('"notes"') &&
          sql.includes('"revoked_reason"') &&
          sql.includes('FROM "sales_attributions"'),
      ),
    ).toBe(true);
    expect(
      queries.some(
        (sql) => sql.includes('"reason"') && sql.includes('FROM "subscriber_tax_assignments"'),
      ),
    ).toBe(true);
    expect(
      queries.some(
        (sql) =>
          sql.includes('"installation_city"') &&
          sql.includes('"installation_department"') &&
          sql.includes('"installation_stratum"') &&
          sql.includes('FROM "contracts"'),
      ),
    ).toBe(true);
    expect(queries.some((sql) => sql.includes('crm_contract_alias_backup_168'))).toBe(true);
    expect(queries.some((sql) => /^\s*DELETE\b/iu.test(sql))).toBe(false);
  });

  it('elimina el respaldo de alias por contract_id durante apply', async () => {
    const { queryRunner, queries } = createQueryRunner();
    const relatedIds: NonNullable<TitularErasureScope['relatedIds']> & {
      contractIds: string[];
    } = { contractIds: [CONTRACT_ID] };

    await participant.apply(
      {
        partyId: null,
        subscriberIds: [],
        expedienteIds: [],
        userIds: [],
        requestId: REQUEST_ID,
        relatedIds,
        cryptoKeys: KEYS,
      },
      queryRunner,
      'apply',
    );

    expect(
      queries.some(
        (sql) =>
          /^\s*DELETE\b/iu.test(sql) &&
          sql.includes('crm_contract_alias_backup_168') &&
          sql.includes('contract_id'),
      ),
    ).toBe(true);
  });

  it('cuenta en COMERCIAL solo las notas cifradas del titular y bloquea las filas seleccionadas', async () => {
    const { queryRunner, queries } = createQueryRunner([
      {
        id: LIFECYCLE_CHANGE_ID,
        subscriberId: SUBSCRIBER_ID,
        noteEncrypted: 'ciphertext-fixture',
      },
      {
        id: OTHER_LIFECYCLE_CHANGE_ID,
        subscriberId: OTHER_SUBSCRIBER_ID,
        noteEncrypted: 'other-ciphertext-fixture',
      },
    ]);

    const results = await participant.plan(
      {
        partyId: null,
        subscriberIds: [SUBSCRIBER_ID],
        expedienteIds: [],
        userIds: [],
        relatedIds: {},
        cryptoKeys: KEYS,
      },
      queryRunner,
    );

    const lifecycleResult = results.find((result) => result.table === 'crm_lifecycle_changes');
    const selectionQuery = queries.find((sql) =>
      sql.includes('SELECT "id"::text AS id FROM "crm_lifecycle_changes"'),
    );

    expect(lifecycleResult).toMatchObject({
      category: 'COMERCIAL',
      selected: 1,
      changed: 0,
      residual: 1,
    });
    expect(selectionQuery).toContain('subscriber_id = ANY($1::uuid[])');
    expect(selectionQuery).toContain('note_encrypted IS NOT NULL');
    expect(selectionQuery).toContain('FOR UPDATE');
  });

  it('da cero en la vista previa cuando los eventos no tienen nota', async () => {
    const { queryRunner } = createQueryRunner([
      { id: LIFECYCLE_CHANGE_ID, subscriberId: SUBSCRIBER_ID, noteEncrypted: null },
      { id: OTHER_LIFECYCLE_CHANGE_ID, subscriberId: SUBSCRIBER_ID, noteEncrypted: null },
    ]);

    const results = await participant.plan(
      {
        partyId: null,
        subscriberIds: [SUBSCRIBER_ID],
        expedienteIds: [],
        userIds: [],
        relatedIds: {},
        cryptoKeys: KEYS,
      },
      queryRunner,
    );

    expect(results.find((result) => result.table === 'crm_lifecycle_changes')).toMatchObject({
      category: 'COMERCIAL',
      selected: 0,
      changed: 0,
      residual: 0,
    });
  });

  it('anula installation_stratum y conserva service_usage', async () => {
    const { queryRunner, queries, queryArguments } = createQueryRunner();

    await participant.apply(
      {
        partyId: null,
        subscriberIds: [],
        expedienteIds: [],
        userIds: [],
        requestId: REQUEST_ID,
        relatedIds: { contractIds: [CONTRACT_ID] },
        cryptoKeys: KEYS,
      },
      queryRunner,
      'apply',
    );

    const contractLocationUpdate = queries.find(
      (sql) => /^\s*UPDATE "contracts"/iu.test(sql) && sql.includes('"installation_stratum"'),
    );
    expect(contractLocationUpdate).toBeDefined();
    const updateIndex = queries.indexOf(contractLocationUpdate!);
    const parameter = /"installation_stratum" = \$(\d+)/u.exec(contractLocationUpdate!);
    expect(queryArguments[updateIndex]?.[Number(parameter?.[1]) - 1]).toBeNull();
    expect(contractLocationUpdate).not.toMatch(/"service_usage"\s*=/iu);
  });

  it('selecciona solo textos no nulos y cuenta textos, no eventos, en R-1, R-7, R-8 y R-11', async () => {
    const { queryRunner, queries } = createQueryRunner();

    const result = await participant.plan(
      {
        partyId: null,
        subscriberIds: [SUBSCRIBER_ID],
        expedienteIds: [EXPEDIENTE_ID],
        userIds: [],
        relatedIds: {},
        cryptoKeys: KEYS,
      },
      queryRunner,
    );

    for (const [table, column] of [
      ['operational_responsibility_history', 'notes'],
      ['status_changes', 'reason'],
      ['sales_attributions', 'notes'],
      ['subscriber_tax_assignments', 'reason'],
    ]) {
      expect(
        queries.some(
          (sql) =>
            sql.includes(`FROM "${table}"`) &&
            new RegExp(`"?${column}"?\\s+IS NOT NULL`, 'iu').test(sql),
        ),
      ).toBe(true);
    }
    expect(
      queries.some(
        (sql) =>
          sql.includes('FROM "sales_attributions"') &&
          /"?notes"?\s+IS NOT NULL/iu.test(sql) &&
          /"?revoked_reason"?\s+IS NOT NULL/iu.test(sql),
      ),
    ).toBe(true);
    expect(
      result.find((entry) => entry.table === 'operational_responsibility_history')?.selected,
    ).toBe(1);
    expect(result.find((entry) => entry.table === 'status_changes')?.selected).toBe(1);
    expect(result.find((entry) => entry.table === 'sales_attributions')?.selected).toBe(2);
    expect(result.find((entry) => entry.table === 'subscriber_tax_assignments')?.selected).toBe(1);
  });
});

describe('CrmTitularErasureParticipant — soportes documentales (ADR-110 D13)', () => {
  const DOC_COLUMNS = new Map<string, TenantColumn>(
    ['id', 'subscriber_id', 'storage_key'].map((column_name) => [
      `subscriber_documents.${column_name}`,
      {
        table_name: 'subscriber_documents',
        column_name,
        is_nullable: 'NO',
        data_type: 'text',
        udt_name: 'text',
      },
    ]),
  );
  type Erase = (
    qr: QueryRunner,
    columns: Map<string, TenantColumn>,
    subscriberIds: string[],
    mode: 'dry-run' | 'apply',
  ) => Promise<{ selected: number; changed: number; residual: number }>;
  const erase = (participant: CrmTitularErasureParticipant): Erase =>
    (participant as unknown as { eraseSubscriberDocuments: Erase }).eraseSubscriberDocuments.bind(
      participant,
    );

  function documentsRunner(keys: string[]) {
    let remaining = [...keys];
    const queries: string[] = [];
    const query = jest.fn(async (sql: string): Promise<unknown> => {
      queries.push(sql);
      if (/current_schema\(\)/u.test(sql)) return [{ schema: 't' }];
      if (/^\s*SELECT storage_key FROM subscriber_documents/iu.test(sql)) {
        return remaining.map((storage_key) => ({ storage_key }));
      }
      if (/^\s*DELETE FROM subscriber_documents/iu.test(sql)) {
        const deleted = remaining.map((storage_key) => ({ storage_key }));
        remaining = [];
        return [deleted, deleted.length];
      }
      return [];
    });
    return { qr: { query } as unknown as QueryRunner, queries };
  }

  it('apply borra las filas y devuelve las claves sin borrar archivos, sin residuo', async () => {
    const storage = { deleteObject: jest.fn().mockResolvedValue(undefined) };
    const participant = new CrmTitularErasureParticipant(new ConfigService({}), storage as never);
    const { qr, queries } = documentsRunner(['t/sub/a.enc', 't/sub/b.enc', 't/sub/a.enc']);
    await expect(erase(participant)(qr, DOC_COLUMNS, [SUBSCRIBER_ID], 'apply')).resolves.toEqual({
      selected: 3,
      changed: 3,
      residual: 0,
      fileKeys: ['t/sub/a.enc', 't/sub/b.enc', 't/sub/a.enc'],
    });
    expect(storage.deleteObject).not.toHaveBeenCalled();
    expect(queries[0]).toMatch(/FOR UPDATE/u);
  });

  it('dry-run cuenta sin borrar filas ni archivos', async () => {
    const storage = { deleteObject: jest.fn() };
    const participant = new CrmTitularErasureParticipant(new ConfigService({}), storage as never);
    const { qr, queries } = documentsRunner(['k1']);
    await expect(erase(participant)(qr, DOC_COLUMNS, [SUBSCRIBER_ID], 'dry-run')).resolves.toEqual({
      selected: 1,
      changed: 0,
      residual: 1,
    });
    expect(storage.deleteObject).not.toHaveBeenCalled();
    expect(queries.some((sql) => /DELETE/u.test(sql))).toBe(false);
  });

  it('sin storage falla cerrado si hay soportes; sin soportes o sin tabla no lo exige', async () => {
    const participant = new CrmTitularErasureParticipant(new ConfigService({}));
    await expect(
      erase(participant)(documentsRunner(['k1']).qr, DOC_COLUMNS, [SUBSCRIBER_ID], 'apply'),
    ).rejects.toThrow(/requiere storage/u);
    await expect(
      erase(participant)(documentsRunner([]).qr, DOC_COLUMNS, [SUBSCRIBER_ID], 'apply'),
    ).resolves.toEqual({ selected: 0, changed: 0, residual: 0 });
    await expect(
      erase(participant)(documentsRunner(['k1']).qr, new Map(), [SUBSCRIBER_ID], 'apply'),
    ).resolves.toEqual({ selected: 0, changed: 0, residual: 0 });
  });

  it('H6: una clave fuera del schema del tenant aborta sin tocar el storage', async () => {
    const storage = { deleteObject: jest.fn() };
    const participant = new CrmTitularErasureParticipant(new ConfigService({}), storage as never);
    await expect(
      erase(participant)(documentsRunner(['otro/k1']).qr, DOC_COLUMNS, [SUBSCRIBER_ID], 'apply'),
    ).rejects.toThrow(/fuera del schema/u);
    expect(storage.deleteObject).not.toHaveBeenCalled();
  });

  it('plan del participante reporta subscriber_documents como evidencia documental', async () => {
    const { queryRunner } = createQueryRunner();
    const results = await new CrmTitularErasureParticipant(new ConfigService({})).plan(
      {
        partyId: null,
        subscriberIds: [SUBSCRIBER_ID],
        expedienteIds: [],
        userIds: [],
        relatedIds: {},
        cryptoKeys: KEYS,
      },
      queryRunner,
    );
    expect(results.find((result) => result.table === 'subscriber_documents')).toMatchObject({
      category: 'EVIDENCIA_DOCUMENTAL',
      selected: 0,
    });
  });
});

describe('suscriptores sin ficha con el número del titular', () => {
  const { CC, CE, NIT } = DocumentTypeParty;
  const NUMBER = '900100200';
  const DIGIT = calculateNitVerificationDigit(NUMBER);
  const WRONG_DIGIT = String((Number(DIGIT) + 1) % 10);
  const hmac = (number: string) => hmacPii(number, KEYS.hashKey);
  const encrypted = (number: string) => encryptAes256Gcm(number, KEYS.activeEncryptionKey);
  const unreadable = encryptAes256Gcm('1', Buffer.alloc(32, 9));
  const natural = { type: 'CC', hmac: null, number: null, nit: null, nit_digit: null };
  const legal = { ...natural, type: null, nit: NUMBER };

  const find = async (
    type: DocumentTypeParty | null,
    number: string,
    rows: Array<Record<string, string | null>>,
  ) => {
    const query = jest
      .fn()
      .mockResolvedValue(rows.map((row, index) => ({ id: `sub-${index}`, ...row })));
    const found = await TenantContext.run(
      { tenantId: 'tenant-test', schemaName: 'test', tenantSlug: 'test' },
      () =>
        new CrmTitularErasureParticipant(new ConfigService()).findUnlinkedSubscribers(
          { query },
          { type, hmac: hmac(number) },
          KEYS,
        ),
    );
    expect(query).toHaveBeenCalledWith(expect.any(String), ['tenant-test']);
    return found.map(({ proven }) => proven);
  };

  it.each<[string, DocumentTypeParty | null, Record<string, string | null>, boolean[]]>([
    ['mismo número, solo el HMAC', CC, { ...natural, hmac: hmac(NUMBER) }, [true]],
    ['mismo número con puntos', CC, { ...natural, number: encrypted('900.100.200') }, [true]],
    ['mismo número sin cifrar', CC, { ...natural, number: NUMBER }, [true]],
    ['otro tipo', CE, { ...natural, number: encrypted(NUMBER) }, [false]],
    ['titular sin tipo', null, { ...natural, number: encrypted(NUMBER) }, [false]],
    ['jurídico con el NIT', NIT, legal, [true]],
    ['jurídico frente a una cédula', CC, legal, [false]],
    ['ilegible', CC, { ...natural, number: unreadable }, [false]],
    ['ilegible, mismo HMAC', CC, { ...natural, number: unreadable, hmac: hmac(NUMBER) }, [true]],
    ['ilegible, mismo NIT', NIT, { ...legal, number: unreadable }, [true]],
    ['otro número', CC, { ...natural, hmac: hmac('5'), number: encrypted('5'), nit: '6' }, []],
  ])('%s', async (_caso, type, row, expected) => {
    expect(await find(type, NUMBER, [row])).toEqual(expected);
  });

  // Solo prueba identidad el dígito escrito: diez cifras seguidas pueden ser otro NIT.
  it.each<[string, string, Record<string, string | null>, boolean[]]>([
    ['guardado en su columna', NUMBER + DIGIT, { nit_digit: DIGIT }, [true]],
    ['sin guardar', NUMBER + DIGIT, {}, [false]],
    ['guardado con otro valor', NUMBER + DIGIT, { nit_digit: WRONG_DIGIT }, [false]],
    ['que no corresponde al NIT', NUMBER + WRONG_DIGIT, {}, []],
    ['separado con guion', NUMBER, { nit: `${NUMBER}-${DIGIT}` }, [true]],
    ['pegado', NUMBER, { nit: NUMBER + DIGIT }, [false]],
    [
      'pegado y cifrado',
      NUMBER,
      { type: 'NIT_PERSONA', number: encrypted(NUMBER + DIGIT), nit: null },
      [false],
    ],
    ['pegado que no corresponde', NUMBER, { nit: NUMBER + WRONG_DIGIT }, []],
    ['de un número demasiado largo', NUMBER, { nit: '1'.repeat(16) }, []],
  ])('NIT con dígito %s', async (_caso, number, row, expected) => {
    expect(await find(NIT, number, [{ ...legal, ...row }])).toEqual(expected);
  });

  it.each<[string, DocumentTypeParty, Record<string, string | null>, boolean[]]>([
    ['cédula sin el dígito', NIT, { ...natural, number: encrypted('900.100.200') }, [false]],
    ['sin tipo y sin el dígito', NIT, { ...natural, type: null, number: NUMBER }, [false]],
    ['otra cédula que solo difiere en una cifra', CC, { ...natural, number: NUMBER }, []],
  ])('ficha con el dígito pegado: %s', async (_caso, type, row, expected) => {
    expect(await find(type, NUMBER + DIGIT, [row])).toEqual(expected);
  });

  it('avisa de los ilegibles con su conteo y como máximo 20 identificadores', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    await find(CC, NUMBER, Array(21).fill({ ...natural, number: unreadable, nit: '7654321' }));
    const [message] = warn.mock.calls.at(-1) as [string];
    warn.mockRestore();
    expect(message).toContain('21 suscriptor(es)');
    expect(message.match(/sub-\d+/gu)).toEqual(Array.from({ length: 20 }, (_, i) => `sub-${i}`));
    expect(message).not.toContain('7654321');
  });
});

describe('CrmTitularErasureParticipant: con qué reconocer al titular en la importación', () => {
  const NIT = '900100200';
  const DIGIT = String(calculateNitVerificationDigit(NIT));
  const hash = (value: string) => hmacPii(value, KEYS.hashKey);
  const externalIdColumn: TenantColumn = {
    table_name: 'subscribers',
    column_name: 'external_id',
    is_nullable: 'YES',
    data_type: 'text',
    udt_name: 'text',
  };

  async function publish(overrides: Partial<TitularErasureScope>) {
    const query = jest.fn(async (sql: string) => {
      if (sql.includes('information_schema.columns')) return [...COLUMNS, externalIdColumn];
      if (sql.includes('SELECT external_id'))
        return [
          {
            external_id: null,
            type: null,
            hmac: null,
            number: null,
            nit: encryptAes256Gcm(NIT, KEYS.activeEncryptionKey),
            nit_digit: DIGIT,
          },
          { external_id: 'uisp:client:7', type: 'CC', hmac: 'h1', number: 'aa:bb:cc', nit: null },
        ];
      if (sql.includes('FROM expediente_records'))
        return [{ type: 'CC', hmac: 'h2', linked: true }];
      return [];
    });
    const scope: TitularErasureScope = {
      partyId: null,
      subscriberIds: [],
      expedienteIds: [EXPEDIENTE_ID],
      userIds: [],
      cryptoKeys: KEYS,
      ...overrides,
    };
    await new CrmTitularErasureParticipant(new ConfigService({})).resolveScope(scope, {
      query,
    } as unknown as QueryRunner);
    return {
      externalIds: scope.relatedIds?.subscriberExternalIds,
      hmacs: scope.relatedIds?.titularDocumentHmacs,
    };
  }

  it('publica external_id y HMAC de suscriptores y expedientes, con y sin dígito del NIT', async () => {
    const { externalIds, hmacs } = await publish({ subscriberIds: [SUBSCRIBER_ID] });
    expect(externalIds).toEqual(['uisp:client:7']);
    expect(hmacs).toEqual(expect.arrayContaining([hash(NIT), hash(NIT + DIGIT), 'h1', 'h2']));
  });

  it('un prospecto, sin ficha ni suscriptor, no amplía su alcance por documento', async () => {
    expect(await publish({ requesterDocumentHmac: 'h3' })).toEqual({ externalIds: [], hmacs: [] });
  });

  it('el documento con que se busca al titular solo vale con ficha', async () => {
    const own = { requesterDocumentHmac: 'h3' };
    expect((await publish({ ...own, partyId: PROFILE_ID })).hmacs).toContain('h3');
    expect((await publish({ ...own, subscriberIds: [SUBSCRIBER_ID] })).hmacs).not.toContain('h3');
  });
});
