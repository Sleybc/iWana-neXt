import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';

import { usersLosingTemplateOnlyRoutes } from './adr120-ola5-pending-confirmation.mjs';
import { randomUUID } from 'node:crypto';

import { createDbClient, loadEnv } from './adr120-ola2-pending-confirmation.mjs';
import {
  DOCUMENT_SEARCH_SQL,
  OLA7_KEYS,
  usersLosingDocumentSearch,
} from './adr120-ola7-pending-confirmation.mjs';

const require = createRequire(import.meta.url);
const {
  ACCESS_OLA7_235_REDEFINED_PREVIOUS,
  OLA7_235_CEILINGS,
} = require('../../packages/database/dist/migrations/tenant/235_access_governance_keys.js');

describe('db:adr120:ola7-pending — claves', () => {
  it('son exactamente las claves con techo de la migración 235', () => {
    assert.deepEqual([...OLA7_KEYS.keys].sort(), Object.keys(OLA7_235_CEILINGS).sort());
  });

  it('la 235 no quita ninguna clave antigua de los perfiles propios (SR7-11)', () => {
    assert.deepEqual(OLA7_KEYS.oldKeys, []);
  });

  it('las claves solo-plantilla nuevas llevan el techo de la 235 y cubren todas las que algún rol abre', () => {
    const own = Object.entries(OLA7_KEYS.templateOnlyCeilings).filter(
      ([key]) => OLA7_235_CEILINGS[key] !== undefined,
    );
    for (const [key, roles] of own) {
      assert.deepEqual([...roles].sort(), [...OLA7_235_CEILINGS[key]].sort(), key);
    }
    const opened = Object.keys(OLA7_235_CEILINGS).filter(
      (key) => OLA7_235_CEILINGS[key].length > 0,
    );
    assert.deepEqual(own.map(([key]) => key).sort(), opened.sort());
  });

  it('settings.read y crm.subscribers.lookup son las claves solo-plantilla que ya existían', () => {
    const existing = ACCESS_OLA7_235_REDEFINED_PREVIOUS.map(([key]) => key);
    assert.deepEqual(
      Object.keys(OLA7_KEYS.templateOnlyCeilings).filter(
        (key) => OLA7_235_CEILINGS[key] === undefined,
      ),
      ['crm.subscribers.lookup', 'settings.read'],
    );
    assert.equal(existing.includes('settings.read'), false);
    assert.equal(OLA7_KEYS.templateOnlyCeilings['settings.read'].length, 8);
    // D-8bis: solo AUDITOR gana `lookup` por la 235; el resto de categorías con
    // `crm.expedientes.list` ya lo traen de la 228.
    assert.deepEqual(OLA7_KEYS.templateOnlyCeilings['crm.subscribers.lookup'], ['AUDITOR']);
  });
});

describe('db:adr120:ola7-pending — búsqueda por documento (D-8bis)', () => {
  it('reporta al AUDITOR sin plantilla ni lookup, y no al que ya lo tiene ni a otras categorías', () => {
    const rows = [
      { user_id: 'a', role: 'AUDITOR', has_template: false, held: [] },
      { user_id: 'b', role: 'AUDITOR', has_template: false, held: ['crm.subscribers.lookup'] },
      { user_id: 'c', role: 'AUDITOR', has_template: true, held: [] },
      { user_id: 'd', role: 'SALES', has_template: false, held: [] },
    ];
    const lost = usersLosingTemplateOnlyRoutes(rows, OLA7_KEYS.templateOnlyCeilings);
    assert.deepEqual(
      lost.filter((entry) => entry.claves.includes('crm.subscribers.lookup')).map((e) => e.usuario),
      ['a'],
    );
  });
});

