/**
 * PreToolUse (Edit|Write|MultiEdit|NotebookEdit): bloquea ediciones en rutas que la
 * gobernanza reserva a humanos o a generadores. Solo cubre las herramientas de
 * edición; una escritura vía Bash no pasa por aquí.
 */

import { existsSync } from 'node:fs';

import { block, PROJECT_DIR, readHookInput, toolFilePath } from './lib/hook-input.mjs';
import { isMisplacedPrompt, protectedReason, VERSIONED_DOC } from './lib/protected-paths.mjs';

const input = await readHookInput();
const file = toolFilePath(input);
if (!file) process.exit(0);

const reason = protectedReason(file, PROJECT_DIR);
if (reason) block(`Bloqueado: ${reason} (${file})`);

if (isMisplacedPrompt(file)) {
  block(`Bloqueado: los prompts viven solo en docs/prompts/ (${file})`);
}

// Artefactos versionados: el 12-10 un Write reemplazó el informe T11 que otra sesión
// acababa de crear sobre el mismo checkout. Un Write solo crea; para cambiar, Edit.
if (input.tool_name === 'Write' && VERSIONED_DOC.test(file) && existsSync(file)) {
  block(
    `Bloqueado: ${file} ya existe y Write lo sobrescribiría entero. Usa Edit para cambiarlo, ` +
      'o la siguiente versión libre (-vX.Y) si es un documento nuevo; si otra sesión lo creó, ' +
      'repórtalo al orquestador.',
  );
}
