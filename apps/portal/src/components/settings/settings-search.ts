import type { SettingsArea, SettingsRow } from './settings-map';

export interface SettingsSearchMatch {
  row: SettingsRow;
  areaLabel: string;
  /** Sinónimo por el que se encontró, cuando no coincide por nombre ni área. */
  synonym?: string;
}

/** Sirven para buscar, pero nunca se escriben en pantalla (spec §4). */
const INTERNAL_SYNONYMS = new Set(['2fa', 'mfa']);

/** Sin tildes, mayúsculas ni espacios de más. */
export const normalize = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');

/** Busca por inicio de palabra en nombre, área y sinónimos; primero las coincidencias por nombre. */
export function searchSettings(
  areas: readonly SettingsArea[],
  query: string,
): SettingsSearchMatch[] {
  const needle = normalize(query);
  if (!needle) return [];

  const startsAWord = (text: string) => ` ${normalize(text)}`.includes(` ${needle}`);
  const byName: SettingsSearchMatch[] = [];
  const bySynonym: SettingsSearchMatch[] = [];

  for (const area of areas) {
    for (const row of area.items) {
      const match = { row, areaLabel: area.label };

      if (startsAWord(`${row.label} ${area.label}`)) {
        byName.push(match);
        continue;
      }

      const hits = row.synonyms.filter(startsAWord);
      if (hits.length === 0) continue;

      const visible = hits.find((synonym) => !INTERNAL_SYNONYMS.has(synonym));
      bySynonym.push(visible ? { ...match, synonym: visible } : match);
    }
  }

  return [...byName, ...bySynonym];
}
