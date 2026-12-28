/**
 * Paridad resumen == `meta.total` del listado, con más de una página por indicador.
 *
 * Ejecutar (la base debe ser desechable):
 *   DB_NAME=test IWANA_DB_INTEGRATION_AVAILABLE=true pnpm --filter @iwana/api test:integration -- --runTestsByPath src/modules/inventory/tests/inventory-summaries.postgres.integration.spec.ts
 */
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import {
  PurchaseOrder,
  PurchaseRequest,
  PurchaseRequestLine,
  StockCount,
  StockIssue,
  StockIssueLine,
  StockLocation,
  TenantContext,
  dataSourceOptions,
  runInTenantSchema,
} from '@iwana/db';
import {
  PURCHASE_REQUEST_KPI_PRESETS,
  PurchaseOrderStatus,
  PurchaseRequestPriority,
  PurchaseRequestStatus,
  STOCK_COUNT_SUMMARY_STATUSES,
  STOCK_ISSUE_SUMMARY_STATUSES,
  StockCountStatus,
  StockIssueStatus,
  StockIssueType,
  StockLocationType,
} from '@iwana/shared';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import { CycleCountService } from '../services/cycle-count.service';
import { PurchasingQueryService } from '../services/purchasing-query.service';
import { StockIssueService } from '../services/stock-issue.service';

const enabled = process.env.IWANA_DB_INTEGRATION_AVAILABLE === 'true';
const tenantId = randomUUID();
const otherTenantId = randomUUID();
const schemaName = ephemeralSchemaName('tenant_inv_summaries_');
const slug = `inv-summaries-${tenantId.slice(0, 8)}`;

