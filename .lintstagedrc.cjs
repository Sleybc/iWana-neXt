/** @type {import('lint-staged').Config} */
/* Ejecuta linters solo sobre archivos staged del proyecto — pre-commit.
 * Scoped a código ejecutable y configuración raíz para excluir .agents/ y .opencode/ */
module.exports = {
  '{apps,packages,e2e}/**/*.{ts,tsx}': [
    'eslint --fix',
    'prettier --write',
    'node scripts/check-staged.mjs',
  ],
  '{apps,packages,scripts,nginx}/**/*.{json,yaml,yml,md}': [
    'prettier --write',
    'node scripts/check-staged.mjs',
  ],
  '*.{js,mjs,cjs,json,yaml,yml}': ['prettier --write'],
  // Superficies generadas: solo se comprueban (forma función: el sincronizador no recibe rutas).
  '{.claude/agents/*.md,.opencode/agents/*.md,.codex/agents/*.toml}': () =>
    'node scripts/sync-agents.mjs --check',
  '{.agents/skills,.claude/skills}/*/SKILL.md': () => 'node scripts/sync-skills.mjs --check',
  '{.agents/mcp/servers.json,.mcp.json,.opencode/opencode.json}': () =>
    'node scripts/sync-mcp.mjs --check',
};
