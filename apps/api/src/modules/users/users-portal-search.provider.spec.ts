import { AccessPermissionKey, UserRole, UserStatus } from '@iwana/shared';
import type { PortalSearchExecution } from '../search/ports/portal-search-provider.port';
import { UsersPortalSearchProvider } from './users-portal-search.provider';

const mockRunInTenantSchema = jest.fn();

jest.mock('@iwana/db', () => ({
  ...(jest.requireActual('@iwana/db') as Record<string, unknown>),
  runInTenantSchema: (...args: unknown[]) => mockRunInTenantSchema(...args),
  TenantContext: {
    getOrThrow: () => ({ tenantId: 'ten-1', schemaName: 'tenant_test', tenantSlug: 'test' }),
  },
}));

const config = {
  getOrThrow: (key: string) => {
    if (key === 'MFA_ENCRYPTION_KEY' || key === 'PII_HASH_KEY') return 'ab'.repeat(32);
    throw new Error(`Configuración de prueba no reconocida: ${key}`);
  },
  get: () => undefined,
};

const execution = (permissions: AccessPermissionKey[]): PortalSearchExecution => ({
  query: {
    normalized: 'ana',
    text: 'ana',
    identifiers: new Map(),
    kind: 'TEXT',
    personal: false,
  } as unknown as PortalSearchExecution['query'],
  actor: { userId: 'usr-1', role: UserRole.ADMIN, permissions: new Set(permissions) },
  limit: 10,
  budgetMs: 500,
});

describe('UsersPortalSearchProvider · D-3 (ADR-120 ola 7)', () => {
  const provider = new UsersPortalSearchProvider({} as never, config as never);

  beforeEach(() => {
    mockRunInTenantSchema.mockReset();
    mockRunInTenantSchema.mockImplementation(
      async (_ds: unknown, _schema: string, cb: (qr: { query: jest.Mock }) => Promise<unknown>) =>
        cb({
          query: jest.fn().mockImplementation(async (sql: string) =>
            sql.includes('statement_timeout')
              ? []
              : [
                  {
                    id: 'usr-2',
                    first_name: 'Ana',
                    last_name: 'Prueba',
                    role: UserRole.SUPPORT,
                    status: UserStatus.ACTIVE,
                    matched_by: null,
                    total: '1',
                  },
                ],
          ),
        }),
    );
  });

  it('sin users.security.read no entrega la categoría del usuario', async () => {
    const { items } = await provider.search(execution([AccessPermissionKey.USERS_READ]));

    expect(items).toHaveLength(1);
    expect(items[0]).not.toHaveProperty('role');
    expect(items[0]).toMatchObject({ type: 'user', id: 'usr-2', status: UserStatus.ACTIVE });
  });

  it('con users.security.read entrega la categoría', async () => {
    const { items } = await provider.search(
      execution([AccessPermissionKey.USERS_READ, AccessPermissionKey.USERS_SECURITY_READ]),
    );

    expect(items[0]).toMatchObject({ role: UserRole.SUPPORT });
  });
});