(enabled ? describe : describe.skip)('resúmenes de inventario (DB real)', () => {
  let dataSource: DataSource;

  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [
        PurchaseRequest,
        PurchaseRequestLine,
        PurchaseOrder,
        StockCount,
        StockIssue,
        StockIssueLine,
        StockLocation,
      ],
      synchronize: false,
      logging: false,
    });
    await dataSource.initialize();
    // Las migraciones de permisos exigen la empresa registrada para el schema.
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Resúmenes sintéticos', $2, $3, 'ACTIVE', 'resumenes@example.invalid')`,
      [tenantId, slug, schemaName],
    );
    await dataSource.query(`CREATE SCHEMA "${schemaName}"`);
    const tenantDataSource = createTenantDataSource(dataSource, schemaName, slug);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }

    await runInTenantSchema(dataSource, schemaName, async (qr) => {
      // 25 solicitudes por cada estado; un tenant ajeno en el mismo schema no debe contar.
      const rows = [tenantId, otherTenantId].flatMap((owner) =>
        Object.values(PurchaseRequestStatus).flatMap((status) =>
          Array.from({ length: 25 }, (_, index) => ({
            id: randomUUID(),
            tenantId: owner,
            requestNumber: `PR-${status}-${index}`,
            title: 'Solicitud sintética',
            status,
            priority:
              index % 2 === 0 ? PurchaseRequestPriority.URGENT : PurchaseRequestPriority.NORMAL,
            neededByDate: index < 22 ? '2000-01-01' : null,
            requestedByUserId: randomUUID(),
          })),
        ),
      );
      await qr.manager.insert(PurchaseRequest, rows);

      // De las convertidas, unas quedan por recibir y otras ya recibidas.
      await qr.manager.insert(
        PurchaseOrder,
        rows
          .filter((row) => row.status === PurchaseRequestStatus.CONVERTED_TO_PO)
          .map((row, index) => ({
            tenantId: row.tenantId,
            orderNumber: `PO-${index}`,
            purchaseRequestId: row.id,
            partyRefId: randomUUID(),
            status:
              index % 25 < 21 ? PurchaseOrderStatus.APPROVED : PurchaseOrderStatus.FULLY_RECEIVED,
          })),
      );

      for (const owner of [tenantId, otherTenantId]) {
        const locationId = randomUUID();
        await qr.manager.insert(StockLocation, {
          id: locationId,
          tenantId: owner,
          code: `BOD-${owner.slice(0, 8)}`,
          name: 'Bodega sintética',
          type: StockLocationType.MAIN_WAREHOUSE,
        });
        // El tenant ajeno tiene el doble: si se colara, las cifras no cuadrarían.
        await qr.manager.insert(
          StockCount,
          Object.values(StockCountStatus).flatMap((status) =>
            Array.from({ length: owner === tenantId ? 22 : 44 }, (_, index) => ({
              tenantId: owner,
              countNumber: `CNT-${status}-${index}`,
              status,
              locationId,
              createdByUserId: randomUUID(),
            })),
          ),
        );
        await qr.manager.insert(
          StockIssue,
          Object.values(StockIssueStatus).flatMap((status) =>
            Array.from({ length: 22 }, () => ({
              tenantId: owner,
              type: StockIssueType.INTERNAL_CONSUMPTION,
              status,
              sourceLocationId: locationId,
            })),
          ),
        );
      }
    });
  }, 120_000);

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      await dataSource.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
      await dataSource.destroy();
    }
  });

  const asTenant = <T>(fn: () => Promise<T>) =>
    TenantContext.run({ tenantId, schemaName } as never, fn);

  it('cada preset de compras iguala el meta.total del listado', async () => {
    const service = new PurchasingQueryService(dataSource, {} as never, {} as never, {} as never);

    await asTenant(async () => {
      const summary = await service.getRequestSummary();
      for (const kpiPreset of PURCHASE_REQUEST_KPI_PRESETS) {
        const { meta } = await service.listRequests({ kpiPreset });
        expect({ kpiPreset, total: summary[kpiPreset] }).toEqual({ kpiPreset, total: meta.total });
        expect(summary[kpiPreset]).toBeGreaterThan(20);
      }
    });
  });

  it('urgentes cuenta solo las que siguen en trámite y coincide con el listado', async () => {
    const service = new PurchasingQueryService(dataSource, {} as never, {} as never, {} as never);
    const { PENDING_APPROVAL, APPROVED, CANCELLED, REJECTED, CONVERTED_TO_PO } =
      PurchaseRequestStatus;
    const po = PurchaseOrderStatus;
    const cases: Array<[string, PurchaseRequestStatus, PurchaseOrderStatus[], boolean]> = [
      ['sin-orden', PENDING_APPROVAL, [], true],
      // Cobertura parcial: lo ordenado ya llegó, pero quedan líneas por ordenar.
      ['cobertura-parcial-recibida', APPROVED, [po.FULLY_RECEIVED], true],
      ['cancelada', CANCELLED, [], false],
      ['rechazada', REJECTED, [], false],
      ['recibida', CONVERTED_TO_PO, [po.FULLY_RECEIVED], false],
      ['cerrada', CONVERTED_TO_PO, [po.CLOSED, po.CANCELLED], false],
      ['recibida-y-borrador', CONVERTED_TO_PO, [po.FULLY_RECEIVED, po.DRAFT], false],
      ['parcial', CONVERTED_TO_PO, [po.PARTIALLY_RECEIVED], true],
      ['recibida-y-pendiente', CONVERTED_TO_PO, [po.FULLY_RECEIVED, po.APPROVED], true],
      ['borrador', CONVERTED_TO_PO, [po.DRAFT], true],
      ['orden-cancelada', CONVERTED_TO_PO, [po.CANCELLED], true],
    ];

    await asTenant(async () => {
      const before = (await service.getRequestSummary()).urgent;
      const ids = new Map<string, string>();
      await runInTenantSchema(dataSource, schemaName, async (qr) => {
        for (const [name, status, orderStatuses] of cases) {
          const id = randomUUID();
          ids.set(id, name);
          await qr.manager.insert(PurchaseRequest, {
            id,
            tenantId,
            requestNumber: `URG-${name}`,
            title: 'Solicitud sintética',
            status,
            priority: PurchaseRequestPriority.URGENT,
            requestedByUserId: randomUUID(),
          });
          for (const [index, orderStatus] of orderStatuses.entries()) {
            await qr.manager.insert(PurchaseOrder, {
              tenantId,
              orderNumber: `URG-${name}-${index}`,
              purchaseRequestId: id,
              partyRefId: randomUUID(),
              status: orderStatus,
            });
          }
          // Una orden ajena recibida sobre la misma solicitud no la saca de urgentes.
          await qr.manager.insert(PurchaseOrder, {
            tenantId: otherTenantId,
            orderNumber: `URG-AJENA-${name}`,
            purchaseRequestId: id,
            partyRefId: randomUUID(),
            status: po.FULLY_RECEIVED,
          });
        }
      });

      const { data, meta } = await service.listRequests({
        kpiPreset: 'urgent',
        priority: PurchaseRequestPriority.URGENT,
        limit: 100,
      });
      const expected = cases.filter(([, , , counted]) => counted).map(([name]) => name);
      expect((await service.getRequestSummary()).urgent).toBe(before + expected.length);
      expect(meta.total).toBe(before + expected.length);
      // Las recién creadas salen primero en el listado.
      expect(data.flatMap((row) => ids.get(row.id) ?? []).sort()).toEqual([...expected].sort());
    });
  });

  it('cada cifra de conteos iguala el meta.total del listado, con OPEN «en conteo»', async () => {
    const service = new CycleCountService(dataSource, {} as never, {} as never);

    await asTenant(async () => {
      const summary = await service.getSummary();
      expect(summary).toEqual({ COUNTING: 44, CLOSED: 22, CANCELLED: 22, total: 88 });
      for (const status of STOCK_COUNT_SUMMARY_STATUSES) {
        expect((await service.list({ status })).meta.total).toBe(summary[status]);
      }
      expect((await service.list({})).meta.total).toBe(summary.total);
    });
  });

  it('cada estado de salidas iguala el meta.total del listado', async () => {
    const service = new StockIssueService(
      dataSource,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await asTenant(async () => {
      const summary = await service.getSummary();
      for (const status of STOCK_ISSUE_SUMMARY_STATUSES) {
        const { meta } = await service.list({ status });
        expect(summary[status]).toBe(meta.total);
        expect(summary[status]).toBe(22);
      }
    });
  });
});
