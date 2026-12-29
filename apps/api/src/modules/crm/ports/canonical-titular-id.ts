const UUID_PARTS = /^([0-9a-f]{8})-?([0-9a-f]{4})-?([0-9a-f]{4})-?([0-9a-f]{4})-?([0-9a-f]{12})$/u;

/**
 * Forma canónica (recortada, minúsculas, con guiones) de una referencia a un titular del CRM, o
 * `null` si no tiene forma de UUID. Las referencias de otros módulos son texto libre: comparar sin
 * normalizar deja pasar mayúsculas, espacios o un UUID sin guiones como si fueran otro titular.
 */
export function canonicalTitularId(id: string): string | null {
  const parts = UUID_PARTS.exec(id.trim().toLowerCase());
  return parts ? parts.slice(1).join('-') : null;
}

/** Los mismos blancos que recorta `trim()`; `btrim` solo quita espacios. */
const BLANK =
  '[ \\t\\n\\v\\f\\r\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]*';
const UUID_FORM_SQL = `^${BLANK}[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}${BLANK}$`;

/**
 * `canonicalTitularId` en SQL, para la columna o expresión de texto `text`. Lo que no es un UUID
 * sale en minúsculas y sin espacios alrededor; solo se convierte a `uuid` lo que ya tiene su forma,
 * así que un texto libre no falla (22P02).
 */
export function canonicalTitularIdSql(text: string): string {
  // La primera rama evita la expresión regular en la forma habitual. Sin grupos de captura: cuestan
  // unas veinte veces más por fila.
  return (
    `CASE WHEN ${text} LIKE '________-____-____-____-____________' AND ${text} = lower(${text}) THEN ${text} ` +
    `WHEN ${text} ~* '${UUID_FORM_SQL}' THEN regexp_replace(${text}, '[^0-9a-f]', '', 'gi')::uuid::text ` +
    `ELSE lower(btrim(${text})) END`
  );
}
