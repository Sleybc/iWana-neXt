/**
 * Rutas reservadas a humanos o a generadores. La comparten guard-paths (herramientas de
 * edición) y guard-bash (escrituras por shell).
 */

import { isAbsolute, relative, resolve } from 'node:path';

/** Ruta relativa a la raíz del repo con barras `/`; cadena vacía si el archivo queda fuera. */
function repoRelative(file, projectDir) {
  const rel = relative(projectDir, resolve(projectDir, file));
  return /^\.\.([\\/]|$)/.test(rel) || isAbsolute(rel) ? '' : rel.replaceAll('\\', '/');
}

const RULES = [
  [/(^|\/)\.env(?!.*\.example$)[^/]*$/, 'los .env reales se editan a mano; usa .env.example'],
  [
    /(^|\/)stable\.env(?!.*\.example$)([.~-][^/]*)?$/,
    'configuración del entorno estable: la edita el usuario',
  ],
  [/(^|\/)secrets\//, 'secrets/ no se edita desde Claude'],
  [
    /(^|\/)\.claude\/mcp-[a-z]+\.local\.env$/,
    'credencial local: la generan pnpm db:dev:readonly-role y pnpm dev:redis-readonly-user',
  ],
  [/(^|\/)pnpm-lock\.yaml$/, 'el lockfile solo cambia con pnpm install/add'],
  [
    /(^|\/)\.(opencode|codex)\/agents\//,
    'archivo generado: edita .claude/agents/ y corre pnpm sync:agents',
  ],
  [
    /(^|\/)\.claude\/skills\//,
    'puntero generado: edita .agents/skills/<skill>/SKILL.md y corre pnpm sync:skills',
    // Solo dentro del repo: ~/.claude/skills/ son skills personales, no punteros.
    'repo',
  ],
  [/(^|\/)\.mcp\.json$/, 'archivo generado: edita .agents/mcp/servers.json y corre pnpm sync:mcp'],
];

/** Motivo por el que no se puede escribir en `file`, o undefined. */
export function protectedReason(file, projectDir) {
  return RULES.find(([pattern, , scope]) =>
    pattern.test(scope === 'repo' ? repoRelative(file, projectDir) : file),
  )?.[1];
}

/** AGENTS.md → Documentation Rules: ningún prompt fuera de docs/prompts/. */
export function isMisplacedPrompt(file) {
  return /(^|\/)PROMPT-[^/]*\.md$/.test(file) && !file.includes('docs/prompts/');
}

export const VERSIONED_DOC = /(^|\/)docs\/(adrs|hlds|informes|plans|prds|prompts|specs)\/.+\.md$/;
