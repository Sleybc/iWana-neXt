/**
 * Redacción de secretos y datos personales en texto que sale a logs o artefactos
 * de CI (marcadores E2E, resúmenes saneados de R4.1). Defensa en profundidad: los
 * textos que la usan (errores de Playwright, títulos y motivos de omisión) no
 * deberían traer secretos, pero si los traen no salen del runner.
 */
export function redactSecrets(value) {
  return String(value)
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/giu, 'Bearer [redactado]')
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/gu, '[jwt-redactado]')
    .replace(
      /((?:password|passwd|secret|token|api[_-]?key)["']?\s*[:=]\s*)["']?[^\s"',}]+/giu,
      '$1[redactado]',
    )
    .replace(/[^\s@]+@[^\s@]+/gu, '[correo-redactado]');
}
