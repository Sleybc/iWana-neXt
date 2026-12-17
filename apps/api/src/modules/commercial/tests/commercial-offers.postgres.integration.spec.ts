// Adopción de flujos, ola 3 (Comercial) contra PostgreSQL real: filtro de estado de combos y
// promociones, «Ofertas en riesgo» del resumen contra las listas, vencimiento nulo y planes
// inactivos frente al puerto de lectura que usa CRM.
import { randomUUID } from 'node:crypto';
import { NotFoundException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DataSource } from 'typeorm';
import { dataSourceOptions, runInTenantSchema, TenantContext } from '@iwana/db';
import { CatalogItemType, VatConcept } from '@iwana/shared';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import { CatalogBundle } from '../entities/catalog-bundle.entity';
import { CatalogBundleItem } from '../entities/catalog-bundle-item.entity';
import { CatalogItem } from '../entities/catalog-item.entity';
import { CatalogPriceHistory } from '../entities/catalog-price-history.entity';
import { CatalogPromotion } from '../entities/catalog-promotion.entity';
import { PlanDetail } from '../entities/plan-detail.entity';
import { ProductDetail } from '../entities/product-detail.entity';
import { ServiceDetail } from '../entities/service-detail.entity';
import { CommercialCatalogReadAdapter } from '../ports/commercial-catalog-read.adapter';
import { BundleService } from '../services/bundle.service';
import { CatalogService } from '../services/catalog.service';
import { CommercialDashboardService } from '../services/commercial-dashboard.service';
import { PromotionService } from '../services/promotion.service';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const databaseName = dataSourceOptions.database;
const safeDatabaseName =
  typeof databaseName === 'string' && /^(test|iwana_it_[a-z0-9_]+)$/u.test(databaseName);
const describeWithDb = dbAvailable && safeDatabaseName ? describe : describe.skip;

const DAY = 24 * 60 * 60 * 1000;
const at = (days: number) => new Date(Date.now() + days * DAY);

