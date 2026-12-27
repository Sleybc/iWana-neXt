/**
 * Lecturas del inicio de Configuración guardadas 60 s en memoria (spec 2026-12-26 §2, D2).
 * La dueña de lo guardado es la pareja empresa y persona: otra sesión nunca lo recibe.
 */
export type SettingsSource =
  | 'priority'
  | 'profile'
  | 'tenantSettings'
  | 'sites'
  | 'hours'
  | 'accessProfiles'
  | 'tags'
  | 'slaPolicies'
  | 'workTemplates'
  | 'billingPolicy'
  | 'taxes';

const TTL_MS = 60_000;

let currentOwner: string | null = null;
const entries = new Map<SettingsSource, { at: number; value: Promise<unknown> }>();

export function readSettingsCache<T>(
  owner: string,
  source: SettingsSource,
  load: () => Promise<T>,
): Promise<T> {
  if (owner !== currentOwner) {
    entries.clear();
    currentOwner = owner;
  }

  const hit = entries.get(source);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value as Promise<T>;

  // Se guarda la promesa: dos filas con la misma fuente comparten la petición.
  const entry = { at: Date.now(), value: new Promise<T>((resolve) => resolve(load())) };
  entries.set(source, entry);
  entry.value.catch(() => {
    if (entries.get(source) === entry) entries.delete(source);
  });

  return entry.value;
}

/** Tras guardar una sección: su lectura y los pendientes dejan de valer. */
export function invalidateSettingsSource(source: SettingsSource): void {
  entries.delete(source);
  entries.delete('priority');
}

interface HomeView {
  query: string;
  scrollY: number;
}

let homeView: (HomeView & { owner: string }) | null = null;

/** Búsqueda y posición del inicio, para volver a ellas; solo en memoria. */
export function recallHomeView(owner: string): HomeView {
  return homeView?.owner === owner ? homeView : { query: '', scrollY: 0 };
}

export function rememberHomeView(owner: string, view: Partial<HomeView>): void {
  homeView = { ...recallHomeView(owner), ...view, owner };
}

/** Se llama al cambiar de sesión o de empresa. */
export function clearSettingsCache(): void {
  entries.clear();
  currentOwner = null;
  homeView = null;
}
