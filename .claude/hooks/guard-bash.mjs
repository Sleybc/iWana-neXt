/**
 * PreToolUse (Bash): complemento de guard-paths para comandos de shell, que no pasan
 * por las herramientas de edición. Todo se niega: un permissionDecision "ask" se ignora
 * en modo bypassPermissions (comprobado el 2026-10-09), así que la protección no puede
 * depender del modo. Lo destructivo pero legítimo lo ejecuta el usuario en su terminal.
 * Los patrones son una red, no una frontera de seguridad.
 */

import { existsSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import process from 'node:process';

import { deny, PROJECT_DIR, readHookInput } from './lib/hook-input.mjs';
import { isMisplacedPrompt, protectedReason, VERSIONED_DOC } from './lib/protected-paths.mjs';

const BY_USER = 'si es intencional, que el usuario lo ejecute en su terminal';

const RULES = [
  [
    /\bgit\s+(checkout\s+-b|switch\s+-c|worktree\s+add)\b/,
    'el proyecto trabaja siempre en main, sin ramas ni worktrees',
  ],
  [/\bgit\s+branch\s+(?!-)[\w./-]+/, 'el proyecto trabaja siempre en main, sin ramas'],
  [/--no-verify\b/, 'no se saltan husky ni commitlint'],
  [
    /\bgit\s+(push\b.*--force|reset\s+--hard|clean\s+-\w*f)/,
    `reescribe o descarta trabajo; ${BY_USER}`,
  ],
  [
    /\bdocker\s+(compose\b.*\bdown\b.*\s-v\b|volume\s+rm)\b/,
    `borra volúmenes de datos de desarrollo; ${BY_USER}`,
  ],
  [/\bmigration(:tenant)?:revert\b|\bdb:restore/, `revierte esquema o restaura datos; ${BY_USER}`],
  [
    /(^|[;&|(]\s*)(npm\s+(install|i|ci|add|remove|uninstall|update|run|test|exec|link)|yarn(\s+(install|add|remove|up|run|test|dlx))?)(\s|$)/m,
    'el repo usa exclusivamente pnpm',
  ],
];

// Turbo sin tope lanza todos los paquetes a la vez y satura el equipo.
const UNCAPPED_TASK =
  /(^|[;&|(]\s*)(pnpm\s+(run\s+)?(lint|typecheck|build)|(pnpm\s+(exec\s+)?)?turbo\s+(run\s+)?\w+)\b(?![^\n;&|]*--(concurrency|filter))/gm;
const UNCAPPED_REASON =
  'tarea de todo el monorepo sin tope: añade --concurrency=1 o acota con --filter';

// Comentario, separador (paréntesis incluidos) o palabra con sus comillas y escapes.
const SHELL_TOKEN =
  /(?<![^\s;&|()])#[^\n]*|[;&|\n()]|(?:\$'(?:\\[\s\S]|[^'\\])*'|"(?:\\[\s\S]|[^"\\])*"|'[^']*'|\\[\s\S]|[^\s;&|()"'\\])+/g;
const SEPARATOR = /^[;&|\n()]$/;
const SEARCH_COMMAND = /^([ef]?grep|rg|pgrep)$/;

// El cuerpo de un heredoc es texto (un informe, un mensaje de commit), no comandos.
// Salvo si alimenta a python o node: ese se revisa solo en busca de escrituras.
const HEREDOC_BODY = /<<-?\s*(['"]?)(\w+)\1([^\n]*)\n([\s\S]*?)\n\s*\2\s*(?=\n|$)/g;
const INTERPRETER = /\b(python[\d.]*|node)(?=\s)/;

// Ruta literal que un script Python o Node abre para escribir.
const SCRIPT_WRITES = [
  /\bopen\(\s*\\?['"]([^'"\\\n]+)\\?['"]\s*,\s*(?:mode\s*=\s*)?\\?['"][wax]/g,
  /['"]([^'"\\\n]+)\\?['"]\s*\)?\s*\.write_(?:text|bytes)\(/g,
  /\b(?:writeFile|appendFile)(?:Sync)?\(\s*\\?['"`]([^'"`\\\n]+)/g,
];

// `>` o `>>` seguido de su destino; `=>`, `->` y `>&2` no son redirecciones a un archivo.
// El destino es una palabra de shell completa (`"$CFG"/x`); una comilla seguida de espacio
// es el cierre de un texto como "<br>", no un destino.
const REDIRECT = /(?<![=>-])(>>?)\|?[ \t]*(?!["']\s)((?:"[^"\n]*"|'[^'\n]*'|[^\s"';&|()<>])+)/g;

/** Quita solo las comillas exteriores: las de dentro son del script de `bash -c`. */
const unquote = (token) =>
  token.replace(/"((?:\\.|[^"\\])*)"|'([^']*)'/g, (_, double, single) =>
    double === undefined ? single : double.replace(/\\(.)/g, '$1'),
  );

/** Palabras de cada comando simple, respetando las comillas. */
function segments(text) {
  const result = [[]];
  for (const [token] of text.matchAll(/[;&|\n]|(?:"(?:\\.|[^"\\])*"|'[^']*'|[^\s;&|"'])+/g)) {
    if (/^[;&|\n]$/.test(token)) result.push([]);
    else result.at(-1).push(unquote(token));
  }
  return result;
}

/** Desde el nombre del comando, sin asignaciones ni palabras reservadas delante. */
function commandWords(words) {
  const at = words.findIndex(
    (word) => !/^(\w+=.*|\{|!|then|do|else|if|while|until|time)$/.test(word),
  );
  return at < 0 ? [] : words.slice(at);
}

/** Vacía el texto entrecomillado de una búsqueda: es un patrón, no un comando. */
function maskSearchPatterns(text) {
  let words = [];
  return text.replace(SHELL_TOKEN, (token) => {
    if (token.startsWith('#')) return token;
    if (SEPARATOR.test(token)) {
      words = [];
      return token;
    }
    const [name, sub] = commandWords(words);
    words.push(unquote(token));
    if (!SEARCH_COMMAND.test(name) && !(name === 'git' && sub === 'grep')) return token;
    // Con `$(` o backticks las comillas sí ejecutan algo.
    return token.replace(/\\[\s\S]|"(?:\\[\s\S]|[^"\\])*"|'[^']*'/g, (part) =>
      part.startsWith('\\') || /\$\(|`/.test(part) ? part : "''",
    );
  });
}

// atajo: solo sigue `cd` con destino literal (sin variables, globs, `cd -`, pushd ni rutas
// /c/… de Git Bash); si por ahí se cuela una tarea de raíz, resolver ese caso.
function changeDirectory(from, target) {
  if (target === undefined) return process.env.HOME ?? null;
  if (target === '-' || /[$`*?[]/.test(target)) return null;
  const path = target.replace(/^~(?=\/|$)/, process.env.HOME ?? '~');
  return from === null && !isAbsolute(path) ? null : resolve(from ?? '/', path);
}

/** Directorio en el que está el shell al llegar a `position`; null si no se puede saber. */
function directoryAt(text, position, start) {
  let cwd = start;
  let words = [];
  const subshells = [];
  for (const { 0: token, index } of text.matchAll(SHELL_TOKEN)) {
    if (index >= position) break;
    if (token.startsWith('#')) continue;
    if (!SEPARATOR.test(token)) {
      words.push(unquote(token));
      continue;
    }
    const [name, ...args] = commandWords(words);
    words = [];
    if (name === 'cd') {
      cwd = changeDirectory(
        cwd,
        args.find((arg) => !/^-[LPe@]+$|^--$/.test(arg)),
      );
    }
    if (token === '(') subshells.push(cwd);
    if (token === ')' && subshells.length) cwd = subshells.pop();
  }
  return cwd;
}

/** pnpm y turbo actúan sobre el package.json más cercano hacia arriba. */
function inRoot(directory) {
  if (directory === null) return false;
  const root = resolve(PROJECT_DIR);
  let dir = resolve(directory);
  while (dir !== root && dir !== dirname(dir) && !existsSync(join(dir, 'package.json'))) {
    dir = dirname(dir);
  }
  return dir === root;
}

const uncappedInRoot = (text, cwd) =>
  [...text.matchAll(UNCAPPED_TASK)].some((match) =>
    inRoot(directoryAt(text, match.index + match[1].length, cwd)),
  );

/** Archivos que un `sed -i`, `perl -i`, `tee`, `cp` o `mv` puede tocar. */
function commandTargets(words) {
  const shell = words.findIndex((word) => /^(ba|z)?sh$/.test(basename(word)));
  const flag = words.findIndex((word, index) => index > shell && /^-[a-z]*c$/.test(word));
  if (shell >= 0 && flag >= 0) return segments(words[flag + 1] ?? '').flatMap(commandTargets);
  const at = words.findIndex((word) => /^(sed|perl|tee|cp|mv)$/.test(basename(word)));
  if (at < 0) return [];
  const name = basename(words[at]);
  const args = words.slice(at + 1);
  if (name === 'sed') {
    if (!args.some((arg) => /^(-[nErszu]*i|--in-place)/.test(arg))) return [];
    // Sin -e/-f, el primer argumento es el script, no un archivo.
    const script = args.some((arg) => /^-[nErszu]*[ef]/.test(arg))
      ? -1
      : args.findIndex((arg) => !arg.startsWith('-'));
    return args.filter((arg, index) => index !== script);
  }
  if (name === 'perl') {
    if (!args.some((arg) => /^-[0pnlwasE]*i/.test(arg))) return [];
    return args.filter((arg, index) => !/^-\w*e$/.test(args[index - 1] ?? ''));
  }
  return args;
}

function writeReason(command, scripts, cwd) {
  const shellWrites = [...command.matchAll(REDIRECT)].map(([, operator, file]) => ({
    operator,
    file: unquote(file),
  }));
  const files = [
    ...shellWrites.map(({ file }) => file),
    ...segments(command).flatMap(commandTargets),
    ...SCRIPT_WRITES.flatMap((pattern) => [...scripts.matchAll(pattern)].map((match) => match[1])),
  ];
  for (const file of files) {
    const reason = protectedReason(file.replaceAll('\\', '/'), PROJECT_DIR);
    if (reason) return `escritura por shell en ${file}: ${reason}`;
  }
  for (const { operator, file } of shellWrites) {
    if (isMisplacedPrompt(file)) return `los prompts viven solo en docs/prompts/ (${file})`;
    if (operator === '>' && VERSIONED_DOC.test(file) && existsSync(resolve(cwd, file))) {
      return `${file} ya existe y > lo sobrescribiría entero; usa Edit o la siguiente versión libre`;
    }
  }
  return undefined;
}

const input = await readHookInput();
const bodies = [];
const command = String(input.tool_input?.command ?? '').replace(
  HEREDOC_BODY,
  (match, quote, tag, rest, body, offset, whole) => {
    const opener = whole.slice(whole.lastIndexOf('\n', offset) + 1, offset) + rest;
    if (INTERPRETER.test(opener)) bodies.push(body);
    return `<<${tag}${rest}`;
  },
);
const scripts = [INTERPRETER.test(command) ? command : '', ...bodies].join('\n');

const cwd = input.cwd ?? PROJECT_DIR;
const masked = maskSearchPatterns(command);
const rule =
  RULES.find(([pattern]) => pattern.test(masked))?.[1] ??
  (uncappedInRoot(masked, cwd) ? UNCAPPED_REASON : undefined);
const reason = rule ?? writeReason(command, scripts, cwd);
// El registro no lleva la ruta del comando: de una escritura solo queda la categoría.
if (reason) deny(`guard-bash: ${reason}`, rule ?? 'escritura por shell protegida');
