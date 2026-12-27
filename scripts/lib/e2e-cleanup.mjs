import { redactSecrets } from './redact-secrets.mjs';

const DETAIL_MAX_LENGTH = 300;

/**
 * Argumentos de psql para borrar los tenants efímeros. Un `-c` por sentencia = una transacción
 * por sentencia: cada schema tenant ronda las 830 relaciones y varios DROP juntos agotan la
 * tabla de bloqueos (`max_locks_per_transaction`).
 */
export function cleanupPsqlArgs(slugs) {
  const statements = [
    ...slugs.map((slug) => `DROP SCHEMA IF EXISTS "tenant_${slug.replaceAll('-', '_')}" CASCADE`),
    `DELETE FROM public.tenants WHERE slug IN (${slugs
      .map((slug) => `'${slug.replaceAll("'", "''")}'`)
      .join(', ')})`,
  ];
  return ['-v', 'ON_ERROR_STOP=1', ...statements.flatMap((statement) => ['-c', `${statement};`])];
}

/** Motivo del fallo en una sola línea, saneado y acotado; va aparte de `E2E_CLEANUP=FAILED`. */
export function cleanupFailureDetail({ error, stderr, status, signal }) {
  // Los NOTICE del CASCADE van antes y llenarían el recorte: se empieza en el ERROR.
  const fromError = stderr?.slice(Math.max(0, stderr.search(/^(?:ERROR|FATAL):/mu)));
  const reason = error?.message || fromError || `psql terminó con ${signal ?? `código ${status}`}`;
  const line = redactSecrets(reason).replace(/\s+/gu, ' ').trim().slice(0, DETAIL_MAX_LENGTH);
  return `E2E_CLEANUP_DETAIL=${line}`;
}
