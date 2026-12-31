import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ensureUnitLead } from '../e2e/scripts/seed-mod11-r5-fixtures.mjs';

const database = (leads) => ({
  query: async (sql) => (sql.trimStart().startsWith('INSERT') ? {} : { rowCount: leads }),
});
const ids = { tenantId: 't', locationId: 'l', technicianId: 'u' };

test('la siembra sigue si el técnico es responsable vigente de la unidad', async () => {
  await ensureUnitLead(database(1), 'esquema', ids);
});

test('la siembra se detiene si la unidad queda sin ese responsable', async () => {
  await assert.rejects(
    ensureUnitLead(database(0), 'esquema', ids),
    /quedó sin su responsable vigente/,
  );
});
