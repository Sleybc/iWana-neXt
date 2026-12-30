/**
 * Reparto de «E2E portal» (red simulada) en partes por duración y
 * verificación de su unión (ADR-122). Funciones puras, sin dependencias fuera de
 * Node: el agregador de CI solo tiene checkout y Node.
 */
import { sanitizeReason, sanitizeText } from './e2e-r41-shards.mjs';

export function portalConfig(manifest) {
  const { shards, passed, reason } = manifest.portal ?? {};
  if (!Number.isSafeInteger(shards) || shards < 1 || !Number.isSafeInteger(passed) || passed < 1) {
    throw new Error('e2e/r41-shards.json: portal necesita shards y passed enteros positivos');
  }
  if (typeof reason !== 'string' || reason.trim() === '') {
    throw new Error('e2e/r41-shards.json: portal.reason debe ser un texto no vacío');
  }
  const seconds = manifest.portal.seconds ?? {};
  for (const [file, value] of Object.entries(seconds)) {
    if (!Number.isSafeInteger(value) || value < 1) {
      throw new Error(`e2e/r41-shards.json: portal.seconds[${file}] debe ser un entero positivo`);
    }
  }
  return { shards, passed, seconds };
}

// Media de las specs sin duración propia en el manifiesto (cinco corridas, 2026-12-28).
const SECONDS_PER_TEST = 1.3;

/** Archivos por parte: el más lento va a la parte con menos segundos. Determinista. */
export function splitByDuration(tests, shards, seconds = {}) {
  const counts = new Map();
  for (const { file } of tests) counts.set(file, (counts.get(file) ?? 0) + 1);
  const unknown = Object.keys(seconds).filter((file) => !counts.has(file));
  if (unknown.length > 0) {
    throw new Error(`portal.seconds cita specs que no están en la suite: ${unknown.join(', ')}`);
  }
  const weights = [...counts].map(([file, n]) => [file, seconds[file] ?? n * SECONDS_PER_TEST]);
  const parts = Array.from({ length: shards }, () => ({ total: 0, files: [] }));
  for (const [file, weight] of weights.sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1))) {
    const lightest = parts.reduce((best, part) => (part.total < best.total ? part : best));
    lightest.total += weight;
    lightest.files.push(file);
  }
  return parts.map((part) => part.files.sort());
}

/** Peticiones que ninguna prueba simuló, según el log del portal: ruta sin parámetros → veces. */
export function unmockedRequests(log) {
  const found = new Map();
  for (const [, path] of log.matchAll(/Failed to proxy https?:\/\/[^/\s]+([^\s?]*)/gu)) {
    found.set(path, (found.get(path) ?? 0) + 1);
  }
  return found;
}

/** Unión de las partes = listado completo; mínimo de aprobadas; omitidas solo en specs de R4.1. */
export function verifyPortalGate({ manifest, shardByFile }, inputs) {
  const { shards, passed: minimum } = portalConfig(manifest);
  const indexes = inputs.map((input) => input.shard).sort((a, b) => a - b);
  const expected = Array.from({ length: shards }, (_, index) => index + 1);
  if (JSON.stringify(indexes) !== JSON.stringify(expected)) {
    throw new Error(
      `se esperaban las partes 1..${shards} y llegaron ${indexes.join(', ') || 'ninguna'}`,
    );
  }
  const suite = JSON.stringify([...inputs[0].suite].sort());
  const seen = new Set();
  let passed = 0;
  let skipped = 0;
  for (const input of inputs) {
    if (JSON.stringify([...input.suite].sort()) !== suite) {
      throw new Error(`parte ${input.shard}: el listado completo difiere entre partes`);
    }
    for (const test of input.tests) {
      const id = sanitizeText(test.id);
      if (seen.has(id)) throw new Error(`prueba repetida: ${id}`);
      seen.add(id);
      if (test.status === 'passed') {
        passed += 1;
      } else if (test.status !== 'skipped') {
        throw new Error(`${id} terminó en ${sanitizeText(test.status)}`);
      } else if (!shardByFile.has(test.file)) {
        throw new Error(
          `${id} se omite y su spec no está en e2e/r41-shards.json (${sanitizeReason(test.skipReason ?? 'sin motivo')})`,
        );
      } else {
        skipped += 1;
      }
    }
  }
  const listed = new Set(inputs[0].suite.map(sanitizeText));
  const missing = [...listed].filter((id) => !seen.has(id));
  const extra = [...seen].filter((id) => !listed.has(id));
  if (missing.length > 0 || extra.length > 0) {
    throw new Error(
      `faltan ${missing.length} y sobran ${extra.length} pruebas del listado (${missing[0] ?? extra[0]})`,
    );
  }
  if (passed < minimum) {
    throw new Error(`passed=${passed} por debajo del mínimo (${minimum})`);
  }
  return { total: listed.size, passed, skipped };
}
