/**
 * Campos cambiados de un `UPDATE`: solo nombres, nunca valores. Aquí, lo que usan los servicios que
 * auditan y el interceptor; cómo se guardan y se leen, en `audit-changed-fields.storage.ts`.
 */
import { isDeepStrictEqual } from 'node:util';
import { AUDIT_CRITICAL_UPDATE_FIELDS, AUDIT_MEDIUM_UPDATE_FIELDS } from '@iwana/shared';

const MAX_FIELDS = 50;
/** Identificador simple y corto: los nombres pueden venir de un cuerpo que escribe el cliente. */
const FIELD_NAME = /^[A-Za-z][A-Za-z0-9_]{0,59}$/;
const CLASSIFIED = new Set<string>([
  ...AUDIT_CRITICAL_UPDATE_FIELDS,
  ...AUDIT_MEDIUM_UPDATE_FIELDS,
]);

/** Filtra, deduplica y acota; los campos que clasifican van primero para no perderse en el tope. */
export function normalizeAuditFieldNames(names: readonly unknown[]): string[] {
  const valid = [
    ...new Set(names.filter((n): n is string => typeof n === 'string' && FIELD_NAME.test(n))),
  ];
  return [
    ...valid.filter((n) => CLASSIFIED.has(n)),
    ...valid.filter((n) => !CLASSIFIED.has(n)),
  ].slice(0, MAX_FIELDS);
}

type Fields = object;

/** Nombres de primer nivel cuyo valor difiere. `updatedAt` cambia siempre y no informa nada. */
export function changedFieldsBetween(before: Fields, after: Fields): string[] {
  const a = before as Record<string, unknown>;
  const b = after as Record<string, unknown>;
  return Object.keys({ ...a, ...b }).filter(
    (key) => key !== 'updatedAt' && !isDeepStrictEqual(a[key], b[key]),
  );
}

/**
 * Copia para comparar con las columnas `numeric` como número: la base las devuelve como texto con
 * escala (`'19.0000'`) y el cuerpo trae `19`, que no es un cambio.
 */
export function withNumbers<T extends object>(row: T, ...keys: (keyof T)[]): object {
  const copy: Record<PropertyKey, unknown> = { ...(row as Record<PropertyKey, unknown>) };
  for (const key of keys) {
    const value = copy[key as PropertyKey];
    if (value !== null && value !== undefined) copy[key as PropertyKey] = Number(value);
  }
  return copy;
}

interface AuditDeclaration {
  known: ReadonlySet<string>;
  changed: readonly string[];
}

const declarations = new WeakMap<object, AuditDeclaration>();

/**
 * Lo llama el servicio de un `PUT`/`PATCH` que audita el interceptor: compara el estado anterior con
 * el nuevo y lo ata al objeto que devuelve. Los campos comparados que no cambiaron dejan de contar
 * aunque vengan en el cuerpo, y los que cambiaron cuentan aunque el cuerpo no los nombre.
 * `before` y `after` deben ser objetos distintos (copiar antes de mutar).
 */
export function declareAuditChanges<T extends object>(result: T, before: Fields, after: Fields): T {
  declarations.set(result, {
    known: new Set(Object.keys({ ...before, ...after })),
    changed: changedFieldsBetween(before, after),
  });
  return result;
}

/**
 * Lista de un `PUT`/`PATCH` auditado por el interceptor: claves de primer nivel del cuerpo, corregidas
 * con lo que declaró el servicio sobre alguno de `results`. `undefined` si no hay nada que afirmar
 * (cuerpo vacío y sin declaración): esa fila se clasifica como antes.
 */
export function requestChangedFields(body: unknown, ...results: unknown[]): string[] | undefined {
  const bodyKeys =
    body && typeof body === 'object' && !Array.isArray(body) && !Buffer.isBuffer(body)
      ? Object.keys(body).filter((key) => (body as Record<string, unknown>)[key] !== undefined)
      : [];
  const declared = results
    .map((result) => (result && typeof result === 'object' ? declarations.get(result) : undefined))
    .find(Boolean);

  if (!declared) {
    const names = normalizeAuditFieldNames(bodyKeys);
    return names.length > 0 ? names : undefined;
  }
  return normalizeAuditFieldNames([
    ...declared.changed,
    ...bodyKeys.filter((key) => !declared.known.has(key)),
  ]);
}
