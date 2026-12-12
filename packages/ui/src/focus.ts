/**
 * Anillo de foco visible compartido (Firma iWana / WCAG 2.2 AA).
 * Usar en controles interactivos nativos o compuestos que no traigan focus ring propio.
 * Color único `--color-focus` (contrato DS 2026-12-08 §2.4): un solo token sirve a claro y oscuro.
 */
export const interactiveFocusClassName =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-dark-surface-2';

/** Foco de campo, sin desfase: borde 1 px + anillo 2 px (contrato DS 2026-12-08 §2.4). */
export const fieldFocusClassName =
  'focus-visible:outline-none focus-visible:border-focus focus-visible:ring-2 focus-visible:ring-focus';
