import { AccessPermissionKey, AuditAction, UserRole } from '@iwana/shared';
import { TenantContext } from '@iwana/db';
import * as IwanaDatabase from '@iwana/db';
import { MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES } from '../../access-control/access-control.constants';
import { portalSearchPermissionKeys } from '../../search/ports/portal-search-provider.port';
import { SubscribersPortalSearchProvider } from './subscribers-portal-search.provider';
import { OpportunitiesPortalSearchProvider } from './opportunities-portal-search.provider';

const config = { getOrThrow: () => 'ab'.repeat(32), get: () => undefined };
const privacy = { partyIdsWithActiveMark: () => Promise.resolve([]) } as never;

function harness(rows: Array<Record<string, unknown>> = []) {
  const params: unknown[][] = [];
  const queryRunner = {
    query: jest.fn((statement: string, bound?: unknown[]) => {
      if (/FROM expediente_records/u.test(statement)) {
        params.push(bound ?? []);
        return Promise.resolve(rows);
      }
      return Promise.resolve([]);
    }),
    manager: { tag: 'manager' },
  };
  return { params, queryRunner, dataSource: {} as never };
}

describe('OpportunitiesPortalSearchProvider — documento exacto (D-8bis, RF-ACC-33)', () => {
  const audit = { logWithin: jest.fn().mockResolvedValue(undefined) };
  const monitor = { lookup: jest.fn().mockResolvedValue(undefined) };
  const execution = (permissions: AccessPermissionKey[]) =>
    ({
      query: {
        normalized: '1000000001',
        text: null,
        identifiers: new Map([['document', '1000000001']]),
        kind: 'document',
        personal: true,
      },
      actor: { userId: 'actor-1', role: UserRole.AUDITOR, permissions: new Set(permissions) },
      limit: 10,
      budgetMs: 1_000,
    }) as never;
  let run: ReturnType<typeof harness>;

  const provider = (withAudit = true) =>
    new OpportunitiesPortalSearchProvider(
      run.dataSource,
      config as never,
      privacy,
      withAudit ? (audit as never) : undefined,
      monitor as never,
    );
  const search = (permissions: AccessPermissionKey[], withAudit = true) =>
    TenantContext.run({ tenantId: 't-1', schemaName: 't_1', tenantSlug: 't' }, () =>
      provider(withAudit).search(execution(permissions)),
    );

  beforeEach(() => {
    jest.clearAllMocks();
    run = harness();
    jest
      .spyOn(IwanaDatabase, 'runInTenantSchema')
      .mockImplementation((_ds, _schema, callback) => callback(run.queryRunner as never));
  });
  afterEach(() => jest.restoreAllMocks());

  it('con lookup compara el documento, audita sin resultados y suma al aviso', async () => {
    await search([
      AccessPermissionKey.CRM_EXPEDIENTES_LIST,
      AccessPermissionKey.CRM_SUBSCRIBERS_LOOKUP,
    ]);
    expect((run.params[0]?.[2] as string[]).length).toBeGreaterThan(0);
    expect(audit.logWithin).toHaveBeenCalledTimes(1);
    const [entry, manager] = audit.logWithin.mock.calls[0]!;
    expect(manager).toBe(run.queryRunner.manager);
    expect(entry).toMatchObject({
      action: AuditAction.LIST_ACCESS,
      entityType: 'SubscriberLookup',
      userId: 'actor-1',
      newValue: {
        surface: 'portal.search',
        identifierKinds: ['documentNumber'],
        resultCount: 0,
        expedienteIds: [],
      },
    });
    expect(JSON.stringify(entry)).not.toContain('1000000001');
    expect(monitor.lookup).toHaveBeenCalledWith('actor-1');
  });

  it('con lookup registra los ids de las coincidencias', async () => {
    run = harness([
      {
        id: 'exp-1',
        full_name: 'Ana',
        status: 'PRECALIFICADO',
        channel: 'OTRO',
        municipality: null,
        created_at: new Date(0),
        anonymized_at: null,
        blocked: false,
        matched_by: 'document',
        total: '1',
      },
    ]);
    const result = await search([
      AccessPermissionKey.CRM_EXPEDIENTES_LIST,
      AccessPermissionKey.CRM_SUBSCRIBERS_LOOKUP,
    ]);
    expect(result.items).toHaveLength(1);
    expect(audit.logWithin.mock.calls[0]?.[0]).toMatchObject({
      newValue: { resultCount: 1, expedienteIds: ['exp-1'] },
    });
  });

  it('sin lookup no compara el documento, no audita ni suma al aviso', async () => {
    const result = await search([AccessPermissionKey.CRM_EXPEDIENTES_LIST]);
    expect(run.params[0]?.[2]).toEqual([]);
    expect(result.items).toEqual([]);
    expect(audit.logWithin).not.toHaveBeenCalled();
    expect(monitor.lookup).not.toHaveBeenCalled();
  });

  it('con lookup y sin auditoría falla cerrado', async () => {
    await expect(
      search(
        [AccessPermissionKey.CRM_EXPEDIENTES_LIST, AccessPermissionKey.CRM_SUBSCRIBERS_LOOKUP],
        false,
      ),
    ).rejects.toThrow(/sin auditoría/u);
  });

  it('AUDITOR conserva el documento de expedientes pero no la búsqueda de suscriptores', () => {
    const auditor = new Set(
      MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.find(
        (template) => template.baseRoleConstraint === UserRole.AUDITOR,
      )?.permissionKeys,
    );
    const opportunities = new OpportunitiesPortalSearchProvider(
      {} as never,
      config as never,
      {} as never,
    );
    const subscribers = new SubscribersPortalSearchProvider(
      {} as never,
      config as never,
      {} as never,
    );
    expect(portalSearchPermissionKeys(opportunities).some((key) => auditor.has(key))).toBe(true);
    expect(auditor.has(AccessPermissionKey.CRM_SUBSCRIBERS_LOOKUP)).toBe(true);
    // El grupo de suscriptores exige `list`, y la búsqueda exacta de la ola 1 también.
    expect(portalSearchPermissionKeys(subscribers).some((key) => auditor.has(key))).toBe(false);
    expect(auditor.has(AccessPermissionKey.CRM_SUBSCRIBERS_LIST)).toBe(false);
  });
});
