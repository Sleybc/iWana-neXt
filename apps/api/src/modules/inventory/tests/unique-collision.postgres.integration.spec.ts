/**
 * Colisiones de único contra PostgreSQL real: tras un 23505 la transacción queda abortada, y nada
 * de lo que sigue puede usarla sin volver antes a un punto de guardado.
 *
 * Ejecutar (la base debe ser desechable), desde apps/api:
 *   DB_NAME=test pnpm exec jest --config jest.integration.config.js --runInBand src/modules/inventory/tests/unique-collision.postgres.integration.spec.ts
 */
import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DataSource } from 'typeorm';
import {
  AuditLog,
  InventoryCategory,
  InventoryItem,
  MobileUnitMember,
  StockLocation,
  TenantContext,
  dataSourceOptions,
  runInTenantSchema,
} from '@iwana/db';
import {
  InventoryBarcodeType,
  InventoryItemCategory,
  InventoryItemKind,
  InventoryItemStatus,
  InventoryTrackingMode,
  StockLocationStatus,
  StockLocationType,
} from '@iwana/shared';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import { CustomerSiteLocationResolver } from '../services/customer-site-location.resolver';
import { InventoryCategoryService } from '../services/inventory-category.service';
import { InventoryItemService } from '../services/inventory-item.service';
import { AuditService } from '../../audit/audit.service';
import { UnitPeopleAdapter } from '../../users/ports/unit-people.adapter';
import { MobileUnitRecordService } from '../services/mobile-unit-record.service';
import { MobileUnitService } from '../services/mobile-unit.service';
import { StockLocationService } from '../services/stock-location.service';
import { holdWhile } from './support/hold-while';
import { mobileUnitConfirmationsForTest } from './helpers/mobile-unit-confirmations.fixture';

const enabled = process.env.IWANA_DB_INTEGRATION_AVAILABLE === 'true';

const tenantId = randomUUID();
const tenant = {
  tenantId,
  schemaName: ephemeralSchemaName('tenant_inv_unique_'),
  slug: `inv-unique-${tenantId.slice(0, 8)}`,
};
const actor = { sub: randomUUID() } as never;
const categoryId = randomUUID();

