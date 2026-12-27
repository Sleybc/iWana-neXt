/**
 * Ningún código de entidad que el servidor escriba en el historial puede quedarse sin nombre
 * visible: el CSV y la pantalla nunca muestran códigos. Falla al añadir uno sin nombre.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { auditEntityTypeLabel } from '@iwana/shared';

const API_SRC = join(__dirname, '../..');
const ROOTS = [API_SRC, join(API_SRC, '../../worker/src')];
const MUTATION = /@(?:Post|Put|Patch|Delete)\(/;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return path.endsWith('.ts') && !path.endsWith('.spec.ts') ? [path] : [];
  });
}

/** Sin comentarios de bloque: traen ejemplos que no son códigos reales. */
const read = (path: string) => readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** Literales, constantes, `@AuditEntity` y el nombre de clase que usa el interceptor. */
function codesIn(source: string): string[] {
  const codes: string[] = [];
  const literals = (text: string) => {
    for (const [, code] of text.matchAll(/'([A-Za-z_]+)'/g)) codes.push(code!);
  };
  for (const [, expression] of source.matchAll(/entityType:\s*([^,\n;{}]+)/g))
    literals(expression!);
  for (const [, value] of source.matchAll(
    /(?:AUDIT_ENTITY|AUDIT_ENTITY_TYPE|_ENTITY_TYPE)\b[^=\n]*=\s*(\{[^}]*\}|'[A-Za-z_]+')/g,
  ))
    literals(value!);
  for (const [, code] of source.matchAll(/@AuditEntity\('([A-Za-z_]+)'\)/g)) codes.push(code!);

  // Un bloque por clase controladora: decoradores + cuerpo.
  for (const block of source.split(/(?<=^\}\n)/m)) {
    const match = /export class (\w+?)Controller\b/.exec(block);
    if (!match || /@(?:SkipAudit|AuditEntity)\(/.test(block.slice(0, match.index))) continue;
    if (MUTATION.test(block)) codes.push(match[1]!);
  }
  return codes;
}

describe('nombres visibles de las entidades del historial', () => {
  const codes = [...new Set(ROOTS.flatMap(sources).flatMap((path) => codesIn(read(path))))].sort();

  it('encuentra las cuatro formas de producir un código', () => {
    expect(codes).toEqual(
      expect.arrayContaining(['Subscriber', 'MigrationBatch', 'RetentionPolicy', 'Users']),
    );
    expect(codesIn("x = { entityType: a ? 'Uno' : 'Dos' }")).toEqual(['Uno', 'Dos']);
  });

  it('todo código producido tiene nombre', () => {
    expect([...codes, 'Tenant'].filter((code) => !auditEntityTypeLabel(code))).toEqual([]);
  });
});
