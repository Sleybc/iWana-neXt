import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';

import { createDbClient, loadEnv } from './adr120-ola2-pending-confirmation.mjs';
import {
  EFFECTIVE_SQL,
  OLA8_KEYS,
  ROLE_ROUTE_CEILINGS,
  usersLosingDispatchInbox,
  usersLosingRoleRoutes,
} from './adr120-ola8-pending-confirmation.mjs';

const require = createRequire(import.meta.url);
const {
  ACCESS_OLA8_236_TEMPLATE_ADDED,
  OLA8_236_CEILINGS,
} = require('../../packages/database/dist/migrations/tenant/236_access_wfm_search_keys.js');

const sortedEntries = (record) =>
  Object.entries(record)
    .map(([key, values]) => [key, [...values].sort()])
    .sort(([a], [b]) => a.localeCompare(b));

describe('db:adr120:ola8-pending — claves', () => {
  it('son las 10 claves con techo de la 236, con el mismo techo', () => {
    assert.deepEqual([...OLA8_KEYS.keys].sort(), Object.keys(OLA8_236_CEILINGS).sort());
    assert.deepEqual(sortedEntries(OLA8_KEYS.ceilings), sortedEntries(OLA8_236_CEILINGS));
  });

  it('lo que añade a cada plantilla es lo de la 236', () => {
    assert.deepEqual(
      sortedEntries(OLA8_KEYS.templateAdded),
      sortedEntries(
        Object.fromEntries(
          Object.entries(ACCESS_OLA8_236_TEMPLATE_ADDED).filter(([role]) => role !== 'ADMIN'),
        ),
      ),
    );
  });
});