describeWithDb('Comercial · ofertas y planes inactivos con PostgreSQL real', () => {
  let dataSource: DataSource;
  let bundles: BundleService;
  let promotions: PromotionService;
  let catalog: CatalogService;
  let dashboard: CommercialDashboardService;
  let reader: CommercialCatalogReadAdapter;
  const tenantId = randomUUID();
  const schemaName = ephemeralSchemaName('tenant_offers_it_');
  const context = { tenantId, schemaName, tenantSlug: `offers-it-${tenantId.slice(0, 8)}` };
  const run = <T>(fn: () => Promise<T>) => TenantContext.run(context, fn);
  const sql = (text: string, params: unknown[]) =>
    runInTenantSchema(dataSource, schemaName, (qr) => qr.query(text, params));

  const bundleIds: Record<string, string> = {};
  const promoIds: Record<string, string> = {};

  async function insertBundle(
    key: string,
    validTo: Date | null,
    isActive = true,
    validFrom: Date = at(-10),
  ) {
    const id = randomUUID();
    bundleIds[key] = id;
    await sql(
      `INSERT INTO catalog_bundles (id, tenant_id, name, discount_type, discount_value, valid_from, valid_to, is_active)
       VALUES ($1, $2, $3, 'PERCENTAGE', '10', $4, $5, $6)`,
      [id, tenantId, `Combo ${key}`, validFrom, validTo, isActive],
    );
  }

  async function insertPromotion(
    key: string,
    input: {
      validFrom?: Date;
      validTo: Date;
      isActive?: boolean;
      maxUses?: number | null;
      currentUses?: number;
    },
  ) {
    const id = randomUUID();
    promoIds[key] = id;
    await sql(
      `INSERT INTO catalog_promotions (id, tenant_id, name, code, discount_type, discount_value, applies_to,
                                       max_uses, current_uses, valid_from, valid_to, is_active, created_by)
       VALUES ($1, $2, $3, $4, 'PERCENTAGE', '10', 'ALL', $5, $6, $7, $8, $9, $10)`,
      [
        id,
        tenantId,
        `Promo ${key}`,
        `COD-${key}`.toUpperCase(),
        input.maxUses ?? null,
        input.currentUses ?? 0,
        input.validFrom ?? at(-10),
        input.validTo,
        input.isActive ?? true,
        randomUUID(),
      ],
    );
  }

  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [
        CatalogItem,
        PlanDetail,
        ProductDetail,
        ServiceDetail,
        CatalogPriceHistory,
        CatalogBundle,
        CatalogBundleItem,
        CatalogPromotion,
      ],
      migrations: [],
      logging: false,
      extra: { ...dataSourceOptions.extra, max: 3, min: 1 },
    });
    await dataSource.initialize();
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, $2, $3, $4, 'ACTIVE', $5)`,
      [
        tenantId,
        'Ofertas sintéticas',
        context.tenantSlug,
        schemaName,
        'ofertas-it@example.invalid',
      ],
    );
    await dataSource.query(`CREATE SCHEMA "${schemaName}"`);
    const tenantDataSource = createTenantDataSource(dataSource, schemaName, context.tenantSlug);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }
    const emitter = new EventEmitter2();
    bundles = new BundleService(dataSource, emitter);
    promotions = new PromotionService(dataSource, emitter);
    catalog = new CatalogService(dataSource, emitter, {
      countActiveByPlanIds: async (ids) => new Map(ids.map((id) => [id, 0])),
    });
    dashboard = new CommercialDashboardService(dataSource, {
      hasActiveCoverage: async () => true,
      resolve: jest.fn(),
    } as never);
    reader = new CommercialCatalogReadAdapter(dataSource);

    await insertBundle('riesgo', at(3));
    await insertBundle('riesgo2', at(5));
    await insertBundle('inactivo', at(3), false);
    await insertBundle('lejano', at(30));
    await insertBundle('sinfin', null);
    await insertBundle('vencido', at(-1));
    await insertBundle('programado', at(3), true, at(1));
    await insertPromotion('porvencer', { validTo: at(3) });
    await insertPromotion('cupo9de10', { validTo: at(60), maxUses: 10, currentUses: 9 });
    await insertPromotion('cupo8de10', { validTo: at(60), maxUses: 10, currentUses: 8 });
    await insertPromotion('holgada', { validTo: at(60), maxUses: 100, currentUses: 10 });
    await insertPromotion('inactiva', { validTo: at(3), isActive: false });
    await insertPromotion('futura', { validFrom: at(1), validTo: at(3) });
    await insertPromotion('agotada', { validTo: at(3), maxUses: 5, currentUses: 5 });
    await insertPromotion('quedan2', { validTo: at(60), maxUses: 100, currentUses: 98 });
  }, 180_000);

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    try {
      await dataSource.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
    } finally {
      await dataSource.destroy();
    }
  });

  it('«Ofertas en riesgo» del resumen es la suma de los totales de las listas por vencer', async () => {
    const summary = await run(() => dashboard.getSummary({ canReadOffers: true }));
    const expiringBundles = await run(() =>
      bundles.findAll({ offerStatus: 'expiring', limit: 100 }),
    );
    const expiringPromos = await run(() =>
      promotions.findAll({ offerStatus: 'expiring', limit: 100 }),
    );

    expect(expiringBundles.data.map((row) => row.name).sort()).toEqual([
      'Combo riesgo',
      'Combo riesgo2',
    ]);
    expect(expiringPromos.data.map((row) => row.name).sort()).toEqual(
      ['Promo cupo8de10', 'Promo cupo9de10', 'Promo porvencer', 'Promo quedan2'].sort(),
    );
    expect(summary.offersAtRiskCount).toBe(expiringBundles.meta.total + expiringPromos.meta.total);
    // «Combo programado» y «Promo futura» (aún no inician) no cuentan en ninguna de las dos.
    expect(summary.offersAtRiskCount).toBe(6);
    // Reparto por tipo: 2 combos y 1 promoción por vencer; el total es su suma.
    expect(summary.bundlesExpiringSoonCount).toBe(2);
    expect(summary.promotionsExpiringSoonCount).toBe(1);
    expect(summary.offersExpiringSoonCount).toBe(3);
    expect(summary.offersNearUseLimitCount).toBe(3);
  });

  it('combos: activos por defecto, inactivos y todos, con total y cursor', async () => {
    const byDefault = await run(() => bundles.findAll({ limit: 100 }));
    const active = await run(() => bundles.findAll({ limit: 100, status: 'active' }));
    const inactive = await run(() => bundles.findAll({ limit: 100, status: 'inactive' }));
    const all = await run(() => bundles.findAll({ limit: 100, status: 'all' }));

    expect(byDefault).toEqual(active);
    expect(byDefault.meta.total).toBe(6);
    expect(inactive.data.map((row) => row.name)).toEqual(['Combo inactivo']);
    expect(all.meta.total).toBe(7);

    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await run(() =>
        bundles.findAll({ limit: 2, status: 'all', ...(cursor ? { cursor } : {}) }),
      );
      expect(page.meta.total).toBe(7);
      seen.push(...page.data.map((row) => row.id));
      cursor = page.meta.nextCursor ?? undefined;
    } while (cursor);
    expect(new Set(seen).size).toBe(7);
    expect(seen).toHaveLength(7);
  });

  it('promociones: activas por defecto, inactivas y todas; expiring con inactive no devuelve filas', async () => {
    const byDefault = await run(() => promotions.findAll({ limit: 100 }));
    const inactive = await run(() => promotions.findAll({ limit: 100, status: 'inactive' }));
    const all = await run(() => promotions.findAll({ limit: 100, status: 'all' }));
    const inactiveExpiring = await run(() =>
      promotions.findAll({ limit: 100, status: 'inactive', offerStatus: 'expiring' }),
    );
    const allExpiring = await run(() =>
      promotions.findAll({ limit: 100, status: 'all', offerStatus: 'expiring' }),
    );

    expect(byDefault.meta.total).toBe(7);
    expect(inactive.data.map((row) => row.name)).toEqual(['Promo inactiva']);
    expect(all.meta.total).toBe(8);
    expect(inactiveExpiring.meta.total).toBe(0);
    expect(allExpiring.meta.total).toBe(4);
  });

  it('combo: validTo null lo deja sin vencimiento y desactivar y activar no inventa fecha', async () => {
    const id = bundleIds['lejano']!;
    const withEnd = await run(() => bundles.update(id, { validTo: at(45).toISOString() }));
    expect(withEnd.validTo).not.toBeNull();

    const cleared = await run(() => bundles.update(id, { validTo: null }));
    expect(cleared.validTo).toBeNull();

    await run(() => bundles.deactivate(id));
    const reactivated = await run(() => bundles.update(id, { isActive: true }));
    expect(reactivated.isActive).toBe(true);
    expect(reactivated.validTo).toBeNull();
    const stored = await sql('SELECT valid_to FROM catalog_bundles WHERE id = $1', [id]);
    expect(stored[0].valid_to).toBeNull();
  });

  it('promoción: desactivar conserva su fin de vigencia y activar la deja igual', async () => {
    const id = promoIds['holgada']!;
    const before = await sql('SELECT valid_to FROM catalog_promotions WHERE id = $1', [id]);

    await run(() => promotions.deactivate(id));
    await run(() => promotions.update(id, { isActive: true }));

    const after = await sql('SELECT valid_to, is_active FROM catalog_promotions WHERE id = $1', [
      id,
    ]);
    expect(after[0].valid_to).toEqual(before[0].valid_to);
    expect(after[0].is_active).toBe(true);
  });

  it('plan inactivo: el puerto de CRM no lo ofrece ni arma copia, pero sigue legible por id', async () => {
    const plan = await run(() =>
      catalog.create({
        type: CatalogItemType.PLAN,
        name: 'Plan que se apaga',
        vatConcept: VatConcept.INTERNET_ACCESS,
        downloadSpeedMbps: 100,
        uploadSpeedMbps: 50,
        technology: 'FTTH',
      } as never),
    );
    expect(await run(() => reader.getPlanById('x', 'x', plan.id))).not.toBeNull();

    await run(() => catalog.update(plan.id, { isActive: false } as never));

    // Contratos nuevos (alta, cambio de plan, oportunidad): no entra.
    expect(await run(() => reader.getPlanById('x', 'x', plan.id))).toBeNull();
    await expect(run(() => reader.createSnapshot('x', 'x', plan.id))).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect((await run(() => reader.getActivePlans('x', 'x'))).map((row) => row.id)).not.toContain(
      plan.id,
    );
    // Rótulos y tratamiento fiscal de contratos que ya lo tienen siguen resolviendo.
    const lookup = await run(() => reader.getPlansByIds('x', 'x', [plan.id]));
    expect(lookup.get(plan.id)).toMatchObject({ name: 'Plan que se apaga', active: false });
    const vat = await run(() => reader.getItemVatTreatments('x', 'x', [plan.id]));
    expect(vat.map((row) => row.itemId)).toEqual([plan.id]);
    // El listado del catálogo lo sigue mostrando, con su conteo.
    const listed = await run(() =>
      catalog.findAll({ type: CatalogItemType.PLAN, limit: 20 } as never),
    );
    expect(listed.data.find((row) => row.id === plan.id)).toMatchObject({
      isActive: false,
      activeContractsCount: 0,
    });
  });

  it('lectura de un contrato existente: ve el plan inactivo y el borrado, no el de otra empresa', async () => {
    const plan = await run(() =>
      catalog.create({
        type: CatalogItemType.PLAN,
        name: 'Plan de contrato existente',
        vatConcept: VatConcept.INTERNET_ACCESS,
        downloadSpeedMbps: 200,
        uploadSpeedMbps: 100,
        technology: 'FTTH',
      } as never),
    );
    const existing = (id: string, ctx = context) =>
      TenantContext.run(ctx, () => reader.getPlanForExistingContract('x', 'x', id));

    await run(() => catalog.update(plan.id, { isActive: false } as never));
    expect(await run(() => reader.getPlanById('x', 'x', plan.id))).toBeNull();
    expect(await existing(plan.id)).toMatchObject({
      id: plan.id,
      isActive: false,
      vatConcept: VatConcept.INTERNET_ACCESS,
      downloadSpeedMbps: 200,
      uploadSpeedMbps: 100,
    });

    await run(() => catalog.remove(plan.id));
    expect(await run(() => reader.getPlanById('x', 'x', plan.id))).toBeNull();
    expect(await existing(plan.id)).toMatchObject({
      id: plan.id,
      vatConcept: VatConcept.INTERNET_ACCESS,
    });

    // Otra empresa (mismo schema, otro tenant) y un identificador heredado que no es UUID: null.
    expect(await existing(plan.id, { ...context, tenantId: randomUUID() })).toBeNull();
    expect(await existing('plan-heredado')).toBeNull();
  });
});
