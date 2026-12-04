import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';

import { OLA6_KEYS } from './adr120-ola6-pending-confirmation.mjs';

const require = createRequire(import.meta.url);
const {
  ACCESS_OLA6_234_MEANING_CHANGED,
  OLA6_234_CEILINGS,
} = require('../../packages/database/dist/migrations/tenant/234_access_commercial_keys.js');

describe('db:adr120:ola6-pending — claves', () => {
  it('son exactamente las claves con techo de la migración 234', () => {
    assert.deepEqual([...OLA6_KEYS.keys].sort(), Object.keys(OLA6_234_CEILINGS).sort());
  });

  it('las claves antiguas son las que la 234 quita por cambio de significado', () => {
    assert.deepEqual([...OLA6_KEYS.oldKeys].sort(), [...ACCESS_OLA6_234_MEANING_CHANGED].sort());
  });

  it('las claves de impuestos solo-plantilla llevan el techo de la 234 y cubren todas las que algún rol abre', () => {
    for (const [key, roles] of Object.entries(OLA6_KEYS.templateOnlyCeilings)) {
      assert.deepEqual([...roles].sort(), [...OLA6_234_CEILINGS[key]].sort(), key);
    }
    const taxation = Object.keys(OLA6_234_CEILINGS).filter(
      (key) => key.startsWith('taxation.') && OLA6_234_CEILINGS[key].length > 0,
    );
    assert.deepEqual(Object.keys(OLA6_KEYS.templateOnlyCeilings).sort(), taxation.sort());
  });
});
