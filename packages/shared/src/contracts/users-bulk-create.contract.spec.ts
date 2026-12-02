import { UserRole } from '../enums/user-role.enum';
import { UsersBulkCreateJobPayloadSchema } from './users-bulk-create.contract';

const payload = {
  tenantId: '5e5b437f-cdb1-4c28-b63d-2490f2c2429f',
  schemaName: 'tenant_demo',
  tenantSlug: 'demo',
  actorUserId: 'db3af63e-0912-431b-ab96-bd18ecafcc41',
  actorType: 'tenant',
  ipAddress: '10.0.0.1',
  idempotencyKey: 'lote-1',
  users: [{ email: 'fila@example.test', role: UserRole.TECHNICIAN, status: 'INACTIVE' }],
};

describe('UsersBulkCreateJobPayloadSchema (ADR-120 SEC-1)', () => {
  it('acepta el payload del API y un job anterior a ADR-120 sin actorType', () => {
    expect(UsersBulkCreateJobPayloadSchema.parse(payload)).toEqual(payload);
    const { actorType: _omitted, ...legacy } = payload;
    expect(UsersBulkCreateJobPayloadSchema.parse(legacy)).not.toHaveProperty('actorType');
  });

  it('rechaza un tipo de actor, un rol o un campo fuera del contrato', () => {
    for (const forged of [
      { ...payload, actorType: 'root' },
      { ...payload, users: [{ email: 'x@example.test', role: 'SYSTEM_ADMIN' }] },
      { ...payload, actorRole: 'ADMIN' },
      { ...payload, actorUserId: 'no-es-uuid' },
    ]) {
      expect(UsersBulkCreateJobPayloadSchema.safeParse(forged).success).toBe(false);
    }
  });
});
