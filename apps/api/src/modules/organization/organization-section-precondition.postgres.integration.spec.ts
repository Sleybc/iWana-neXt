/**
 * Edición simultánea de Organización contra PostgreSQL real (spec 2026-12-26 §15), sobre un schema
 * efímero con toda la cadena tenant. Sin PII: datos sintéticos.
 */
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { dataSourceOptions, runInTenantSchema, TenantContext } from '@iwana/db';
import {
  BusinessHoursWeekday,
  OrganizationSiteCapability,
  OrganizationSiteType,
  SECTION_CHANGED,
} from '@iwana/shared';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../packages/database/test/ephemeral-schema';
import { AuditService } from '../audit/audit.service';
import { OperatorContractProfileService } from './operator-contract-profile.service';
import { OrganizationService } from './organization.service';

const describeWithDb =
  process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true' ? describe : describe.skip;

describeWithDb('Edición simultánea de Organización (PostgreSQL real)', () => {
  const tenantId = randomUUID();
  const tenantSlug = `section-${tenantId.slice(0, 8)}`;
  const schemaName = ephemeralSchemaName('tenant_section_');
  const userId = randomUUID();
  // Acota a las conexiones de esta suite la consulta sobre quién está esperando un candado.
  const applicationName = `section-${randomUUID().slice(0, 8)}`;
  const asTenant = <T>(operation: () => Promise<T>) =>
    TenantContext.run({ tenantId, schemaName, tenantSlug }, operation);
  const emit = jest.fn().mockResolvedValue([]);
  const conflict = {
    status: 409,
    response: { code: SECTION_CHANGED, message: expect.any(String) },
  };
  const monday = {
    weekday: BusinessHoursWeekday.MONDAY,
    isOpen: true,
    opensAt: '08:00',
    closesAt: '17:00',
  };
  const saturday = {
    weekday: BusinessHoursWeekday.SATURDAY,
    isOpen: true,
    opensAt: '08:00',
    closesAt: '12:00',
  };
  const contract = {
    qualityAndCoverageUrl: null,
    customerServiceChannels: [],
    reconnectionFee: null,
    annualIncreaseCapPercent: null,
    equipmentIncidentReportChannel: null,
    otherConditions: null,
  };

  let dataSource: DataSource;
  let organization: OrganizationService;
  let profiles: OperatorContractProfileService;

  const count = async (table: string, where = 'true'): Promise<number> =>
    runInTenantSchema(dataSource, schemaName, async (qr) => {
      const rows = (await qr.query(
        `SELECT COUNT(*)::int AS total FROM ${table} WHERE ${where}`,
      )) as [{ total: number }];
      return rows[0].total;
    });
  const audits = (entityType: string) => count('audit_logs', `entity_type = '${entityType}'`);
  const statuses = (results: PromiseSettledResult<unknown>[]) =>
    results.map((result) => result.status).sort();
  const rejection = (results: PromiseSettledResult<unknown>[]) =>
    results.find((result) => result.status === 'rejected') as PromiseRejectedResult;

  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      migrations: [],
      logging: false,
      applicationName,
      extra: { ...dataSourceOptions.extra, max: 6, min: 0 },
    } as typeof dataSourceOptions);
    await dataSource.initialize();
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Sección sintética', $2, $3, 'ACTIVE', 'section@example.invalid')`,
      [tenantId, tenantSlug, schemaName],
    );
    await dataSource.query(`CREATE SCHEMA "${schemaName}"`);
    const migrations = createTenantDataSource(dataSource, schemaName, tenantSlug);
    await migrations.initialize();
    try {
      await applyTenantMigrationsInOrder(migrations);
    } finally {
      await migrations.destroy();
    }

    const audit = new AuditService(dataSource, { log: jest.fn(), logWithin: jest.fn() } as never);
    organization = new OrganizationService(
      dataSource,
      audit,
      {} as never,
      {
        emitAsync: emit,
      } as never,
    );
    profiles = new OperatorContractProfileService(dataSource, audit, {
      getOperatorIdentity: async () => ({ legalName: null, nit: null }),
    } as never);
  }, 180_000);

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      await dataSource.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
      await dataSource.destroy();
    }
  }, 30_000);

  it('dos primeros guardados del horario de empresa: uno gana y el otro recibe 409', async () => {
    // Las migraciones siembran un horario; el primer guardado real parte de la tabla vacía.
    await runInTenantSchema(dataSource, schemaName, (qr) =>
      qr.query('DELETE FROM organization_company_business_hours'),
    );
    const save = () =>
      asTenant(() =>
        organization.replaceCompanyHours({
          businessHours: [monday, saturday],
          expectedBusinessHours: [],
        }),
      );

    const results = await Promise.allSettled([save(), save()]);

    expect(statuses(results)).toEqual(['fulfilled', 'rejected']);
    expect(rejection(results).reason).toMatchObject(conflict);
    expect(await count('organization_company_business_hours')).toBe(2);
    expect(await audits('organization_company_business_hours')).toBe(1);
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it('ida y vuelta: lo que devuelve el GET se acepta como cargado; uno viejo no escribe', async () => {
    const loaded = await asTenant(() => organization.getCompanyHours());
    expect(loaded[0]?.opensAt).toBe('08:00:00');
    await asTenant(() =>
      organization.replaceCompanyHours({
        businessHours: [monday],
        expectedBusinessHours: loaded,
      }),
    );
    emit.mockClear();
    const audited = await audits('organization_company_business_hours');

    await expect(
      asTenant(() =>
        organization.replaceCompanyHours({
          businessHours: [saturday],
          expectedBusinessHours: loaded,
        }),
      ),
    ).rejects.toMatchObject(conflict);

    expect(await count('organization_company_business_hours')).toBe(1);
    expect(await audits('organization_company_business_hours')).toBe(audited);
    expect(emit).not.toHaveBeenCalled();
  });

  it('datos del operador: primer guardado simultáneo y versión posterior', async () => {
    const save = (expectedUpdatedAt: string | null) =>
      asTenant(() => profiles.update({ ...contract, expectedUpdatedAt }, { userId }));

    const results = await Promise.allSettled([save(null), save(null)]);

    expect(statuses(results)).toEqual(['fulfilled', 'rejected']);
    expect(rejection(results).reason).toMatchObject(conflict);
    expect(await audits('operator_contract_profile')).toBe(1);

    const { profile } = await asTenant(() => profiles.get());
    await expect(save(profile.updatedAt)).resolves.toBeDefined();
    await expect(save(profile.updatedAt)).rejects.toMatchObject(conflict);
    expect(await audits('operator_contract_profile')).toBe(2);
  });

  describe('sede', () => {
    let siteId: string;
    const load = () => asTenant(() => organization.findOne(siteId));

    beforeAll(async () => {
      const site = await asTenant(() =>
        organization.create({
          name: 'Sede sintética',
          siteType: OrganizationSiteType.OFFICE,
          latitude: 4.5,
          longitude: -74.1,
          contactName: 'Contacto sintético',
          contactPhone: '6010000000',
        }),
      );
      siteId = site.id;
    });

    const patch = (changes: object, loadedAt: Date) =>
      asTenant(() =>
        organization.update(siteId, { ...changes, expectedUpdatedAt: loadedAt.toISOString() }),
      );

    it('dos guardados simultáneos sobre la misma versión: uno gana y el otro 409', async () => {
      const { updatedAt } = await load();
      const audited = await audits('organization_site');

      const results = await Promise.allSettled([
        patch({ name: 'Sede A' }, updatedAt),
        patch({ name: 'Sede B' }, updatedAt),
      ]);

      expect(statuses(results)).toEqual(['fulfilled', 'rejected']);
      expect(rejection(results).reason).toMatchObject(conflict);
      expect(await audits('organization_site')).toBe(audited + 1);
    });

    it('cambiar solo capacidades renueva updatedAt; horario no', async () => {
      const before = await load();

      const withCapability = await patch(
        { capabilities: [OrganizationSiteCapability.NOC] },
        before.updatedAt,
      );
      expect(withCapability.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime());
      await expect(patch({ name: 'Sede C' }, before.updatedAt)).rejects.toMatchObject(conflict);

      await asTenant(async () =>
        organization.replaceBusinessHours(siteId, {
          businessHours: [monday],
          expectedBusinessHours: (await organization.findOne(siteId)).businessHoursResolved,
        }),
      );
      expect((await load()).updatedAt).toEqual(withCapability.updatedAt);
    });

    describe('horario heredado de la empresa', () => {
      const companyHours = () => asTenant(() => organization.getCompanyHours());
      const saveCompany = async (businessHours: (typeof monday)[]) => {
        const expectedBusinessHours = await companyHours();
        return asTenant(() =>
          organization.replaceCompanyHours({ businessHours, expectedBusinessHours }),
        );
      };
      const saveSite = (expectedBusinessHours: Awaited<ReturnType<typeof companyHours>>) =>
        asTenant(() =>
          organization.replaceBusinessHours(siteId, {
            businessHours: [saturday],
            expectedBusinessHours,
          }),
        );

      beforeEach(async () => {
        await asTenant(() => organization.clearSiteOverride(siteId));
        await saveCompany([monday]);
      });

      it('si la empresa cambió, 409 y la sede sigue heredando', async () => {
        const loaded = (await load()).businessHoursResolved;
        await saveCompany([monday, saturday]);

        await expect(saveSite(loaded)).rejects.toMatchObject(conflict);

        expect((await load()).businessHoursMode).toBe('BASE');
      });

      it('con horario propio, un cambio de la empresa no da conflicto', async () => {
        await saveSite((await load()).businessHoursResolved);
        const loaded = (await load()).businessHoursResolved;
        await saveCompany([monday, saturday]);

        await expect(saveSite(loaded)).resolves.toBeDefined();
      });

      it('si otra persona le creó horario propio, 409', async () => {
        const loaded = (await load()).businessHoursResolved;
        await saveSite(loaded);

        await expect(saveSite(loaded)).rejects.toMatchObject(conflict);
      });

      it('volver al horario de la empresa espera al guardado en curso de la sede', async () => {
        const loaded = (await load()).businessHoursResolved;
        const audit = (organization as unknown as { auditService: AuditService }).auditService;
        const log = audit.log.bind(audit);
        let cleared: Promise<unknown> | undefined;
        // El guardado ya escribió y aún no confirma: ahí llega la vuelta al horario de la empresa.
        const spy = jest.spyOn(audit, 'log').mockImplementationOnce(async (entry) => {
          let settled = false;
          cleared = asTenant(() => organization.clearSiteOverride(siteId)).finally(
            () => (settled = true),
          );
          let waiting = false;
          while (!settled && !waiting) {
            const rows = (await dataSource.query(
              `SELECT 1 FROM pg_locks l JOIN pg_stat_activity a USING (pid)
                WHERE l.locktype = 'advisory' AND NOT l.granted AND a.application_name = $1`,
              [applicationName],
            )) as unknown[];
            waiting = rows.length > 0;
          }
          return log(entry);
        });

        try {
          await saveSite(loaded);
          await cleared;
        } finally {
          spy.mockRestore();
        }

        // Llegó después: la sede termina heredando, no con el horario que se estaba guardando.
        expect((await load()).businessHoursMode).toBe('BASE');
      });

      it('guardar la sede y la empresa a la vez no se interbloquea', async () => {
        for (let round = 0; round < 6; round += 1) {
          await asTenant(() => organization.clearSiteOverride(siteId));
          const loaded = (await load()).businessHoursResolved;

          const [site, company] = await Promise.allSettled([
            saveSite(loaded),
            saveCompany(round % 2 === 0 ? [monday, saturday] : [monday]),
          ]);

          // La empresa siempre guarda; la sede gana o, si llegó después, recibe el conflicto.
          expect(company.status).toBe('fulfilled');
          if (site.status === 'rejected') expect(site.reason).toMatchObject(conflict);
        }
      });
    });

    it('dos primeros horarios propios simultáneos: uno gana y el otro 409', async () => {
      await asTenant(() => organization.clearSiteOverride(siteId));
      const { businessHoursResolved: inherited } = await load();
      // El propio difiere del heredado: el segundo ya no ve la semana que cargó.
      const save = () =>
        asTenant(() =>
          organization.replaceBusinessHours(siteId, {
            businessHours: [{ ...saturday, closesAt: '11:00' }],
            expectedBusinessHours: inherited,
          }),
        );

      const results = await Promise.allSettled([save(), save()]);

      expect(statuses(results)).toEqual(['fulfilled', 'rejected']);
      expect(rejection(results).reason).toMatchObject(conflict);
      expect((await load()).businessHours).toHaveLength(1);
    });
  });
});
