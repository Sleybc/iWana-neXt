/** Mensaje de un guardado rechazado por protección de datos del titular; `null` si es otro error. */
export function privacyErrorMessage(
  error: unknown,
  blocked: string,
  anonymized: string,
): string | null {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === 'PRIVACY_DATA_BLOCKED') return blocked;
  return code === 'PRIVACY_TITULAR_ANONYMIZED' ? anonymized : null;
}
