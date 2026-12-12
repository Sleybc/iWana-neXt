/**
 * UI-REUSE (contrato DS «lenguaje visual único» §4.5, D5) — gate de
 * reutilización de apps/portal.
 *
 * Ratchet: la línea base (`ui-reuse.baseline.json`) solo decrece. Falla si un
 * archivo supera su número o aparece fuera de la lista, y falla también si baja
 * sin actualizar la línea base (`pnpm ui:baseline`). Un archivo nuevo entra con 0.
 *
 * Encendidas: U1 (`<button>`, `<input>`, `<select>`, `<textarea>`, `<table>` y
 * `<input type="checkbox">`, estas dos desde la ola 1), U2, U4 y U5. U3 y U6 solo se miden.
 * El motor único vive en `packages/ui/src/architecture/ui-reuse.engine.ts`; el
 * mismo gate corre en apps/portal, apps/web y packages/ui.
 */

import * as path from 'path';

import {
  evaluateGate,
  type GateResult,
} from '../../../../packages/ui/src/architecture/ui-reuse.engine';

describe('UI-REUSE §4.5 — apps/portal', () => {
  let result: GateResult;

  beforeAll(() => {
    result = evaluateGate({
      srcDir: path.resolve(__dirname, '..'),
      scope: 'app',
      baselinePath: path.join(__dirname, 'ui-reuse.baseline.json'),
      exceptionsPath: path.join(__dirname, 'ui-reuse.exceptions.json'),
    });
  }, 120_000);

  it('no sube la línea base: ningún archivo supera su número ni aparece fuera de la lista', () => {
    expect(result.up).toEqual([]);
  });

  it('no queda holgada: si la deuda bajó, la línea base baja con ella', () => {
    expect(result.down).toEqual([]);
  });

  it('la línea base solo declara reglas encendidas', () => {
    expect(result.invalid).toEqual([]);
  });

  it('cada excepción trae veredicto DS-OWNER, vencimiento vigente y un hallazgo vivo', () => {
    expect(result.exceptionProblems).toEqual([]);
  });
});