describe('db:adr120:ola8-pending — pérdida por plantilla (D-7, SR8-06)', () => {
  const NOC_ALL = OLA8_KEYS.keys.filter((key) => OLA8_KEYS.ceilings[key].includes('NOC'));
  const NOC_LOST = NOC_ALL.filter((key) => key !== 'wfm.schedule.manage');

  it('`schedule.manage` no cuenta: `POST visit-requests` ya la exigía', () => {
    assert.deepEqual(
      Object.keys(ROLE_ROUTE_CEILINGS).sort(),
      OLA8_KEYS.keys.filter((key) => key !== 'wfm.schedule.manage').sort(),
    );
  });

  it('antes de la 236 la plantilla de su categoría cuenta con lo que la 236 le añade', () => {
    const rows = [
      {
        user_id: 'a',
        role: 'NOC',
        has_template: true,
        held: ['wfm.schedule.read', 'wfm.schedule.manage'],
        schedule_read_own: false,
      },
      { user_id: 'b', role: 'NOC', has_template: false, held: [], schedule_read_own: false },
      { user_id: 'c', role: 'HR', has_template: false, held: [], schedule_read_own: false },
    ];
    const lost = usersLosingRoleRoutes(rows, false);
    assert.deepEqual(lost, [{ usuario: 'b', claves: [...NOC_LOST].sort() }]);
  });

  it('tras la 236 una plantilla alterada pierde lo que el administrador le quitó', () => {
    const rows = [
      {
        user_id: 'a',
        role: 'SUPPORT',
        has_template: true,
        held: NOC_ALL.filter((key) => key !== 'wfm.dispatch.read'),
        schedule_read_own: false,
      },
      {
        user_id: 'b',
        role: 'SALES',
        has_template: true,
        held: [
          'wfm.schedule.manage',
          'wfm.visit_requests.read',
          'wfm.visit_requests.manage',
          'wfm.planning.read',
          'portal.search.use',
        ],
        schedule_read_own: false,
      },
    ];
    assert.deepEqual(usersLosingRoleRoutes(rows, true), [
      { usuario: 'a', claves: ['wfm.dispatch.read'] },
    ]);
  });

  it('cuenta a NOC y SUPPORT con `schedule.read` propio sin `dispatch.read`, no a otras categorías', () => {
    const rows = [
      {
        user_id: 'a',
        role: 'NOC',
        has_template: false,
        held: ['wfm.schedule.read'],
        schedule_read_own: true,
      },
      {
        user_id: 'b',
        role: 'NOC',
        has_template: true,
        held: ['wfm.schedule.read'],
        schedule_read_own: true,
      },
      {
        user_id: 'c',
        role: 'TECHNICIAN',
        has_template: false,
        held: ['wfm.schedule.read'],
        schedule_read_own: true,
      },
      {
        user_id: 'd',
        role: 'SUPPORT',
        has_template: false,
        held: ['wfm.schedule.read', 'wfm.dispatch.read'],
        schedule_read_own: true,
      },
    ];
    assert.deepEqual(usersLosingDispatchInbox(rows, false), ['a']);
    // Tras la 236, la plantilla de «b» ya trae `dispatch.read` en `held`; sin ella, la pierde.
    assert.deepEqual(usersLosingDispatchInbox(rows, true), ['a', 'b']);
  });

  // Contra PostgreSQL real: schema efímero en la base de integración (iwana_it_*), sin tocar nada más.
  const available = process.env.IWANA_DB_INTEGRATION_AVAILABLE === 'true';
  it(
    'el SQL cuenta solo perfiles de empresa activos y vigentes, sin claves suspendidas',
    { skip: !available && 'sin IWANA_DB_INTEGRATION_AVAILABLE' },
    async () => {
      loadEnv();
      assert.match(process.env.DB_NAME ?? '', /^(dbiw|test|iwana_it_[a-z0-9_]+)$/u);
      const schema = `tenant_ola8_eff_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
      const client = createDbClient();
      await client.connect();
      try {
        await client.query(`CREATE SCHEMA "${schema}"`);
        await client.query(`SET search_path TO "${schema}"`);
        await client.query(`
          CREATE TABLE users (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), role varchar(30) NOT NULL, deleted_at timestamptz);
          CREATE TABLE access_profiles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), is_system boolean NOT NULL DEFAULT false,
            standard_template_role varchar(30), scope_site_id uuid, is_active boolean NOT NULL DEFAULT true, deleted_at timestamptz);
          CREATE TABLE user_access_profiles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, profile_id uuid NOT NULL,
            is_active boolean NOT NULL DEFAULT true, valid_from date NOT NULL DEFAULT '2000-01-01', valid_to date);
          CREATE TABLE access_profile_permissions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), profile_id uuid NOT NULL, permission_key varchar(120) NOT NULL);
          CREATE TABLE access_permission_suspensions (user_id uuid NOT NULL, permission_key varchar(120) NOT NULL)`);
        const user = async (role, profile) => {
          const { rows } = await client.query(`INSERT INTO users (role) VALUES ($1) RETURNING id`, [
            role,
          ]);
          const { rows: made } = await client.query(
            `INSERT INTO access_profiles (is_system, standard_template_role, is_active, scope_site_id)
             VALUES ($1, $2, $3, $4) RETURNING id`,
            [
              profile.template !== undefined,
              profile.template ?? null,
              profile.active ?? true,
              profile.site ? randomUUID() : null,
            ],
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
        const SR = 'wfm.schedule.read';
        const keep = await user('NOC', { keys: [SR, 'wfm.schedule.manage'], template: 'NOC' });
        const site = await user('NOC', { keys: [SR], template: 'NOC', site: true });
        const inactive = await user('SUPPORT', { keys: [SR], template: 'SUPPORT', active: false });
        const expired = await user('TECHNICIAN', {
          keys: [SR],
          template: 'TECHNICIAN',
          validTo: '2000-02-01',
        });
        const own = await user('SUPPORT', { keys: [SR] });
        const suspended = await user('ACCOUNTANT', { keys: [SR] });
        await client.query(`INSERT INTO access_permission_suspensions VALUES ($1, $2)`, [
          suspended,
          SR,
        ]);
        await user('ADMIN', { keys: [] });
        const { rows } = await client.query(EFFECTIVE_SQL(schema), [OLA8_KEYS.keys]);
        const byId = Object.fromEntries(rows.map((row) => [row.user_id, row]));
        assert.equal(rows.length, 6, 'ADMIN no entra');
        assert.deepEqual(
          [keep, site, inactive, expired, own, suspended].map((id) => [
            byId[id].has_template,
            [...byId[id].held].sort(),
            byId[id].schedule_read_own,
          ]),
          [
            [true, [SR, 'wfm.schedule.manage'].sort(), false],
            [false, [], false],
            [false, [], false],
            [false, [], false],
            [false, [SR], true],
            [false, [], true],
          ],
        );
        const lost = usersLosingRoleRoutes(rows, false).map((entry) => entry.usuario);
        // El ACCOUNTANT sin plantilla pierde la búsqueda global, que hoy abre por su rol.
        assert.deepEqual(lost.sort(), [site, inactive, expired, own, suspended].sort());
        assert.deepEqual(usersLosingDispatchInbox(rows, false), [own]);
      } finally {
        await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        await client.end();
      }
    },
  );
});
