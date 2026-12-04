import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';

import {
  CANDIDATES_SQL,
  CEILINGS_238,
  candidatesParams,
  summarizeCandidates,
  summarizeNoActiveTemplate,
} from './adr120-238-pending-count.mjs';

const require = createRequire(import.meta.url);
const {
  SUSPENSION_238_CANDIDATES_SQL,
  SUSPENSION_CEILINGS_238,
  suspensionCandidatesParams238,
} = require('../../packages/database/dist/migrations/tenant/238_backfill_inactive_profile_suspensions.js');

const sortedEntries = (record) =>
  Object.entries(record)
    .map(([key, values]) => [key, [...values].sort()])
    .sort(([a], [b]) => a.localeCompare(b));

describe('db:adr120:238 conteo previo', () => {
  it('los techos son los de la migración', () => {
    assert.deepEqual(sortedEntries(CEILINGS_238), sortedEntries(SUSPENSION_CEILINGS_238));
  });

  it('la consulta es la de la migración y sus parámetros coinciden', () => {
    assert.equal(CANDIDATES_SQL.trim(), SUSPENSION_238_CANDIDATES_SQL.trim());
    assert.deepEqual(
      candidatesParams().map((list) => list.length),
      suspensionCandidatesParams238().map((list) => list.length),
    );
  });

  it('resume por clave y cuenta usuarios distintos', () => {
    assert.deepEqual(
      summarizeCandidates([
        { user_id: 'a', permission_key: 'k2' },
        { user_id: 'a', permission_key: 'k1' },
        { user_id: 'b', permission_key: 'k1' },
      ]),
      { suspensiones_a_crear: 3, por_clave: { k1: 2, k2: 1 }, usuarios: 2 },
    );
    assert.deepEqual(summarizeCandidates([]), {
      suspensiones_a_crear: 0,
      por_clave: {},
      usuarios: 0,
    });
  });

  it('agrupa por rol los usuarios sin plantilla activa (B-25)', () => {
    assert.deepEqual(
      summarizeNoActiveTemplate([
        { user_id: 'a', role: 'SALES' },
        { user_id: 'b', role: 'SALES' },
        { user_id: 'c', role: 'HR' },
      ]),
      { usuarios: 3, por_rol: { SALES: ['a', 'b'], HR: ['c'] } },
    );
    assert.deepEqual(summarizeNoActiveTemplate([]), { usuarios: 0, por_rol: {} });
  });
});
