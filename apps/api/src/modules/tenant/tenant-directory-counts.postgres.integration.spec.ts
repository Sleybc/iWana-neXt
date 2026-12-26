/**
 * Directorio de empresas contra PostgreSQL real: varios estados a la vez y conteo por estado con
 * la misma búsqueda que el listado.
 *
 * Ejecutar:
 *   IWANA_DB_INTEGRATION_AVAILABLE=true DB_NAME=test pnpm --filter @iwana/api exec jest \
 *     --config jest.integration.config.js tenant-directory-counts
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { dataSourceOptions, Tenant } from '@iwana/db';
import { TenantStatus } from '@iwana/shared';
import { TenantService } from './tenant.service';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const RUN = `dircnt-${randomBytes(4).toString('hex')}`;

const SEED: Partial<Record<TenantStatus, number>> = {
  [TenantStatus.ACTIVE]: 4,
  [TenantStatus.SUSPENDED]: 2,
  [TenantStatus.PROVISIONING_FAILED]: 1,
};

describeWithDb('TenantService — directorio por estados, PostgreSQL real', () => {
  let dataSource: DataSource;
  let service: TenantService;
  const ids: string[] = [];

  beforeAll(async () => {
    dataSource = await new DataSource({
      ...dataSourceOptions,
      entities: [Tenant],
      migrations: [],
      logging: false,
      extra: { ...dataSourceOptions.extra, max: 2, min: 1 },
    }).initialize();
    service = new TenantService(
      dataSource.getRepository(Tenant),
      dataSource,
      undefined as never,
      undefined as never,
      undefined as never,
      undefined as never,
      undefined as never,
    );
    // El mapeo a la respuesta resuelve ajustes y marca; aquí solo interesan las filas.
    jest
      .spyOn(service as unknown as { toResponseDto: (t: Tenant) => unknown }, 'toResponseDto')
      .mockImplementation((tenant) => ({ id: tenant.id, status: tenant.status }));

    for (const [status, count] of Object.entries(SEED)) {
      for (let i = 0; i < count; i += 1) {
        const id = randomUUID();
        ids.push(id);
        await dataSource.query(
          `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
           VALUES ($1, $2, $3, $4, $5, 'dircnt@example.invalid')`,
          [
            id,
            `Directorio ${RUN} ${status} ${i}`,
            `${RUN}-${ids.length}`,
            `tenant_${RUN.replace('-', '_')}_${ids.length}`,
            status,
          ],
        );
      }
    }
  });

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    try {
      await dataSource.query('DELETE FROM public.tenants WHERE id = ANY($1::uuid[])', [ids]);
    } finally {
      await dataSource.destroy();
    }
  });

  it('el conteo trae todos los estados y cuadra con el listado al buscar', async () => {
    const counts = await service.countByStatus(RUN);

    expect(counts.total).toBe(ids.length);
    expect((await service.findAll(100, 0, { search: RUN })).total).toBe(counts.total);
    for (const status of Object.values(TenantStatus)) {
      expect([status, counts.byStatus[status]]).toEqual([status, SEED[status] ?? 0]);
      const listed = await service.findAll(100, 0, { search: RUN, status });
      expect([status, listed.total]).toEqual([status, counts.byStatus[status]]);
    }
  });

  it('varios estados a la vez suman sus conteos, también paginando', async () => {
    const status = [TenantStatus.SUSPENDED, TenantStatus.PROVISIONING_FAILED];
    const first = await service.findAll(2, 0, { search: RUN, status });
    const second = await service.findAll(2, 2, { search: RUN, status });
    const rows = [...first.data, ...second.data];

    expect(first.total).toBe(3);
    expect(new Set(rows.map((row) => row.id)).size).toBe(3);
    expect(rows.every((row) => status.includes(row.status))).toBe(true);
  });

  it('una búsqueda sin coincidencias deja todo en cero', async () => {
    const counts = await service.countByStatus(`${RUN}-nada`);

    expect(counts.total).toBe(0);
    expect(Object.values(counts.byStatus)).toEqual(Object.values(TenantStatus).map(() => 0));
  });
});
