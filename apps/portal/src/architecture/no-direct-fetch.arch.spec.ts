/**
 * I-c — Test de arquitectura: sin `fetch` directo fuera del cliente central.
 *
 * Toda llamada a la API pasa por `src/lib/api-client.ts`, que aplica el candado de sesión
 * terminada, la renovación de sesión, el encabezado de empresa y el mapeo de errores (ADR-081).
 * Un `fetch` directo en otro archivo se salta todo eso. Los archivos de prueba quedan fuera.
 */

import * as fs from 'fs';
import * as path from 'path';

const SRC = path.resolve(__dirname, '..');

/** Excepciones explícitas: archivo relativo a `src/` y el porqué. */
const ALLOWED_DIRECT_FETCH: Record<string, string> = {
  'lib/api-client.ts':
    'Es el cliente central: `request` y las llamadas que no pueden pasar por él (renovar sesión, cambiar contraseña, configurar y verificar MFA con el token limitado en memoria).',
};

// `fetch(` suelto o sobre el global; no `algo.fetch(` de otro objeto.
const DIRECT_FETCH = /(?<![\w.$])fetch\s*\(|\b(?:window|globalThis|self)\.fetch\s*\(/;

function walk(dir: string, files: string[]): void {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(fullPath, files);
    else if (/\.(ts|tsx)$/.test(entry.name) && !/\.spec\./.test(entry.name)) files.push(fullPath);
  }
}

function isCommentLine(text: string): boolean {
  return text.startsWith('//') || text.startsWith('/*') || text.startsWith('*');
}

function findDirectFetch(srcDir: string): { file: string; line: number }[] {
  const files: string[] = [];
  walk(srcDir, files);
  const hits: { file: string; line: number }[] = [];
  for (const file of files) {
    const relative = path.relative(srcDir, file).replace(/\\/g, '/');
    fs.readFileSync(file, 'utf8')
      .split('\n')
      .forEach((raw, index) => {
        const text = raw.trim();
        if (!isCommentLine(text) && DIRECT_FETCH.test(text))
          hits.push({ file: relative, line: index + 1 });
      });
  }
  return hits;
}

describe('I-c: sin fetch directo fuera del cliente central', () => {
  const hits = findDirectFetch(SRC);

  it('ningún archivo de producción fuera de las excepciones llama a fetch', () => {
    expect(hits.filter((hit) => !(hit.file in ALLOWED_DIRECT_FETCH))).toEqual([]);
  });

  it('cada excepción sigue haciendo falta y explica su porqué', () => {
    for (const [file, reason] of Object.entries(ALLOWED_DIRECT_FETCH)) {
      expect(reason.trim().length).toBeGreaterThan(0);
      expect(hits.some((hit) => hit.file === file)).toBe(true);
    }
  });

  it('el patrón detecta las formas directas y no los métodos de otros objetos', () => {
    expect(DIRECT_FETCH.test('const res = await fetch(url);')).toBe(true);
    expect(DIRECT_FETCH.test('await window.fetch(url)')).toBe(true);
    expect(DIRECT_FETCH.test('globalThis.fetch (url)')).toBe(true);
    expect(DIRECT_FETCH.test('query.refetch()')).toBe(false);
    expect(DIRECT_FETCH.test('client.fetch(url)')).toBe(false);
  });
});
