import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';

import {
  OLA5_KEYS,
  usersLosingAccess,
  usersLosingTemplateOnlyRoutes,
} from './adr120-ola5-pending-confirmation.mjs';

const require = createRequire(import.meta.url);

describe('db:adr120:ola5-pending — claves', () => {
  it('son exactamente las claves con techo de la migración 233', () => {
    const {
      OLA5_233_CEILINGS,
    } = require('../../packages/database/dist/migrations/tenant/233_access_crm_keys.js');
    assert.deepEqual([...OLA5_KEYS.keys].sort(), Object.keys(OLA5_233_CEILINGS).sort());
  });

  it('los techos de las claves solo-plantilla son los de la migración 233', () => {
    const {
      OLA5_233_CEILINGS,
    } = require('../../packages/database/dist/migrations/tenant/233_access_crm_keys.js');
    for (const [key, roles] of Object.entries(OLA5_KEYS.templateOnlyCeilings)) {
      assert.deepEqual([...roles].sort(), [...OLA5_233_CEILINGS[key]].sort(), key);
    }
  });

  it('cada clave «todos» con par con alcance y su par figuran en la lista', () => {
    for (const [all, scoped] of Object.entries(OLA5_KEYS.scopedEquivalents)) {
      assert.ok(OLA5_KEYS.keys.includes(all), all);
      for (const key of scoped) assert.ok(OLA5_KEYS.keys.includes(key), key);
    }
  });
});

describe('db:adr120:ola5-pending — usuarios que perderían acceso', () => {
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

describe('db:adr120:ola5-pending — rutas que solo entran por plantilla (SEC5-07)', () => {
  const ceilings = {
    'crm.expedientes.attribution.read': ['SALES', 'SUPPORT'],
    'crm.expedientes.coverage.check': ['SALES', 'TECHNICIAN'],
  };
  const row = (over) => ({ user_id: 'u1', role: 'SALES', has_template: false, held: [], ...over });

  it('marca al usuario de la categoría sin plantilla estándar y sin la clave', () => {
    assert.deepEqual(usersLosingTemplateOnlyRoutes([row({})], ceilings), [
      {
        usuario: 'u1',
        claves: ['crm.expedientes.attribution.read', 'crm.expedientes.coverage.check'],
      },
    ]);
  });

  it('no marca a quien tiene la plantilla de su categoría', () => {
    assert.deepEqual(usersLosingTemplateOnlyRoutes([row({ has_template: true })], ceilings), []);
  });

  it('descuenta las claves que el usuario ya recibe por otro perfil', () => {
    const held = ['crm.expedientes.attribution.read'];
    assert.deepEqual(usersLosingTemplateOnlyRoutes([row({ held })], ceilings), [
      { usuario: 'u1', claves: ['crm.expedientes.coverage.check'] },
    ]);
  });

  it('ignora categorías fuera del techo y a ADMIN', () => {
    const rows = [row({ role: 'ACCOUNTANT' }), row({ user_id: 'u2', role: 'ADMIN' })];
    assert.deepEqual(usersLosingTemplateOnlyRoutes(rows, ceilings), []);
  });
});
