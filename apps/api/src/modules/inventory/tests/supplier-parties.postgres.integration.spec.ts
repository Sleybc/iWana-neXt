/**
 * Proveedores con el puerto real de Parties contra PostgreSQL: búsqueda por nombre, ciudad y ficha.
 *
 * Ejecutar (la base debe ser desechable), desde apps/api:
 *   DB_NAME=test pnpm exec jest --config jest.integration.config.js --runInBand src/modules/inventory/tests/supplier-parties.postgres.integration.spec.ts
 */
import { randomUUID } from 'node:crypto';
import { NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { SupplierProfile, TenantContext, dataSourceOptions, runInTenantSchema } from '@iwana/db';
import {
  DocumentTypeParty,
  PartyContactType,
  PartyRoleType,
  PartyType,
  SupplierProfileStatus,
  calculateNitVerificationDigit,
} from '@iwana/shared';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import { PartyReadAdapter } from '../../parties/adapters/party-read.adapter';
import { PartyWriteAdapter } from '../../parties/adapters/party-write.adapter';
import { PartyTitularErasureParticipant } from '../../parties/privacy/party-titular-erasure.participant';
import { PrivacyMarksAdapter } from '../../privacy/marks/privacy-marks.adapter';
import { SupplierPartyPortAdapter } from '../ports/supplier-party.port';
import { InventoryItemService } from '../services/inventory-item.service';
import { PurchasingPolicyService } from '../services/purchasing-policy.service';
import { PurchasingQueryService } from '../services/purchasing-query.service';
import { RfqPdfService } from '../services/rfq-pdf.service';
import { SupplierProfileService } from '../services/supplier-profile.service';

const enabled = process.env.IWANA_DB_INTEGRATION_AVAILABLE === 'true';

const id = randomUUID();
const tenant = {
  tenantId: id,
  schemaName: ephemeralSchemaName('tenant_inv_suppliers_'),
  slug: `inv-suppliers-${id.slice(0, 8)}`,
};
const ADDRESS = 'Calle Sintética 1 # 2-3';
/** Clave sintética de la huella: la suite no depende del `.env`, que en CI no existe. */
const PII_KEY = '5a'.repeat(32);

(enabled ? describe : describe.skip)('proveedores y Parties (DB real)', () => {
  let dataSource: DataSource;
  let writer: PartyWriteAdapter;
  let suppliers: SupplierProfileService;
  let queries: PurchasingQueryService;
  let port: SupplierPartyPortAdapter;
  let config: ConfigService;
  let documentNumber = 900_000_000;
  const previousHashKey = process.env['PII_HASH_KEY'];

  const inSchema = <T>(fn: Parameters<typeof runInTenantSchema<T>>[2]) =>
    runInTenantSchema(dataSource, tenant.schemaName, fn);
  const run = <T>(fn: () => Promise<T>) => TenantContext.run(tenant as never, fn);
  const sql = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) =>
    (await inSchema((qr) => qr.query(text, params))) as T[];

  beforeAll(async () => {
    process.env['PII_HASH_KEY'] = PII_KEY;
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [
        SupplierProfile,
        `${__dirname}/../../parties/entities/*.entity.ts`,
        `${__dirname}/../../privacy/entities/party-privacy-mark.entity.ts`,
      ],
      synchronize: false,
      logging: false,
    });
    await dataSource.initialize();
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Proveedores sintéticos', $2, $3, 'ACTIVE', 'proveedores@example.invalid')`,
      [id, tenant.slug, tenant.schemaName],
    );
    await dataSource.query(`CREATE SCHEMA "${tenant.schemaName}"`);
    const tenantDataSource = createTenantDataSource(dataSource, tenant.schemaName, tenant.slug);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }

    config = new ConfigService();
    const marks = new PrivacyMarksAdapter(dataSource);
    writer = new PartyWriteAdapter(config, marks);
    const parties = new SupplierPartyPortAdapter(new PartyReadAdapter(dataSource, config, marks));
    port = parties;
    suppliers = new SupplierProfileService(dataSource, writer, parties);
    queries = new PurchasingQueryService(dataSource, parties, new PurchasingPolicyService(), {
      listByContext: async () => [],
    } as never);
  }, 300_000);

  afterAll(async () => {
    if (previousHashKey === undefined) delete process.env['PII_HASH_KEY'];
    else process.env['PII_HASH_KEY'] = previousHashKey;
    if (dataSource?.isInitialized) {
      await dataSource.query(`DROP SCHEMA IF EXISTS "${tenant.schemaName}" CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [id]);
      await dataSource.destroy();
    }
  });

  const newParty = (
    displayName: string,
    options: { role?: PartyRoleType; city?: string; profile?: boolean } = {},
  ) =>
    run(() =>
      inSchema(async ({ manager }) => {
        const { partyId, partyRoleId } = await writer.ensurePartyWithRole(
          {
            partyType: PartyType.ORGANIZATION,
            documentType: DocumentTypeParty.NIT,
            documentNumber: String((documentNumber += 1)),
            displayName,
            ...(options.city ? { city: options.city } : {}),
            contacts: [{ type: PartyContactType.ADDRESS, value: ADDRESS }],
          },
          options.role ?? PartyRoleType.SUPPLIER,
          { manager },
        );
        if (options.profile) {
          await manager.insert(SupplierProfile, {
            tenantId: id,
            partyRefId: partyId,
            partyRoleId,
            supplierCode: `P-${documentNumber}`,
            status: SupplierProfileStatus.ACTIVE,
          });
        }
        return partyId;
      }),
    );

  it('la búsqueda por nombre encuentra a todos los proveedores, no solo a los 20 primeros (C10)', async () => {
    for (let index = 0; index < 25; index += 1) {
      await newParty(`Ferretería sintética ${index}`, { profile: true });
    }
    await newParty('Otro proveedor', { profile: true });

    const search = (page: number) =>
      run(() => suppliers.list({ search: 'ferretería', page, limit: 20 } as never));
    const [first, second] = [await search(1), await search(2)];

    expect([first.total, first.meta.total, first.data.length, second.data.length]).toEqual([
      25, 25, 20, 5,
    ]);
    expect(new Set([...first.data, ...second.data].map((row) => row.partyRefId)).size).toBe(25);
  });

  it('la ciudad es la del tercero y nunca su dirección (C15)', async () => {
    const withCity = await newParty('Con ciudad', { city: 'Tunja', profile: true });
    const withoutCity = await newParty('Sin ciudad', { profile: true });

    expect((await run(() => suppliers.get(withCity))).party!.city).toBe('Tunja');
    expect((await run(() => suppliers.get(withoutCity))).party!.city).toBeNull();
    const { data } = await run(() => suppliers.list({ search: 'ciudad' } as never));
    expect(data.map((row) => row.party!.city).sort()).toEqual(['Tunja', null].sort());
  });

  it('la ficha es solo de quien es o fue proveedor (C15)', async () => {
    const customer = await newParty('Cliente sintético', { role: PartyRoleType.CUSTOMER });
    const attempt = run(() => queries.getProviderSummary(customer));
    await expect(attempt).rejects.toBeInstanceOf(NotFoundException);
    await expect(attempt).rejects.toThrow('Proveedor no encontrado.');

    const former = await newParty('Proveedor retirado');
    await sql(`UPDATE party_role SET status = 'INACTIVE' WHERE party_id = $1`, [former]);
    expect(await run(() => queries.getProviderSummary(former))).toMatchObject({
      partyRefId: former,
      displayName: 'Proveedor retirado',
    });
  });

  describe('proveedor con datos bloqueados', () => {
    const block = (partyId: string) =>
      sql(
        `INSERT INTO party_privacy_marks (party_id, mark, event)
         VALUES ($1, 'DATOS_BLOQUEADOS', 'OPEN')`,
        [partyId],
      );
    const masked = (partyRefId: string) => ({
      partyRefId,
      displayName: 'Datos bloqueados',
      partyType: PartyType.ORGANIZATION,
      primaryContact: null,
      phone: null,
      email: null,
      city: null,
      status: 'ACTIVE',
      privacyRestricted: true,
    });
    /** Nombre que ordenaría primero: su posición no puede delatarlo. */
    const NAME = 'Aaaa reservado';
    let blocked: string;
    let blockedDocument: string;

    const CONTACT = {
      purchasingContactName: 'Zulma Reservada',
      purchasingContactEmail: 'zulma@example.invalid',
      purchasingContactPhone: '3000000009',
      notes: 'Nota reservada',
    };
    const HIDDEN = {
      purchasingContactName: null,
      purchasingContactEmail: null,
      purchasingContactPhone: null,
      notes: null,
    };
    const actor = { sub: randomUUID() } as never;
    const setContact = (partyId: string) =>
      sql(
        `UPDATE supplier_profiles SET purchasing_contact_name = $2, purchasing_contact_email = $3,
                purchasing_contact_phone = $4, notes = $5
          WHERE party_ref_id = $1`,
        [partyId, ...Object.values(CONTACT)],
      );
    const storedContact = async (partyId: string) =>
      (
        await sql(
          `SELECT purchasing_contact_name AS "purchasingContactName",
                  purchasing_contact_email AS "purchasingContactEmail",
                  purchasing_contact_phone AS "purchasingContactPhone", notes
             FROM supplier_profiles WHERE party_ref_id = $1`,
          [partyId],
        )
      )[0];

    beforeAll(async () => {
      blocked = await newParty(NAME, { city: 'Tunja', profile: true });
      blockedDocument = String(documentNumber);
      await setContact(blocked);
      await block(blocked);
    });

    it('el perfil no entrega contacto de compras ni notas, ni se encuentra por ellos', async () => {
      const card = await run(() => suppliers.get(blocked));
      const { data } = await run(() => suppliers.list({ limit: 100 } as never));
      const status = await run(() =>
        suppliers.setStatus(blocked, { status: SupplierProfileStatus.ACTIVE }, actor),
      );
      const rows = [card, data.find((row) => row.partyRefId === blocked)!, status];

      for (const row of rows) expect(row).toMatchObject(HIDDEN);
      expect(JSON.stringify(rows)).not.toMatch(/Zulma|zulma|3000000009|Nota reservada/u);
      for (const search of ['Zulma', 'zulma@example']) {
        expect((await run(() => suppliers.list({ search } as never))).total).toBe(0);
      }
      // El código es de compras, no de la persona: sigue encontrando.
      const byCode = await run(() => suppliers.list({ search: card.supplierCode } as never));
      expect(byCode.data).toEqual([expect.objectContaining({ partyRefId: blocked, ...HIDDEN })]);
    });

    it('el contacto de un proveedor sin bloqueo se sigue buscando', async () => {
      const open = await newParty('Abierto', { profile: true });
      await setContact(open);

      const found = await run(() => suppliers.list({ search: 'Zulma' } as never));
      expect(found.data).toContainEqual(expect.objectContaining({ partyRefId: open, ...CONTACT }));
      expect(found.data.map((row) => row.partyRefId)).not.toContain(blocked);
    });

    it('no deja editar contacto ni notas, tampoco con null, y sí lo comercial', async () => {
      for (const field of Object.keys(CONTACT)) {
        for (const value of [null, 'otro']) {
          await expect(
            run(() => suppliers.update(blocked, { paymentTermsDays: 45, [field]: value }, actor)),
          ).rejects.toMatchObject({ status: 409, response: { code: 'PRIVACY_DATA_BLOCKED' } });
        }
      }
      expect(await storedContact(blocked)).toEqual(CONTACT);

      const updated = await run(() =>
        suppliers.update(blocked, { paymentTermsDays: 30, currency: 'cop' }, actor),
      );
      expect(updated).toMatchObject({ paymentTermsDays: 30, currency: 'COP', ...HIDDEN });
      expect(updated.party).toEqual(masked(blocked));
      expect(await storedContact(blocked)).toEqual(CONTACT);
    });

    const create = (document: string, name = NAME) =>
      run(() =>
        suppliers.create(
          {
            documentType: DocumentTypeParty.NIT,
            documentNumber: document,
            partyType: PartyType.ORGANIZATION,
            displayName: name,
            legalName: name,
          } as never,
          { sub: randomUUID() } as never,
        ),
      );

    it('la ficha, el listado y el resumen salen enmascarados', async () => {
      expect((await run(() => suppliers.get(blocked))).party).toEqual(masked(blocked));
      expect(await run(() => queries.getProviderSummary(blocked))).toEqual(masked(blocked));
      const { data } = await run(() => suppliers.list({ limit: 100 } as never));
      expect(data.find((row) => row.partyRefId === blocked)!.party).toEqual(masked(blocked));
      expect((await run(() => port.getSupplierSummariesBatch([blocked]))).get(blocked)).toEqual(
        masked(blocked),
      );
    });

    it('no coincide ni cuenta al buscar por nombre', async () => {
      const search = 'aaaa';
      expect(await run(() => queries.searchSuppliers({ search, page: 1 }))).toMatchObject({
        data: [],
        total: 0,
      });
      expect((await run(() => suppliers.list({ search } as never))).total).toBe(0);
    });

    it('sin búsqueda sale enmascarado y al final, no donde estaría su nombre', async () => {
      const first = await run(() => queries.searchSuppliers({ page: 1 }));
      const lastPage = Math.ceil(first.total / first.limit);
      const last = await run(() => queries.searchSuppliers({ page: lastPage }));

      expect(first.data.some((row) => row.partyRefId === blocked)).toBe(false);
      expect(last.data.at(-1)).toEqual({
        partyRefId: blocked,
        displayName: 'Datos bloqueados',
        status: 'ACTIVE',
        privacyRestricted: true,
        supplierCode: expect.any(String),
      });
      expect(JSON.stringify([first, last])).not.toContain(NAME);
    });

    it('la consulta por documento responde como si no hubiera tercero', async () => {
      expect(
        await run(() => suppliers.lookupByDocument(DocumentTypeParty.NIT, blockedDocument, true)),
      ).toEqual({ match: null, hasSupplierProfile: false });
    });

    it('los ítems y el PDF de cotización llevan el texto fijo', async () => {
      const items = Object.assign(Object.create(InventoryItemService.prototype), {
        supplierPartyPort: port,
      });
      expect(await run(() => items.resolveSupplierNames([blocked], true))).toEqual(
        new Map([[blocked, 'Datos bloqueados']]),
      );
      const pdf = Object.assign(Object.create(RfqPdfService.prototype), {
        supplierPartyPort: port,
      });
      const document = await run<{ supplierName: string; filename: string }>(() =>
        pdf.buildInvitationPdf(
          {
            rfq: {
              rfqNumber: 'RFQ-1',
              currency: 'COP',
              responseDeadline: null,
              status: 'DRAFT',
              notes: null,
            },
            request: { requestNumber: 'SC-1', title: 'Compra sintética' },
            lines: [],
          },
          { partyRefId: blocked },
          new Map(),
          { contactEmail: 'compras@example.invalid', phone: null, legalName: null },
        ),
      );
      expect(document).toMatchObject({
        supplierName: 'Datos bloqueados',
        filename: 'RFQ-1-datos-bloqueados.pdf',
      });
    });

    it('el alta de proveedor responde 409 sin perfil ni rol, y no reactiva un rol inactivo', async () => {
      const customer = await newParty('Solo cliente', { role: PartyRoleType.CUSTOMER });
      const customerDocument = String(documentNumber);
      const former = await newParty('Retirado');
      const formerDocument = String(documentNumber);
      await sql(`UPDATE party_role SET status = 'INACTIVE' WHERE party_id = $1`, [former]);
      await block(customer);
      await block(former);

      for (const document of [customerDocument, formerDocument]) {
        await expect(create(document)).rejects.toMatchObject({
          status: 409,
          response: { code: 'PRIVACY_DATA_BLOCKED' },
        });
      }

      expect(
        await sql(`SELECT role::text, status::text FROM party_role WHERE party_id = $1`, [
          customer,
        ]),
      ).toEqual([{ role: 'CUSTOMER', status: 'ACTIVE' }]);
      expect(
        await sql(`SELECT status::text FROM party_role WHERE party_id = $1`, [former]),
      ).toEqual([{ status: 'INACTIVE' }]);
      expect(
        await sql(`SELECT 1 FROM supplier_profiles WHERE party_ref_id = ANY($1::uuid[])`, [
          [customer, former],
        ]),
      ).toEqual([]);
    });

    it('un suprimido sale como antes, sin la marca de restringido', async () => {
      const erased = await newParty('Suprimible', { city: 'Tunja', profile: true });
      await inSchema((qr) =>
        new PartyTitularErasureParticipant(config).apply(
          {
            partyId: erased,
            requestId: randomUUID(),
            subscriberIds: [],
            expedienteIds: [],
            userIds: [],
          },
          qr,
          'apply',
        ),
      );
      await block(erased);
      const [row] = await sql<{ display_name: string }>(
        'SELECT display_name FROM party WHERE id = $1',
        [erased],
      );

      expect((await run(() => suppliers.get(erased))).party).toMatchObject({
        displayName: row!.display_name,
        privacyRestricted: false,
      });
      const { total } = await run(() => suppliers.list({ search: row!.display_name } as never));
      expect(total).toBe(1);
    });

    it('la búsqueda de proveedores lleva el código, que distingue a dos bloqueados', async () => {
      const twin = await newParty('Aaaa reservado dos', { profile: true });
      const withoutProfile = await newParty('Aaaa reservado sin perfil');
      await block(twin);
      await block(withoutProfile);

      const rows: Array<{ partyRefId: string; displayName: string; supplierCode: string | null }> =
        [];
      for (let page = 1; ; page += 1) {
        const result = await run(() => queries.searchSuppliers({ page }));
        rows.push(...result.data);
        if (page * result.limit >= result.total) break;
      }
      const of = (partyId: string) => rows.find((row) => row.partyRefId === partyId)!;
      const code = async (partyId: string) =>
        (await run(() => suppliers.get(partyId))).supplierCode;

      expect(of(blocked).displayName).toBe(of(twin).displayName);
      expect(of(blocked).supplierCode).toBe(await code(blocked));
      expect(of(twin).supplierCode).toBe(await code(twin));
      expect(of(blocked).supplierCode).not.toBe(of(twin).supplierCode);
      expect(of(withoutProfile).supplierCode).toBeNull();
      // El código no amplía la búsqueda.
      const search = of(blocked).supplierCode!;
      expect((await run(() => queries.searchSuppliers({ search, page: 1 }))).total).toBe(0);
    });

    it.each(['edición', 'cambio de estado', 'mismo estado'])(
      'un bloqueo confirmado tras leer el tercero ya cuenta al guardar (%s)',
      async (operation) => {
        const open = await newParty('Por bloquear', { city: 'Tunja', profile: true });
        await setContact(open);
        const read = port.getSupplierSummary.bind(port);
        const spy = jest.spyOn(port, 'getSupplierSummary').mockImplementationOnce(async (id) => {
          const summary = await read(id);
          await block(id);
          return summary;
        });

        const result = await run(() =>
          operation === 'edición'
            ? suppliers.update(open, { paymentTermsDays: 15 }, actor)
            : suppliers.setStatus(
                open,
                {
                  status:
                    operation === 'mismo estado'
                      ? SupplierProfileStatus.ACTIVE
                      : SupplierProfileStatus.INACTIVE,
                },
                actor,
              ),
        );
        spy.mockRestore();

        expect(result).toMatchObject(HIDDEN);
        expect(result.party).toEqual(masked(open));
      },
    );

    it('tras ese bloqueo la edición del contacto ya responde 409 sin guardar', async () => {
      const open = await newParty('Por bloquear con contacto', { profile: true });
      await setContact(open);
      const read = port.getSupplierSummary.bind(port);
      const spy = jest.spyOn(port, 'getSupplierSummary').mockImplementationOnce(async (id) => {
        const summary = await read(id);
        await block(id);
        return summary;
      });

      await expect(run(() => suppliers.update(open, { notes: null }, actor))).rejects.toMatchObject(
        { status: 409, response: { code: 'PRIVACY_DATA_BLOCKED' } },
      );
      spy.mockRestore();
      expect(await storedContact(open)).toEqual(CONTACT);
    });

    it('un NIT con dígito de verificación no esquiva el bloqueo ni duplica al tercero', async () => {
      const withDigit = (nit: string) => `${nit}-${calculateNitVerificationDigit(nit)}`;
      const count = async () => (await sql('SELECT 1 FROM party')).length;
      const before = await count();

      await expect(create(withDigit(blockedDocument))).rejects.toMatchObject({
        status: 409,
        response: { code: 'PRIVACY_DATA_BLOCKED' },
      });
      expect(await count()).toBe(before);

      await newParty('Cliente con NIT', { role: PartyRoleType.CUSTOMER });
      const existing = String(documentNumber);
      const created = await create(withDigit(existing));
      const found = await run(() =>
        suppliers.lookupByDocument(DocumentTypeParty.NIT, existing, true),
      );
      expect(found.match!.partyRefId).toBe(created.partyRefId);
      expect(await count()).toBe(before + 1);

      const wrong = `901000000-${(Number(calculateNitVerificationDigit('901000000')) + 1) % 10}`;
      await expect(create(wrong)).rejects.toMatchObject({ status: 400 });
      expect(await count()).toBe(before + 1);
    });
  });
});
