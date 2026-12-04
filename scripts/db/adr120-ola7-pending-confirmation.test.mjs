import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';

import { OLA7_KEYS } from './adr120-ola7-pending-confirmation.mjs';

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

  it('settings.read es la única clave solo-plantilla que ya existía y la abren las ocho categorías internas', () => {
    const existing = ACCESS_OLA7_235_REDEFINED_PREVIOUS.map(([key]) => key);
    assert.deepEqual(
      Object.keys(OLA7_KEYS.templateOnlyCeilings).filter(
        (key) => OLA7_235_CEILINGS[key] === undefined,
      ),
      ['settings.read'],
    );
    assert.equal(existing.includes('settings.read'), false);
    assert.equal(OLA7_KEYS.templateOnlyCeilings['settings.read'].length, 8);
  });
});
