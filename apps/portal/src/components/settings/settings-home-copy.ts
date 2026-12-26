/** Textos del inicio de Configuración (spec 2026-12-26 §3 y §4). */
export const SETTINGS_HOME_COPY = {
  title: 'Configuración',
  subtitle: 'Lo que configures aquí aplica a toda la empresa.',
  pendingTitle: 'Por resolver',
  searchLabel: 'Buscar en la configuración',
  searchPlaceholder: 'Buscar: IVA, mora, logo, festivos…',
  noResultsHint: 'Prueba con otra palabra o elige una de estas.',
  noResultsChips: ['IVA', 'mora', 'logo', 'festivos', 'verificación'],
  showAll: 'Ver toda la configuración',
} as const;

export const pendingNoun = (total: number) => (total === 1 ? 'pendiente' : 'pendientes');
export const resultsCount = (total: number) =>
  `${total} ${total === 1 ? 'resultado' : 'resultados'}`;