describe('db:adr120:ola7-pending — pierden_busqueda_documento', () => {
  it('cuenta por categoría a quien tiene list y no tendrá lookup, sin ids', () => {
    const rows = [
      { role: 'SALES', has_list: true, has_lookup: false },
      { role: 'SALES', has_list: true, has_lookup: false },
      { role: 'SALES', has_list: true, has_lookup: true },
      { role: 'HR', has_list: false, has_lookup: false },
      { role: 'AUDITOR', has_list: true, has_lookup: false },
    ];
    assert.deepEqual(usersLosingDocumentSearch(rows), { AUDITOR: 1, SALES: 2 });
    assert.deepEqual(usersLosingDocumentSearch([]), {});
  });

  // Contra PostgreSQL real: schema efímero en la base de integración (iwana_it_*), sin tocar nada más.
  const available = process.env.IWANA_DB_INTEGRATION_AVAILABLE === 'true';
  it(
    'el SQL aplica vigencia, perfiles activos, suspensiones y la plantilla de AUDITOR',
    { skip: !available && 'sin IWANA_DB_INTEGRATION_AVAILABLE' },
    async () => {
      loadEnv();
      assert.match(process.env.DB_NAME ?? '', /^(dbiw|test|iwana_it_[a-z0-9_]+)$/u);
      const schema = `tenant_ola7_doc_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
      const client = createDbClient();
      await client.connect();
      try {
        await client.query(`CREATE SCHEMA "${schema}"`);
        await client.query(`SET search_path TO "${schema}"`);
        await client.query(`
          CREATE TABLE users (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), role varchar(30) NOT NULL, deleted_at timestamptz);
          CREATE TABLE access_profiles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), is_system boolean NOT NULL DEFAULT false,
            standard_template_role varchar(30), is_active boolean NOT NULL DEFAULT true, deleted_at timestamptz);
          CREATE TABLE user_access_profiles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, profile_id uuid NOT NULL,
            is_active boolean NOT NULL DEFAULT true, valid_from date NOT NULL DEFAULT '2000-01-01', valid_to date);
          CREATE TABLE access_profile_permissions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), profile_id uuid NOT NULL, permission_key varchar(120) NOT NULL);
          CREATE TABLE access_permission_suspensions (user_id uuid NOT NULL, permission_key varchar(120) NOT NULL)`);
        const user = async (role, profile) => {
          const { rows } = await client.query(`INSERT INTO users (role) VALUES ($1) RETURNING id`, [
            role,
          ]);
          const { rows: made } = await client.query(
            `INSERT INTO access_profiles (is_system, standard_template_role, is_active)
             VALUES ($1, $2, $3) RETURNING id`,
            [profile.system ?? false, profile.template ?? null, profile.active ?? true],
          );
          for (const key of profile.keys) {
            await client.query(
              `INSERT INTO access_profile_permissions (profile_id, permission_key) VALUES ($1, $2)`,
              [made[0].id, key],
            );
          }
          await client.query(
            `INSERT INTO user_access_profiles (user_id, profile_id, valid_to) VALUES ($1, $2, $3)`,
            [rows[0].id, made[0].id, profile.validTo ?? null],
          );
          return rows[0].id;
        };
        const LIST = 'crm.expedientes.list';
        const LOOKUP = 'crm.subscribers.lookup';
        await user('SALES', { keys: [LIST, LOOKUP] }); // conserva
        await user('SALES', { keys: [LIST] }); // pierde: rol propio sin lookup
        await user('SUPPORT', { keys: [LIST], system: true, template: 'SUPPORT' }); // pierde: plantilla alterada
        await user('AUDITOR', { keys: [LIST], system: true, template: 'AUDITOR' }); // la 235 le da lookup
        await user('AUDITOR', { keys: [LIST] }); // rol propio de AUDITOR: pierde
        await user('NOC', { keys: [LIST], active: false }); // perfil inactivo
        await user('NOC', { keys: [LIST], validTo: '2000-02-01' }); // vencido
        await user('HR', { keys: ['users.read'] }); // sin list
        await user('ADMIN', { keys: [] }); // ADMIN lo tiene todo
        const suspended = await user('ACCOUNTANT', { keys: [LIST] });
        await client.query(`INSERT INTO access_permission_suspensions VALUES ($1, $2)`, [
          suspended,
          LIST,
        ]); // list suspendida: no cuenta
        const { rows } = await client.query(DOCUMENT_SEARCH_SQL(schema));
        assert.deepEqual(usersLosingDocumentSearch(rows), { AUDITOR: 1, SALES: 1, SUPPORT: 1 });
        assert.equal(JSON.stringify(rows).includes('-'), false, 'sin ids en la salida');
      } finally {
        await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        await client.end();
      }
    },
  );
});
