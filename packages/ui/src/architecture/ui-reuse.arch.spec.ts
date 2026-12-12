/**
 * UI-REUSE (contrato DS «lenguaje visual único» §4.5, D5) — gate de
 * reutilización de packages/ui.
 *
 * En el paquete solo aplica U4 (valores fuera de token, «incluido packages/ui»):
 * los primitives son la implementación nativa, así que U1, U2, U5 y U6 no
 * corresponden. Ratchet: la línea base solo decrece (ver el spec de apps/portal).
 */

import * as path from 'path';
import { beforeAll, describe, expect, it } from '@jest/globals';

import { evaluateGate, type GateResult } from './ui-reuse.engine';

describe('UI-REUSE §4.5 — packages/ui', () => {
  let result: GateResult;

  beforeAll(() => {
    result = evaluateGate({
      srcDir: path.resolve(__dirname, '..'),
      scope: 'ui',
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
