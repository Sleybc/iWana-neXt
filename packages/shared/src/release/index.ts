import releaseNotes from './release-notes.json';

export interface ReleaseNote {
  version: string;
  date: string;
  highlights: readonly string[];
}

/** Novedades por versión, de la más reciente a la más antigua. Fuente única del versionado. */
export const RELEASE_NOTES: readonly ReleaseNote[] = releaseNotes.releases;

const [latest] = RELEASE_NOTES;
if (!latest) throw new Error('release-notes.json no tiene versiones publicadas');

export const APP_VERSION: string = latest.version;