(enabled ? describe : describe.skip)('colisiones de único en Inventario (DB real)', () => {
  let dataSource: DataSource;
  let items: InventoryItemService;
  let categories: InventoryCategoryService;
  let locations: StockLocationService;

  const run = <T>(fn: () => Promise<T>) => TenantContext.run(tenant as never, fn);
  const createItem = (name: string, extra: Record<string, unknown> = {}) =>
    run(() =>
      items.create(
        {
          name,
          brand: 'Marca',
          model: 'M100',
          itemKind: InventoryItemKind.CONSUMABLE,
          trackingMode: InventoryTrackingMode.CONSUMABLE,
          categoryId,
          unitOfMeasure: 'UNIT',
          ...extra,
        } as never,
        actor,
      ),
    );
  /** Un producto que otra sesión guarda y confirma mientras `operations` ya pasaron sus consultas. */
  const whileInserting = (
    row: { sku: string; barcode?: string },
    operations: Array<() => Promise<unknown>>,
  ) =>
    holdWhile(
      dataSource,
      tenant.schemaName,
      (manager) =>
        manager.insert(InventoryItem, {
          id: randomUUID(),
          tenantId,
          name: 'Producto de otra sesión',
          category: InventoryItemCategory.CONSUMABLES,
          categoryId,
          trackingMode: InventoryTrackingMode.CONSUMABLE,
          unitOfMeasure: 'UNIT',
          status: InventoryItemStatus.ACTIVE,
          barcodeType: row.barcode ? InventoryBarcodeType.CODE128 : null,
          ...row,
        } as never),
      operations,
    );

  /** Nadie guarda en la tabla hasta que todas las operaciones pasaron sus consultas o esperan. */
  const atOnce = (table: string, operations: Array<() => Promise<unknown>>) =>
    holdWhile(
      dataSource,
      tenant.schemaName,
      (manager) => manager.query(`LOCK TABLE ${table} IN SHARE MODE`),
      operations,
    );
  const settled = <T>(results: Array<PromiseSettledResult<unknown>>, pick: (value: T) => unknown) =>
    results.map((result) =>
      result.status === 'fulfilled' ? pick(result.value as T) : result.reason,
    );
  const inSchema = <T>(fn: Parameters<typeof runInTenantSchema<T>>[2]) =>
    runInTenantSchema(dataSource, tenant.schemaName, fn);

  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [AuditLog, InventoryCategory, InventoryItem, MobileUnitMember, StockLocation],
      synchronize: false,
      logging: false,
    });
    await dataSource.initialize();
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Únicos sintéticos', $2, $3, 'ACTIVE', 'unicos@example.invalid')`,
      [tenantId, tenant.slug, tenant.schemaName],
    );
    await dataSource.query(`CREATE SCHEMA "${tenant.schemaName}"`);
    const tenantDataSource = createTenantDataSource(dataSource, tenant.schemaName, tenant.slug);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }
    await runInTenantSchema(dataSource, tenant.schemaName, (qr) =>
      qr.manager.insert(InventoryCategory, {
        id: categoryId,
        tenantId,
        code: 'UNICOS',
        codePrefix: 'UNQ',
        name: 'Únicos',
      }),
    );
    categories = new InventoryCategoryService(dataSource, new EventEmitter2());
    items = new InventoryItemService(
      dataSource,
      new EventEmitter2(),
      {} as never,
      categories,
      {} as never,
    );
    locations = new StockLocationService(dataSource);
  }, 300_000);

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      await dataSource.query(`DROP SCHEMA IF EXISTS "${tenant.schemaName}" CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
      await dataSource.destroy();
    }
  });

  describe('SKU automático', () => {
    it('dos productos de igual nombre, marca y modelo quedan con el SKU y el SKU con sufijo', async () => {
      const first = await createItem('Conector');
      const second = await createItem('Conector');
      expect(second.sku).toBe(`${first.sku}-001`);
    });

    it('doce productos iguales toman sufijos seguidos, y uno liberado se vuelve a usar', async () => {
      const name = 'Tornillo galvanizado autoperforante';
      const extra = { brand: 'Marca larga', model: 'MODELO-LARGO-12345' };
      const skus: string[] = [];
      for (let index = 0; index < 12; index += 1) {
        skus.push((await createItem(name, extra)).sku);
      }
      const [base] = skus;
      expect(skus).toEqual([
        base,
        ...Array.from(
          { length: 11 },
          (_, index) => `${base}-${String(index + 1).padStart(3, '0')}`,
        ),
      ]);
      expect(Math.max(...skus.map((sku) => sku.length))).toBeLessThanOrEqual(60);

      await inSchema((qr) => qr.manager.delete(InventoryItem, { sku: `${base}-004` }));
      expect((await createItem(name, extra)).sku).toBe(`${base}-004`);
    });

    it('dos altas simultáneas tras otras cuatro toman los dos sufijos siguientes', async () => {
      const { sku } = await createItem('Abrazadera');
      for (let index = 0; index < 3; index += 1) await createItem('Abrazadera');
      const results = await atOnce('inventory_items', [
        () => createItem('Abrazadera'),
        () => createItem('Abrazadera'),
      ]);
      expect(settled<InventoryItem>(results, (item) => item.sku).sort()).toEqual([
        `${sku}-004`,
        `${sku}-005`,
      ]);
    });

    it('las altas simultáneas toman cada una su sufijo', async () => {
      const { sku } = await createItem('Grapa');
      await inSchema((qr) => qr.manager.delete(InventoryItem, { sku }));
      const results = await whileInserting({ sku }, [
        () => createItem('Grapa'),
        () => createItem('Grapa'),
      ]);
      expect(settled<InventoryItem>(results, (item) => item.sku)).toEqual(
        expect.arrayContaining([`${sku}-001`, `${sku}-002`]),
      );
    });

    it('un SKU escrito a mano que otra sesión acaba de guardar da su conflicto', async () => {
      const [result] = await whileInserting({ sku: 'MANUAL-1' }, [
        () => createItem('Manual', { sku: 'MANUAL-1' }),
      ]);
      expect(result).toMatchObject({
        reason: new ConflictException('Ya existe un producto con ese SKU.'),
      });
    });
  });

  describe('código de barras que otra sesión acaba de guardar', () => {
    const conflict = (barcode: string, sku: string) => ({
      status: 'rejected',
      reason: new ConflictException(
        `El código de barras ${barcode} ya está asignado al artículo ${sku} (Producto de otra sesión). Indica otro código o deja el campo vacío.`,
      ),
    });
    const barcodeType = InventoryBarcodeType.CODE128;

    it.each([
      ['con SKU automático', {}],
      ['con SKU escrito a mano', { sku: 'MANUAL-2' }],
    ])('al crear %s dice qué producto lo tiene', async (label, extra) => {
      const barcode = `ALTA-${label.length}`;
      const sku = `OTRO-${label.length}`;
      const [result] = await whileInserting({ sku, barcode }, [
        () => createItem(`Barras ${label}`, { barcode, barcodeType, ...extra }),
      ]);
      expect(result).toMatchObject(conflict(barcode, sku));
    });

    it('al editar dice qué producto lo tiene', async () => {
      const { id } = await createItem('Editable');
      const [result] = await whileInserting({ sku: 'OTRO-EDICION', barcode: 'EDICION' }, [
        () => run(() => items.update(id, { barcode: 'EDICION', barcodeType } as never, actor)),
      ]);
      expect(result).toMatchObject(conflict('EDICION', 'OTRO-EDICION'));
    });
  });

  describe('categorías a la vez', () => {
    const SAME_CODE = new ConflictException('Ya existe una categoría con ese código.');
    const create = (code: string, codePrefix: string) =>
      run(() => categories.create({ code, codePrefix, name: `Categoría ${code}` } as never, actor));

    it.each([
      ['código', ['MISMO', 'MISMO'], ['CA1', 'CA2'], SAME_CODE],
      [
        'prefijo',
        ['UNO', 'DOS'],
        ['CB1', 'CB1'],
        new ConflictException('Ya existe una categoría con ese prefijo de SKU.'),
      ],
    ] as const)('dos altas con el mismo %s: una entra y la otra responde 409', async (...test) => {
      const [, codes, prefixes, conflict] = test;
      const results = await atOnce('inventory_categories', [
        () => create(codes[0], prefixes[0]),
        () => create(codes[1], prefixes[1]),
      ]);
      expect(settled(results, () => 'creada')).toEqual(
        expect.arrayContaining(['creada', conflict]),
      );
    });

    it('dos ediciones al mismo código: una entra y la otra responde 409', async () => {
      const edited = [await create('EDITA_A', 'CC1'), await create('EDITA_B', 'CC2')];
      const results = await atOnce(
        'inventory_categories',
        edited.map(
          ({ id }) =>
            () =>
              run(() => categories.update(id, { code: 'EDITADA' } as never, actor)),
        ),
      );
      expect(settled(results, () => 'editada')).toEqual(
        expect.arrayContaining(['editada', SAME_CODE]),
      );
    });
  });

  describe('ubicaciones a la vez', () => {
    const create = (extra: Record<string, unknown>) =>
      run(() =>
        locations.create({
          name: 'Oficina',
          type: StockLocationType.OFFICE_STOCK,
          status: StockLocationStatus.ACTIVE,
          ...extra,
        } as never),
      );
    const site = (subscriberId: string) =>
      inSchema((qr) =>
        new CustomerSiteLocationResolver().resolveOrCreateWithManager(
          qr.manager,
          tenantId,
          subscriberId,
        ),
      );

    it('dos altas con el mismo código: una entra y la otra responde 409', async () => {
      const results = await atOnce('stock_locations', [
        () => create({ code: 'OFICINA' }),
        () => create({ code: 'OFICINA' }),
      ]);
      expect(settled(results, () => 'creada')).toEqual(
        expect.arrayContaining([
          'creada',
          new ConflictException('Ya existe una ubicación con ese código.'),
        ]),
      );
    });

    it('dos altas con código automático toman códigos seguidos', async () => {
      const results = await atOnce('stock_locations', [() => create({}), () => create({})]);
      expect(settled<StockLocation>(results, (location) => location.code).sort()).toEqual([
        'OFI-001',
        'OFI-002',
      ]);
    });

    it('el sitio de un mismo cliente se crea una vez, y el de otro toma otro código', async () => {
      const [subscriber, other] = [randomUUID(), randomUUID()];
      const [first, second, third] = settled<string>(
        await atOnce('stock_locations', [
          () => site(subscriber),
          () => site(subscriber),
          () => site(other),
        ]),
        (locationId) => locationId,
      );
      expect(second).toBe(first);
      expect(third).not.toBe(first);
      const rows = await inSchema((qr) =>
        qr.manager.findBy(StockLocation, { type: StockLocationType.CUSTOMER_SITE }),
      );
      expect(rows).toHaveLength(2);
      expect(new Set(rows.map((row) => row.code)).size).toBe(2);
    });

    it('después del sitio de cliente 999 siguen el 1000 y el 1001', async () => {
      await create({ type: StockLocationType.CUSTOMER_SITE, code: 'CLI-999' });
      const created = [await site(randomUUID()), await site(randomUUID())];
      const codes = await Promise.all(
        created.map((id) =>
          inSchema(async (qr) => (await qr.manager.findOneByOrFail(StockLocation, { id })).code),
        ),
      );
      expect(codes).toEqual(['CLI-1000', 'CLI-1001']);
    });
  });

  const mobileUnits = () =>
    new MobileUnitService(
      dataSource,
      new UnitPeopleAdapter(),
      locations,
      {} as never,
      {} as never,
      {} as never,
      mobileUnitConfirmationsForTest(),
      new MobileUnitRecordService(new UnitPeopleAdapter()),
      new AuditService(dataSource, {} as never),
    );

  it('una segunda bodega móvil activa del mismo responsable da su conflicto', async () => {
    const [{ id: leadUserId }] = (await inSchema((qr) =>
      qr.query(
        `INSERT INTO users (tenant_id, email, email_hmac, password_hash, role, status)
         VALUES ($1, 'movil@example.invalid', 'movil', 'x', 'TECHNICIAN', 'ACTIVE') RETURNING id`,
        [tenantId],
      ),
    )) as [{ id: string }];
    const units = mobileUnits();
    const mobile = () =>
      run(() =>
        units.create(
          { name: 'Móvil', leadUserId, assistantUserIds: [] },
          { userId: leadUserId, sessionJti: null, ipAddress: null, userAgent: null },
        ),
      );
    await mobile();
    await expect(mobile()).rejects.toEqual(
      new ConflictException('Una de las personas ya está en Móvil.'),
    );
  });

  it('si la comprobación previa no lo ve, el índice único de integrantes da un conflicto', async () => {
    const userId = randomUUID();
    const join = (code: string) => () =>
      inSchema((qr) =>
        qr.query(
          `WITH unit AS (
             INSERT INTO stock_locations (tenant_id, code, name, type, status, responsible_ref_id)
             VALUES ($1, $2, $2, 'MOBILE_TECHNICIAN', $4, $3) RETURNING id
           )
           INSERT INTO mobile_unit_members (tenant_id, location_id, user_id, role)
           SELECT $1, id, $3, 'ASSISTANT' FROM unit`,
          [tenantId, code, userId, StockLocationStatus.INACTIVE],
        ),
      );
    await join('MOV-901')();
    await expect(join('MOV-902')()).rejects.toMatchObject({ driverError: { code: '23505' } });
    await expect(mobileUnits().rejectTakenPeople(join('MOV-903'))).rejects.toEqual(
      new ConflictException('Una de las personas ya está en otra unidad móvil.'),
    );
    const other = new Error('otra falla');
    await expect(mobileUnits().rejectTakenPeople(() => Promise.reject(other))).rejects.toBe(other);
  });

  it('un error al crear el sitio del cliente llega como es, no como transacción abortada', async () => {
    await expect(
      runInTenantSchema(dataSource, tenant.schemaName, (qr) =>
        new CustomerSiteLocationResolver().resolveOrCreateWithManager(
          qr.manager,
          tenantId,
          randomUUID(),
          'x'.repeat(201),
        ),
      ),
    ).rejects.toMatchObject({ driverError: { code: '22001' } });
  });
});
