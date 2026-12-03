import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';

import { OLA4_KEYS, usersLosingAccess } from './adr120-ola4-pending-confirmation.mjs';

const require = createRequire(import.meta.url);

describe('db:adr120:ola4-pending — claves', () => {
  it('son exactamente las claves con techo de la migración 232', () => {
    const {
      OLA4_232_CEILINGS,
    } = require('../../packages/database/dist/migrations/tenant/232_access_tasks_assurance_keys.js');
    assert.deepEqual([...OLA4_KEYS.keys].sort(), Object.keys(OLA4_232_CEILINGS).sort());
  });

  it('cada clave «todos» con par con alcance y su par figuran en la lista', () => {
    for (const [all, scoped] of Object.entries(OLA4_KEYS.scopedEquivalents)) {
      assert.ok(OLA4_KEYS.keys.includes(all), all);
      for (const key of scoped) assert.ok(OLA4_KEYS.keys.includes(key), key);
    }
  });
});

describe('db:adr120:ola4-pending — usuarios que perderían acceso', () => {
  const equivalents = { 'operations.tasks.read': ['operations.tasks.read_assigned'] };

  it('marca la clave «todos» suspendida sin su equivalente con alcance', () => {
    const rows = [
      { user_id: 'u1', permission_key: 'operations.tasks.read', suspended: true },
      { user_id: 'u1', permission_key: 'settings.read', suspended: false },
    ];
    assert.deepEqual(usersLosingAccess(rows, equivalents), [
      { usuario: 'u1', claves: ['operations.tasks.read'] },
    ]);
  });

  it('no marca al usuario que conserva la clave con alcance sin suspender', () => {
    const rows = [
      { user_id: 'u1', permission_key: 'operations.tasks.read', suspended: true },
      { user_id: 'u1', permission_key: 'operations.tasks.read_assigned', suspended: false },
    ];
    assert.deepEqual(usersLosingAccess(rows, equivalents), []);
  });

  it('marca al usuario cuya clave con alcance también está suspendida', () => {
    const rows = [
      { user_id: 'u1', permission_key: 'operations.tasks.read', suspended: true },
      { user_id: 'u1', permission_key: 'operations.tasks.read_assigned', suspended: true },
    ];
    assert.equal(usersLosingAccess(rows, equivalents).length, 1);
  });

  it('una clave suspendida sin par con alcance no cuenta', () => {
    const rows = [
      { user_id: 'u1', permission_key: 'operations.execution_orders.supervise', suspended: true },
    ];
    assert.deepEqual(usersLosingAccess(rows, equivalents), []);
  });
});
