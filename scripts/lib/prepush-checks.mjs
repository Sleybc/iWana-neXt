/**
 * Comprobaciones puras del gate local previo al push (`pnpm prepush`). Cada una
 * reproduce, sin red ni servicios, un rojo de CI del 2026-12-14:
 *
 * - spec `portal-*` con API real sin parte en `e2e/r41-shards.json` (mismo validador que
 *   R4.1) o número de specs `portal-*` distinto del declarado (ADR-122);
 * - migración tenant con columnas de texto fuera del manifiesto D-BT-10;
 * - `selectOption` sobre el `Select` del DS (no es un `<select>` nativo);
 * - sondeos «dos lecturas iguales» y envoltorios `async` de una promesa anclada.
 *
 * Sin dependencias fuera de Node; el orquestador (`scripts/prepush.mjs`) lee los
 * archivos y estas funciones solo reciben texto.
 */
import { posix } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import { validateManifest, verifyManifestCoverage } from './e2e-r41-shards.mjs';

// ── Cambios ──────────────────────────────────────────────────────────────────

/** `git diff --name-status -M` → `[{ status, path, oldPath }]`. */
export function parseNameStatus(text) {
  return String(text)
    .split(/\r?\n/u)
    .filter(Boolean)
    .map((line) => {
      const [code, first, second] = line.split('\t');
      const status = code[0];
      return status === 'R' || status === 'C'
        ? { status, path: second, oldPath: first }
        : { status, path: first, oldPath: null };
    });
}

// Archivos de la raíz que afectan a todos los paquetes (turbo.json globalDependencies y config compartida).
const GLOBAL_FILES = new Set([
  '.npmrc',
  'eslint.config.js',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'turbo.json',
  'tsconfig.json',
  'tsconfig.base.json',
]);

/**
 * ¿Un `package.json` cambió solo en `version`? Compara el JSON de base y head (no el texto:
 * el orden de las claves o los espacios no cuentan). Falso si falta alguno (nuevo o borrado)
 * o no es JSON.
 */
export function isVersionOnlyChange(baseText, headText) {
  if (baseText == null || headText == null) return false;
  try {
    const { version: _base, ...base } = JSON.parse(baseText);
    const { version: _head, ...head } = JSON.parse(headText);
    return isDeepStrictEqual(base, head);
  } catch {
    return false;
  }
}

/** Quita de los cambios los `package.json` modificados que solo cambiaron de versión. */
export function dropVersionOnlyChanges(changes, readBase, readHead) {
  return changes.filter(
    (change) =>
      !(
        change.status === 'M' &&
        posix.basename(change.path) === 'package.json' &&
        isVersionOnlyChange(readBase(change.path), readHead(change.path))
      ),
  );
}

/**
 * Paquetes del workspace tocados por los cambios. `packageDirs` es `{ dir: name }`
 * (p. ej. `{ 'apps/api': '@iwana/api' }`). Un cambio global o en `packages/config`
 * marca `all`.
 */
export function packagesForChanges(changes, packageDirs) {
  const names = new Set();
  let all = false;
  for (const change of changes) {
    for (const path of [change.path, change.oldPath].filter(Boolean)) {
      if (GLOBAL_FILES.has(path) || path.startsWith('packages/config/')) {
        all = true;
        continue;
      }
      const dir = Object.keys(packageDirs).find((candidate) => path.startsWith(`${candidate}/`));
      if (dir) names.add(packageDirs[dir]);
    }
  }
  return { all, names: [...names].sort() };
}

// ── R4.1: specs del portal asignados ──────────────────────────────────────────

const PORTAL_SPEC = /(^|\/)portal-[^/]*\.spec\.ts$/u;

/**
 * Specs `-live` y ya asignados frente al manifiesto: el mismo `verifyManifestCoverage`
 * que corre el provisionador de R4.1 con el listado de Playwright, aquí con el árbol del commit.
 * Devuelve la lista de problemas (vacía si cuadra).
 */
export function checkR41Assignment(specPaths, manifestText) {
  let info;
  try {
    const manifest = JSON.parse(manifestText);
    info = { manifest, ...validateManifest(manifest) };
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)];
  }
  const listed = specPaths
    .filter((path) => path.startsWith('e2e/tests/') && PORTAL_SPEC.test(path))
    .filter((path) => isLiveSpec(path) || info.shardByFile.has(posix.basename(path)))
    .map((path) => ({ file: posix.basename(path) }));
  try {
    verifyManifestCoverage(info, listed);
    return [];
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)];
  }
}

const REAL_API_USE =
  /\bprocess\.env(?:\.|\[\s*['"`])(?:E2E_(?![A-Z0-9_]*_DIR\b)[A-Z0-9_]+|API_BASE_URL|DB_[A-Z0-9_]+)|\}\s*=\s*process\.env\b|from\s+['"][^'"]*(?:disposable-tenant|cierre-venta-live)[^'"]*['"]/u;

/** Specs `portal-*` ({ path, source }) que el reparto no protege: conteo distinto o API real sin asignar. */
export function checkPortalSpecs(specs, manifest) {
  const assigned = new Set(manifest.files.map((entry) => entry.file));
  const portal = specs.filter(
    ({ path }) => path.startsWith('e2e/tests/') && PORTAL_SPEC.test(path),
  );
  const problems = portal
    .filter(({ path, source }) => !assigned.has(posix.basename(path)) && REAL_API_USE.test(source))
    .map(({ path }) => `${posix.basename(path)} usa la API real y no está en e2e/r41-shards.json`);
  if (portal.length !== manifest.portal?.specs) {
    problems.push(
      `hay ${portal.length} specs portal-* y portal.specs dice ${manifest.portal?.specs}: si el cambio es intencional, actualiza el número y portal.reason`,
    );
  }
  return problems;
}

// ── D-BT-10: manifiesto de columnas de texto ─────────────────────────────────

// Tipos que el predicado de `liveTextColumns` NO cuenta como texto. Todo lo demás
// (varchar, text, char, json, jsonb, inet, arrays y enums) sí cuenta.
const NON_TEXT_TYPES = new Set([
  'uuid',
  'int',
  'int2',
  'int4',
  'int8',
  'integer',
  'smallint',
  'bigint',
  'serial',
  'serial4',
  'serial8',
  'bigserial',
  'smallserial',
  'numeric',
  'decimal',
  'real',
  'double',
  'float',
  'float4',
  'float8',
  'boolean',
  'bool',
  'date',
  'time',
  'timetz',
  'timestamp',
  'timestamptz',
  'interval',
  'bytea',
  'money',
  'cidr',
  'macaddr',
  'tsvector',
  'oid',
]);
const TABLE_CONSTRAINTS = /^(constraint|primary|unique|check|foreign|exclude|like)\b/iu;

function stripIdentifier(raw) {
  const last = raw.split('.').at(-1) ?? raw;
  return last.replace(/^"|"$/gu, '').toLowerCase();
}

function isTextType(rawType) {
  const type = rawType.trim().toLowerCase();
  if (/\[\]/u.test(type) || /^\w+\s+array\b/u.test(type)) return true;
  const base = type.split(/[\s(]/u)[0].replace(/^"|"$/gu, '');
  return !NON_TEXT_TYPES.has(base);
}

function splitTopLevel(text) {
  const parts = [];
  let depth = 0;
  let current = '';
  let quote = null;
  for (const char of text) {
    if (quote) {
      if (char === quote) quote = null;
    } else if (char === "'" || char === '"') {
      quote = char;
    } else if (char === '(') {
      depth += 1;
    } else if (char === ')') {
      depth -= 1;
    } else if (char === ',' && depth === 0) {
      parts.push(current.trim());
      current = '';
      continue;
    }
    current += char;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function closingParen(text, openIndex) {
  let depth = 0;
  for (let index = openIndex; index < text.length; index += 1) {
    if (text[index] === '(') depth += 1;
    else if (text[index] === ')') {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

/** Cuerpo de `up()` de una migración TypeORM (sin `down()`). */
export function upBody(source) {
  const start = source.search(/\basync\s+up\s*\(/u);
  if (start === -1) return '';
  const end = source.slice(start).search(/\basync\s+down\s*\(/u);
  return end === -1 ? source.slice(start) : source.slice(start, start + end);
}

const IDENT = String.raw`(?:"[^"]+"|[\w$]+|\$\{[^}]+\})(?:\.(?:"[^"]+"|[\w$]+|\$\{[^}]+\}))*`;

/**
 * Columnas que el `up()` de una migración tenant crea, borra o renombra.
 * `// atajo:` analiza el SQL literal; una tabla o columna interpolada (`${…}`) va a
 * `unparsed` y el gate pide correr la integración contra PostgreSQL (CI o `--db`).
 */
export function migrationColumnChanges(source) {
  // `${NOMBRE}` de una constante literal del mismo archivo se resuelve antes de analizar.
  const constants = new Map(
    [...source.matchAll(/\bconst\s+([\w$]+)\s*=\s*(['"])([\w.]+)\2/gu)].map((match) => [
      match[1],
      match[3],
    ]),
  );
  const sql = upBody(source).replace(/\$\{\s*([\w$]+)\s*\}/gu, (whole, name) =>
    constants.has(name) ? constants.get(name) : whole,
  );
  const added = [];
  const dropped = [];
  const renamed = [];
  const unparsed = [];

  for (const match of sql.matchAll(
    new RegExp(String.raw`create\s+table\s+(?:if\s+not\s+exists\s+)?(${IDENT})\s*\(`, 'giu'),
  )) {
    const open = match.index + match[0].length - 1;
    const close = closingParen(sql, open);
    const table = match[1];
    if (table.includes('${')) {
      unparsed.push(`CREATE TABLE ${table}`);
      continue;
    }
    for (const definition of splitTopLevel(sql.slice(open + 1, close))) {
      if (!definition || TABLE_CONSTRAINTS.test(definition)) continue;
      const column = /^("[^"]+"|[\w$]+)\s+(.+)$/su.exec(definition);
      if (!column) continue;
      added.push({
        table: stripIdentifier(table),
        column: stripIdentifier(column[1]),
        text: isTextType(column[2]),
      });
    }
  }

  for (const match of sql.matchAll(
    new RegExp(
      String.raw`alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(${IDENT})\s+([\s\S]*?)(?:;|\x60|'\s*\)|$)`,
      'giu',
    ),
  )) {
    const table = match[1];
    const actions = splitTopLevel(match[2]);
    for (const action of actions) {
      const add =
        /^add\s+(?:column\s+)?(?:if\s+not\s+exists\s+)?("[^"]+"|[\w$]+|\$\{[^}]+\})\s+(.+)$/isu.exec(
          action,
        );
      const drop = /^drop\s+column\s+(?:if\s+exists\s+)?("[^"]+"|[\w$]+|\$\{[^}]+\})/iu.exec(
        action,
      );
      const rename = /^rename\s+column\s+("[^"]+"|[\w$]+)\s+to\s+("[^"]+"|[\w$]+)/iu.exec(action);
      const isConstraint = add && /^(constraint|primary|unique|check|foreign)$/iu.test(add[1]);
      if ((add || drop || rename) && (table.includes('${') || (add ?? drop)?.[1]?.includes('${'))) {
        unparsed.push(`ALTER TABLE ${table} ${action.split(/\s+/u).slice(0, 3).join(' ')}`);
        continue;
      }
      if (add && !isConstraint) {
        added.push({
          table: stripIdentifier(table),
          column: stripIdentifier(add[1]),
          text: isTextType(add[2]),
        });
      } else if (drop) {
        dropped.push({ table: stripIdentifier(table), column: stripIdentifier(drop[1]) });
      } else if (rename) {
        renamed.push({
          table: stripIdentifier(table),
          from: stripIdentifier(rename[1]),
          to: stripIdentifier(rename[2]),
        });
      }
    }
  }
  return { added, dropped, renamed, unparsed };
}

/** Claves `tabla.columna` del manifiesto TS (`t: '…'` seguido de `c: '…'`). */
export function manifestKeys(manifestSource) {
  return [...manifestSource.matchAll(/\bt:\s*'([^']+)'\s*,\s*c:\s*'([^']+)'/gu)].map(
    (match) => `${match[1]}.${match[2]}`,
  );
}

export function expectedManifestSize(specSource) {
  const match = /const\s+EXPECTED_MANIFEST_SIZE\s*=\s*(\d+)/u.exec(specSource);
  return match ? Number(match[1]) : null;
}

/**
 * Manifiesto D-BT-10 frente a las migraciones tenant cambiadas. `migrations` es
 * `[{ path, source }]`. Devuelve `{ problems, notes }`.
 */
export function checkErasureManifest({ migrations, manifestSource, specSource }) {
  const problems = [];
  const notes = [];
  const keys = manifestKeys(manifestSource);
  const declared = new Set(keys);
  const expected = expectedManifestSize(specSource);

  if (keys.length !== declared.size) {
    problems.push(`el manifiesto D-BT-10 repite ${keys.length - declared.size} entradas`);
  }
  if (expected === null) {
    problems.push('no se encontró EXPECTED_MANIFEST_SIZE en text-erasure-coverage');
  } else if (keys.length !== expected) {
    problems.push(
      `el manifiesto D-BT-10 tiene ${keys.length} entradas y EXPECTED_MANIFEST_SIZE dice ${expected}`,
    );
  }

  for (const { path, source } of migrations) {
    const { added, dropped, renamed, unparsed } = migrationColumnChanges(source);
    const name = posix.basename(path);
    for (const column of added.filter((entry) => entry.text)) {
      const key = `${column.table}.${column.column}`;
      if (!declared.has(key)) {
        problems.push(`${name}: la columna de texto ${key} no está en text-erasure-manifest.ts`);
      }
    }
    for (const column of dropped) {
      const key = `${column.table}.${column.column}`;
      if (declared.has(key)) {
        problems.push(`${name}: ${key} se borra y sigue en text-erasure-manifest.ts`);
      }
    }
    for (const column of renamed) {
      const from = `${column.table}.${column.from}`;
      const to = `${column.table}.${column.to}`;
      if (declared.has(from)) {
        problems.push(`${name}: ${from} se renombra a ${to}; actualizar el manifiesto`);
      }
    }
    for (const statement of unparsed) {
      notes.push(
        `${name}: ${statement} usa nombres interpolados; lo cubre la integración (CI o --db)`,
      );
    }
  }
  return { problems, notes };
}

// ── E2E: selectOption sobre el Select del DS ─────────────────────────────────

const LABEL_IN_STATEMENT =
  /getBy(?:Label|Role)\(\s*(?:'combobox'\s*,\s*\{\s*name:\s*)?(['"`])((?:(?!\1).)+)\1/u;

/**
 * Llamadas `.selectOption(` en un spec cuyo control no es un `<select>` nativo.
 * `findSources(label)` devuelve los fuentes de la app que contienen ese texto
 * (`[{ path, source }]`). Un control es nativo si algún fuente que lo nombra
 * pinta `<select`. Sin etiqueta reconocible, se exige la marca
 * `// prepush: select nativo` en la línea.
 */
export function findSelectOptionMisuse(specPath, specSource, findSources) {
  const problems = [];
  const lines = specSource.split(/\r?\n/u);
  lines.forEach((line, index) => {
    if (!/\.selectOption\(/u.test(line) || /prepush:\s*select nativo/u.test(line)) return;
    // La sentencia puede empezar unas líneas antes (`page\n  .getByLabel(…)\n  .selectOption(…)`).
    const window = lines.slice(Math.max(0, index - 4), index + 1).join(' ');
    const head = window.slice(0, window.lastIndexOf('.selectOption('));
    const label = LABEL_IN_STATEMENT.exec(head.slice(head.lastIndexOf(';') + 1))?.[2];
    const where = `${specPath}:${index + 1}`;
    if (!label) {
      problems.push(
        `${where}: selectOption sin etiqueta reconocible; el Select del DS no es nativo: usar chooseSelectOption (e2e/tests/helpers/select-option.ts) o marcar «// prepush: select nativo»`,
      );
      return;
    }
    const sources = findSources(label);
    if (!sources.some((file) => /<select\b/u.test(file.source))) {
      problems.push(
        `${where}: selectOption sobre «${label}», que no es un <select> nativo (Select del DS): usar chooseSelectOption`,
      );
    }
  });
  return problems;
}

// ── Patrones inestables ──────────────────────────────────────────────────────

function closingBrace(text, openIndex) {
  let depth = 0;
  for (let index = openIndex; index < text.length; index += 1) {
    if (text[index] === '{') depth += 1;
    else if (text[index] === '}') {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return text.length;
}

function lineAt(text, index) {
  return text.slice(0, index).split('\n').length;
}

/**
 * Patrón 1 (11c582ab): un `expect.poll`/`toPass` que da por estable un valor cuando
 * dos lecturas seguidas coinciden (variable externa comparada y reasignada en el
 * sondeo). Una transición tarda frames en arrancar: esperar `getAnimations()` vacío.
 */
export function findConsecutiveReadingPolls(path, source) {
  const hits = [];
  for (const match of source.matchAll(/expect\s*\.poll\s*\(|\.toPass\s*\(/gu)) {
    const open = match.index + match[0].length - 1;
    const body = source.slice(open, closingParen(source, open) + 1);
    for (const assignment of body.matchAll(/(?<![\w.$])([A-Za-z_$][\w$]*)\s*=(?![=>])/gu)) {
      const name = assignment[1];
      if (new RegExp(String.raw`\b(?:let|const|var)\s+${name}\b`, 'u').test(body)) continue;
      if (
        new RegExp(String.raw`(?:===?|!==?)\s*${name}\b|\b${name}\s*(?:===?|!==?)`, 'u').test(body)
      ) {
        hits.push(
          `${path}:${lineAt(source, match.index)}: sondeo de «dos lecturas iguales» (${name})`,
        );
        break;
      }
    }
  }
  return hits;
}

const FUNCTION_DECLARATION =
  /(?:(async\s+)?function\s+([\w$]+)\s*(?:<[^>]*>)?\s*\(|const\s+([\w$]+)\s*=\s*(async\s*)?(?:<[^>()]*>)?\s*\()/gu;

function declaredFunctions(source) {
  const functions = [];
  for (const match of source.matchAll(FUNCTION_DECLARATION)) {
    const name = match[2] ?? match[3];
    const isAsync = Boolean(match[1] ?? match[4]);
    const close = closingParen(source, match.index + match[0].length - 1);
    if (close === -1) continue;
    let bodyStart;
    if (match[3]) {
      const arrow = /^\s*(?::[^=]*)?=>\s*/u.exec(source.slice(close + 1, close + 300));
      if (!arrow) continue;
      bodyStart = close + 1 + arrow[0].length;
    } else {
      // Prettier abre el cuerpo con `{` al final de línea; un tipo de retorno `{ … }` no.
      const brace = /\{[ \t]*\r?\n/gu;
      brace.lastIndex = close + 1;
      bodyStart = brace.exec(source)?.index ?? -1;
      if (bodyStart === -1) continue;
    }
    const body =
      source[bodyStart] === '{'
        ? source.slice(bodyStart + 1, closingBrace(source, bodyStart))
        : `return ${source.slice(bodyStart, source.indexOf('\n', bodyStart))}`;
    functions.push({ name, isAsync, body, index: match.index });
  }
  return functions;
}

/**
 * Patrón 2 (0d8a1dcb): en un spec que ancla sus promesas (`void p.catch(() => {})`),
 * una función `async` que devuelve la llamada al ayudante que ancla crea otra promesa
 * sin anclar. Si rechaza antes de que el test le enganche `rejects`, Node la reporta
 * sin handler. Devuelve las funciones; el llamador decide si el sitio de uso la ancla.
 */
export function findAsyncAnchoredWrappers(path, source) {
  if (!/\.catch\(/u.test(source)) return [];
  const functions = declaredFunctions(source);
  const anchors = new Set(
    functions
      .filter(
        (fn) => /void\s+[\w$.]+\.catch\(\s*\(\)\s*=>/u.test(fn.body) && /\breturn\s/u.test(fn.body),
      )
      .map((fn) => fn.name),
  );
  if (anchors.size === 0) return [];
  const hits = [];
  for (const fn of functions) {
    if (!fn.isAsync || anchors.has(fn.name)) continue;
    const call = [...fn.body.matchAll(/\breturn\s+(?:await\s+)?([\w$]+)\s*(?:<[^>]*>)?\(/gu)].find(
      (match) => anchors.has(match[1]),
    );
    if (call) {
      hits.push({ path, line: lineAt(source, fn.index), name: fn.name, anchor: call[1] });
    }
  }
  return hits;
}

/**
 * Sitios donde el resultado de un envoltorio `async` se guarda sin anclar
 * (`x = wrapper(…)` sin `await` ni `anchored(`): ahí la promesa queda en vuelo
 * mientras el test espera otra cosa.
 */
export function findUnanchoredWrapperUses(source, wrapperNames, anchorNames = ['anchored']) {
  const hits = [];
  for (const name of wrapperNames) {
    const pattern = new RegExp(String.raw`(?<![\w$.])([\w$]+)\s*=\s*${name}\s*\(`, 'gu');
    for (const match of source.matchAll(pattern)) {
      const before = source.slice(Math.max(0, match.index - 40), match.index);
      if (anchorNames.some((anchor) => before.endsWith(`${anchor}(`))) continue;
      hits.push({ line: lineAt(source, match.index), name, variable: match[1] });
    }
  }
  return hits;
}

// ── E2E afectados ────────────────────────────────────────────────────────────

/**
 * Ruta pública de un archivo de `apps/<app>/src/app/**`: sin grupos `(…)`, sin
 * `page`/`layout`, y cortada en el primer segmento dinámico (`[id]`).
 */
export function routeFromAppFile(path) {
  const match = /^apps\/(portal|web)\/src\/app\/(.*)$/u.exec(path);
  if (!match) return null;
  const segments = [];
  for (const segment of match[2].split('/').slice(0, -1)) {
    if (/^\(.*\)$/u.test(segment) || segment.startsWith('@') || segment.startsWith('_')) continue;
    if (segment.startsWith('[')) break;
    segments.push(segment);
  }
  return { app: match[1], route: `/${segments.join('/')}` };
}

function moduleStem(path) {
  return path.replace(/\.(tsx?|jsx?|mjs|cjs)$/u, '').replace(/\/index$/u, '');
}

/**
 * Specs E2E afectados por los cambios.
 * `// atajo: mapeo por ruta e importadores (3 niveles) dentro de la app; no ve
 * dependencias por contexto, estilos ni datos del API. Subir a un grafo de
 * módulos (p. ej. el de Next) si se escapan regresiones.`
 *
 * @param {{ changed: string[], specs: Array<{ path: string, source: string }>,
 *   appFiles: Array<{ path: string, source: string }> }} input
 * @returns {Map<string, string>} spec → motivo
 */
export function affectedSpecs({ changed, specs, appFiles }) {
  const reasons = new Map();
  const add = (spec, reason) => {
    if (!reasons.has(spec)) reasons.set(spec, reason);
  };
  const specPaths = new Set(specs.map((spec) => spec.path));

  // 1. Specs y ayudantes de e2e cambiados.
  for (const path of changed) {
    if (specPaths.has(path)) add(path, 'spec cambiado');
    if (path.startsWith('e2e/tests/') && !path.endsWith('.spec.ts') && /\.ts$/u.test(path)) {
      const stem = posix.basename(moduleStem(path));
      for (const spec of specs) {
        if (new RegExp(String.raw`from\s+['"][^'"]*\/${stem}['"]`, 'u').test(spec.source)) {
          add(spec.path, `importa ${posix.basename(path)}`);
        }
      }
    }
  }

  // 2. Código de app y del DS → archivos de ruta que lo importan → specs que visitan la ruta.
  const uiChanges = changed.filter(
    (path) =>
      /^(apps\/(portal|web)|packages\/ui)\/src\/.*\.(tsx?|css)$/u.test(path) &&
      !/\.(spec|test)\.tsx?$/u.test(path),
  );
  const routeFiles = new Map();
  for (const path of uiChanges) {
    // Un cambio de una app solo alcanza archivos de esa app; uno del DS, a las dos.
    const ownApp = /^apps\/(portal|web)\//u.exec(path)?.[0];
    const candidates = ownApp ? appFiles.filter((file) => file.path.startsWith(ownApp)) : appFiles;
    let frontier = [path];
    const seen = new Set(frontier);
    for (let depth = 0; depth < 4 && frontier.length > 0; depth += 1) {
      const next = [];
      for (const current of frontier) {
        const route = routeFromAppFile(current);
        if (route) routeFiles.set(`${route.app}:${route.route}`, { ...route, origin: path });
        const stem = posix.basename(moduleStem(current));
        const exported = current.startsWith('packages/ui/') ? stem : null;
        for (const file of candidates) {
          if (seen.has(file.path)) continue;
          const importsPath = new RegExp(
            String.raw`from\s+['"][^'"]*\/${stem}(?:\/index)?['"]`,
            'u',
          );
          const importsExport =
            exported &&
            new RegExp(
              String.raw`import\s*\{[^}]*\b${exported}\b[^}]*\}\s*from\s+['"]@iwana\/ui`,
              'u',
            );
          if (importsPath.test(file.source) || (importsExport && importsExport.test(file.source))) {
            seen.add(file.path);
            next.push(file.path);
          }
        }
      }
      frontier = next;
    }
  }
  for (const { app, route, origin } of routeFiles.values()) {
    for (const spec of specs) {
      const name = posix.basename(spec.path);
      const appOfSpec = name.startsWith('portal-') ? 'portal' : 'web';
      if (appOfSpec !== app) continue;
      const literal = route === '/' ? null : route;
      if (
        literal &&
        new RegExp(String.raw`['"\x60]${literal}(?:[/?'"\x60]|$)`, 'u').test(spec.source)
      ) {
        add(spec.path, `visita ${route} (${posix.basename(origin)})`);
      }
    }
  }
  return reasons;
}

/** Spec que necesita la API real de R4.1 (por nombre). */
export function isLiveSpec(path) {
  return /-live\.spec\.ts$/u.test(path);
}

/** Línea de conteo de Jest (`Tests: 1 failed, 3 passed, 4 total`) → números. */
export function parseJestTotals(output) {
  const totals = { passed: 0, failed: 0, skipped: 0, total: 0, suites: 0, failedSuites: 0 };
  for (const line of String(output).split(/\r?\n/u)) {
    const tests = /Tests:\s+(.*\d+ total)/u.exec(line);
    if (tests) {
      for (const key of ['passed', 'failed', 'skipped', 'total']) {
        totals[key] += Number(new RegExp(String.raw`(\d+) ${key}`, 'u').exec(tests[1])?.[1] ?? 0);
      }
    }
    const suites = /Test Suites:\s+(.*\d+ total)/u.exec(line);
    if (suites) {
      totals.suites += Number(/(\d+) total/u.exec(suites[1])?.[1] ?? 0);
      totals.failedSuites += Number(/(\d+) failed/u.exec(suites[1])?.[1] ?? 0);
    }
  }
  return totals;
}

// ── Diff y selección por texto visible ───────────────────────────────────────

/**
 * `git diff -U0` → `[{ path, removed, added }]`, con `{ line, text }` por línea
 * (`removed` con el número del archivo viejo; `added`, del nuevo) y `hunks`
 * `{ start, count, removedText }` sobre el archivo nuevo (`count` 0 = solo borrado).
 */
export function parseUnifiedDiff(text) {
  const files = [];
  let file = null;
  let oldLine = 0;
  let newLine = 0;
  let hunk = null;
  for (const raw of String(text).split(/\r?\n/u)) {
    if (raw.startsWith('diff --git ')) {
      file = { path: null, removed: [], added: [], hunks: [] };
      files.push(file);
      hunk = null;
    } else if (!file) {
      continue;
    } else if (raw.startsWith('--- ') && !hunk) {
      if (raw !== '--- /dev/null') file.path = raw.slice(6);
    } else if (raw.startsWith('+++ ') && !hunk) {
      if (raw !== '+++ /dev/null') file.path = raw.slice(6);
    } else if (raw.startsWith('@@')) {
      const match = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/u.exec(raw);
      if (!match) continue;
      oldLine = Number(match[1]);
      newLine = Number(match[3]);
      hunk = { start: newLine, count: Number(match[4] ?? 1), removedText: [] };
      file.hunks.push(hunk);
    } else if (hunk && raw.startsWith('-')) {
      file.removed.push({ line: oldLine, text: raw.slice(1) });
      hunk.removedText.push(raw.slice(1));
      oldLine += 1;
    } else if (hunk && raw.startsWith('+')) {
      file.added.push({ line: newLine, text: raw.slice(1) });
      newLine += 1;
    }
  }
  return files.filter((entry) => entry.path);
}

const CODE_KEYWORD =
  /^(?:return|import|export|const|let|var|if|else|for|while|case|default|break|continue|type|interface|function|async|await|throw|from|as|new|try|catch|finally|class|extends|implements|void|public|private|static|use)\b/u;
const KEY_COMPARISON = /(?:\bcase\s*|[!=]==?\s*|\bincludes\(\s*)$/u;
const KEY_NAMES =
  /^(?:Home|End|Enter|Escape|Tab|Space|Delete|Backspace|Arrow(?:Up|Down|Left|Right)|Page(?:Up|Down)|Shift|Control|Alt|Meta)$/u;
const TAILWIND_WORD =
  /^(?:flex|grid|block|inline|hidden|relative|absolute|fixed|sticky|static|border|rounded|shadow|truncate|italic|underline|uppercase|lowercase|capitalize|container|transition|contents|table)$/u;

/** Texto de usuario plausible (no clase CSS, ruta, identificador ni clave técnica). */
function isVisibleText(raw) {
  const text = raw.replace(/\s+/gu, ' ').trim();
  if (text.length < 4 || text.length > 140 || !/\p{L}{3}/u.test(text)) return false;
  if (/[\\/@]|\.(?:tsx?|jsx?|css|json|mjs|svg|png)\b|^https?:|^#|\$\{|=>|[{}]/u.test(text)) {
    return false;
  }
  const tokens = text.split(' ');
  if (tokens.length === 1 && /^[a-z]/u.test(text)) return false; // 'button', 'submit', claves
  if (tokens.length === 1 && /^[A-Z0-9_]+$/u.test(text)) return false; // CONSTANTES
  if (tokens.length === 1 && /^[A-Za-z]+[A-Z][A-Za-z]*$/u.test(text) && /[a-z]/u.test(text)) {
    return false; // camelCase / PascalCase de un solo token
  }
  const classLike = tokens.every((token) => /^[a-z0-9!#.%:_[\]/-]+$/u.test(token));
  if (classLike && tokens.some((token) => /[-:_[\]/%]/u.test(token) || TAILWIND_WORD.test(token))) {
    return false;
  }
  return true;
}

/**
 * Textos que el usuario ve en una línea de código de UI: texto JSX entre etiquetas,
 * línea de texto suelto dentro de JSX y literales de cadena (`aria-label="…"`,
 * `'…'`, plantillas sin `${}`; con `${}` se toman los tramos fijos).
 * `// atajo: heurística por línea; no ve texto armado en varias líneas ni en
 * constantes lejanas. Subir a un AST si se escapan casos.`
 */
export function visibleTexts(line) {
  const out = new Set();
  if (/^\s*(?:\*|\/\*|\/\/)/u.test(line)) return [];
  const code = line.replace(/\/\/.*$/u, '');
  const trimmed = code.trim();
  const add = (candidate) => {
    if (isVisibleText(candidate)) out.add(candidate.replace(/\s+/gu, ' ').trim());
  };
  for (const match of code.matchAll(/>([^<>{}]+)</gu)) add(match[1]);
  // Texto suelto dentro de JSX; `Badge,` de un import o una lista no es texto.
  if (
    trimmed &&
    !CODE_KEYWORD.test(trimmed) &&
    !/[<>{}=;()[\]`'",:]$|[<>{}=;()[\]`'"]/u.test(trimmed) &&
    /^[\p{L}\d¿¡]/u.test(trimmed)
  ) {
    add(trimmed);
  }
  for (const match of code.matchAll(/(['"`])((?:\\.|(?!\1).)*)\1/gu)) {
    // `case 'Home':` o `key === 'Enter'` comparan claves, no pintan texto.
    if (KEY_COMPARISON.test(code.slice(0, match.index)) || KEY_NAMES.test(match[2])) continue;
    for (const piece of match[2].split(/\$\{[^}]*\}/u)) add(piece);
  }
  return [...out];
}

const UI_SOURCE = /^(apps\/(portal|web)|packages\/ui)\/src\/.*\.tsx?$/u;

/**
 * Textos visibles en las líneas borradas o cambiadas del código de UI.
 * `diffs` sale de `parseUnifiedDiff`. Devuelve `Map<texto, { apps, files }>`;
 * el código del DS (`packages/ui`) alcanza a las dos apps.
 */
export function changedUiTexts(diffs) {
  const texts = new Map();
  for (const diff of diffs) {
    if (!UI_SOURCE.test(diff.path) || /\.(spec|test)\.tsx?$/u.test(diff.path)) continue;
    const app = /^apps\/(portal|web)\//u.exec(diff.path)?.[1];
    const apps = app ? [app] : ['portal', 'web'];
    for (const { text } of [...diff.removed, ...diff.added]) {
      for (const visible of visibleTexts(text)) {
        const entry = texts.get(visible) ?? { apps: new Set(), files: new Set() };
        apps.forEach((name) => entry.apps.add(name));
        entry.files.add(posix.basename(diff.path));
        texts.set(visible, entry);
      }
    }
  }
  return texts;
}

const normalizeText = (value) => value.normalize('NFC').toLowerCase().replace(/\s+/gu, ' ');
const specApp = (path) => (posix.basename(path).startsWith('portal-') ? 'portal' : 'web');

/**
 * E2E que se corren aquí y los que quedan para CI.
 *
 * Seleccionados: specs cambiados, specs que importan un ayudante de `e2e/tests`
 * cambiado y specs de la misma app que mencionan un texto visible de las líneas
 * borradas o cambiadas de la UI. Un texto que menciona más de `maxSpecsPerText`
 * specs es genérico («Guardar») y no selecciona por sí solo: se nombra aparte.
 * Diferidos: el resto de `affectedSpecs` (por ruta), que verifica CI.
 *
 * @returns {{ selected: Map<string, string>, deferred: Map<string, string>,
 *   generic: Array<{ text: string, specs: number }> }}
 */
export function selectE2E({ changed, specs, appFiles, uiTexts, maxSpecsPerText = 2 }) {
  const byRoute = affectedSpecs({ changed, specs, appFiles });
  const selected = new Map();
  for (const [spec, reason] of byRoute) {
    if (reason === 'spec cambiado' || reason.startsWith('importa ')) selected.set(spec, reason);
  }
  const normalized = specs.map((spec) => ({
    path: spec.path,
    app: specApp(spec.path),
    source: normalizeText(spec.source),
  }));
  const generic = [];
  for (const [text, { apps }] of uiTexts) {
    const needle = normalizeText(text);
    const hits = normalized.filter((spec) => apps.has(spec.app) && spec.source.includes(needle));
    if (hits.length > maxSpecsPerText) {
      generic.push({ text, specs: hits.length });
      continue;
    }
    for (const hit of hits) if (!selected.has(hit.path)) selected.set(hit.path, `texto «${text}»`);
  }
  const deferred = new Map([...byRoute].filter(([spec]) => !selected.has(spec)));
  return { selected, deferred, generic };
}

// ── Pruebas nuevas o cambiadas de un spec (para --stress) ────────────────────

const TEST_START = /(?<![\w.$])(?:test|it)(?:\.(?:only|fixme|slow))?\s*\(/gu;

/** Bloques `test(...)` de un spec: `{ line, end }` (líneas 1-based; sin `describe` ni hooks). */
export function testBlocks(source) {
  const blocks = [];
  for (const match of source.matchAll(TEST_START)) {
    const open = match.index + match[0].length - 1;
    const close = closingParen(source, open);
    if (close === -1) continue;
    blocks.push({ line: lineAt(source, match.index), end: lineAt(source, close) });
  }
  return blocks;
}

/**
 * Qué repetir de un spec cambiado: `lines` con la línea de cada `test(` cuyo cuerpo cambió;
 * `outside` si además cambió algo fuera de toda prueba (preparación común o ayudante, local
 * o importado); `whole` si es un spec nuevo o hay `outside` (el alcance de `--full`). `diff` es la entrada de `parseUnifiedDiff`
 * (o `null` para un spec nuevo); `helpersChanged` marca cambios en ayudantes que importa.
 */
export function changedTestLines(source, diff, helpersChanged = false) {
  if (!diff) return { whole: true, outside: false, lines: [] };
  const blocks = testBlocks(source);
  const lines = new Set();
  let outside = false;
  const touch = (from, to) => {
    const hit = blocks.filter((block) => block.line <= from && to <= block.end);
    if (hit.length === 0) outside = true;
    // El bloque más interno (un `test` dentro de otro no existe, pero un `.each` sí).
    else lines.add(hit.at(-1).line);
  };
  for (const hunk of diff.hunks) {
    if (hunk.count > 0) {
      for (let line = hunk.start; line < hunk.start + hunk.count; line += 1) touch(line, line);
    } else if (blocks.some((block) => block.line <= hunk.start && hunk.start + 1 <= block.end)) {
      touch(hunk.start, hunk.start + 1);
    } else if (!hunk.removedText.some((text) => /\b(?:test|it)\s*\(/u.test(text))) {
      outside = true; // borrado fuera de una prueba: preparación o ayudante local
    }
  }
  return {
    whole: outside || helpersChanged,
    outside: outside || helpersChanged,
    lines: [...lines].sort((a, b) => a - b),
  };
}

// ── Pruebas unitarias relacionadas ───────────────────────────────────────────

const PACKAGE_CONFIG_FILE =
  /(^|\/)(jest[\w.-]*\.(?:c?js|ts)|package\.json|tsconfig[\w.-]*\.json|test-setup[\w.-]*\.ts|jest\.setup\.ts|__mocks__\/.*)$/u;
const SOURCE_FILE = /\.(?:tsx?|jsx?|mjs|cjs|json|css)$/u;

/**
 * Plan de unit por paquete con Jest: `related` (solo pruebas relacionadas con lo
 * cambiado en el paquete y en sus dependencias de workspace), `full` (el paquete
 * entero) o `none`.
 *
 * `packages`: `{ dir: { name, deps, mapped, hasJest } }`; `mapped` lista los
 * `@iwana/*` que el `moduleNameMapper` de Jest resuelve a `src`. Un cambio en una
 * dependencia que Jest resuelve por `dist` (o no se resuelve) no se puede seguir con
 * `--findRelatedTests`: ese paquete va completo y la razón queda a la vista.
 */
export function unitPlan(changes, packages) {
  const byName = new Map(
    Object.entries(packages).map(([dir, info]) => [info.name, { dir, ...info }]),
  );
  const transitive = (name, seen = new Set()) => {
    for (const dep of byName.get(name)?.deps ?? []) {
      if (!seen.has(dep) && byName.has(dep)) {
        seen.add(dep);
        transitive(dep, seen);
      }
    }
    return seen;
  };
  const paths = changes.flatMap((change) => [change.path, change.oldPath].filter(Boolean));
  const inDir = (dir) => paths.filter((path) => path.startsWith(`${dir}/`));
  const plans = [];
  for (const [dir, info] of Object.entries(packages)) {
    if (!info.hasJest) continue;
    const deps = [...transitive(info.name)].map((name) => byName.get(name));
    const own = inDir(dir);
    const fromDeps = deps.flatMap((dep) => inDir(dep.dir).map((path) => ({ path, dep })));
    if (own.length === 0 && fromDeps.length === 0) {
      plans.push({
        name: info.name,
        dir,
        mode: 'none',
        files: [],
        roots: [],
        reason: 'sin cambios',
      });
      continue;
    }
    const unmapped = fromDeps.find(
      ({ path, dep }) => SOURCE_FILE.test(path) && !info.mapped.includes(dep.name),
    );
    if (unmapped) {
      plans.push({
        name: info.name,
        dir,
        mode: 'full',
        files: [],
        roots: [],
        reason: `Jest resuelve ${unmapped.dep.name} fuera de src: no se pueden seguir sus dependencias`,
      });
      continue;
    }
    // Un cambio de configuración no corre el paquete entero aquí: lo hace CI y queda el aviso.
    const configHit =
      own.find((path) => PACKAGE_CONFIG_FILE.test(path)) ??
      fromDeps.find(({ path }) => PACKAGE_CONFIG_FILE.test(path))?.path;
    const warn = configHit
      ? `configuración cambiada (${posix.basename(configHit)}): suite completa en CI`
      : null;
    const deleted = new Set(changes.filter((change) => change.status === 'D').map((c) => c.path));
    const files = [...own, ...fromDeps.map((entry) => entry.path)].filter(
      (path) => SOURCE_FILE.test(path) && !PACKAGE_CONFIG_FILE.test(path) && !deleted.has(path),
    );
    const roots = [dir, ...new Set(fromDeps.map((entry) => entry.dep.dir))];
    plans.push({
      name: info.name,
      dir,
      mode: files.length > 0 ? 'related' : 'none',
      files: [...new Set(files)],
      roots,
      warn,
      reason: files.length > 0 ? 'pruebas relacionadas' : 'solo archivos que Jest no carga',
    });
  }
  return plans;
}

/** ¿El spec necesita la API real de R4.1? Nombre `-live` o variables `E2E_*` (se omite sin ellas). */
export function usesRealApi(path, source) {
  return isLiveSpec(path) || /\bprocess\.env\.E2E_[A-Z0-9_]+/u.test(source);
}

/** ¿El spec importa un ayudante de `e2e/tests` que cambió? (cambia la preparación común: --stress completo). */
export function importsChangedHelper(source, changed) {
  return changed.some((path) => {
    if (!path.startsWith('e2e/tests/') || path.endsWith('.spec.ts') || !/\.ts$/u.test(path)) {
      return false;
    }
    const stem = posix.basename(moduleStem(path));
    return new RegExp(String.raw`from\s+['"][^'"]*\/${stem}['"]`, 'u').test(source);
  });
}

/** Resultado de `E2E_PLAYWRIGHT_*` del provisionador → `{ passed, failed, skipped, flaky, didNotRun }`. */
export function parseProvisionerMarkers(output) {
  const count = (name) => {
    const match = new RegExp(String.raw`^E2E_PLAYWRIGHT_${name}=(\d+)\s*$`, 'mu').exec(output);
    return match ? Number(match[1]) : null;
  };
  return {
    passed: count('PASSED'),
    failed: count('FAILED'),
    skipped: count('SKIPPED'),
    flaky: count('FLAKY'),
    didNotRun: count('DID_NOT_RUN'),
    setupOk: /^E2E_SETUP=OK\b/mu.test(output),
    cleanup: /^E2E_CLEANUP=(\w+)/mu.exec(output)?.[1] ?? null,
    ran: /^E2E_TOTAL_DURATION_MS=/mu.test(output),
    failedTests: [...output.matchAll(/^E2E_PLAYWRIGHT_FAILED_TEST=(.+)$/gmu)].map((m) => m[1]),
  };
}

/**
 * Specs del manifiesto R4.1 (`spread`) que, tal como quedan en una selección parcial (orden
 * alfabético, como corre Playwright), caen a menos de `minSpecsBetween` del ancla: en CI ese
 * margen evita el límite 429 de evidencias por tenant. Devuelve `[{ anchor, file, between, min }]`.
 */
export function spreadConflicts(files, manifest) {
  const sorted = [...new Set(files)].sort();
  return (manifest.spread ?? []).flatMap((rule) => {
    const anchor = sorted.indexOf(rule.anchor);
    if (anchor === -1) return [];
    return rule.files
      .filter((file) => sorted.includes(file))
      .map((file) => ({
        anchor: rule.anchor,
        file,
        between: Math.abs(sorted.indexOf(file) - anchor) - 1,
        min: rule.minSpecsBetween,
      }))
      .filter((conflict) => conflict.between < conflict.min);
  });
}

// ── Guardas estructurales del portal ─────────────────────────────────────────

// Leen el código con fs: `--findRelatedTests` no las relaciona y se corren siempre enteras.
export const PORTAL_GUARD_PATTERN = String.raw`\.(?:structure|arch)\.spec\.tsx?$`;

// Además del portal, lo que las guardas leen fuera: `apps/web/src` (c3-no-token-storage y
// z-layer-contract) y `packages/ui/src` (z-layer-contract, ui-reuse y layout-server-imports).
const PORTAL_GUARD_ROOTS = ['apps/portal/', 'apps/web/src/', 'packages/ui/src/'];

/** Primer cambio (borrados y renombrados incluidos) que obliga a correrlas; `null` si ninguno. */
export function portalGuardTrigger(changes) {
  const paths = changes.flatMap((change) => [change.path, change.oldPath].filter(Boolean));
  return paths.find((path) => PORTAL_GUARD_ROOTS.some((root) => path.startsWith(root))) ?? null;
}

const LIVE_UNIT_LIMIT = 100;

/**
 * Con más de `limit` suites relacionadas, deja las que lleva el cambio: los specs cambiados y
 * los de los archivos cambiados (mismo nombre base o misma carpeta). Rutas relativas a la raíz.
 * Nunca devuelve «cero en silencio»: el llamador informa `rest` como lo que queda para CI.
 */
export function narrowRelatedTests(tests, changedFiles, limit = LIVE_UNIT_LIMIT) {
  if (tests.length <= limit) return { run: tests, rest: 0 };
  const code = changedFiles.filter((file) => !/\.(?:spec|test)\.tsx?$/u.test(file));
  const stems = new Set(code.map((file) => posix.basename(file).replace(/\.[^.]+$/u, '')));
  const dirs = new Set(code.map((file) => posix.dirname(file)));
  const run = tests.filter((test) => {
    if (changedFiles.includes(test)) return true;
    const stem = posix.basename(test).replace(/\.(?:[\w-]+\.)?(?:spec|test)\.tsx?$/u, '');
    return stems.has(stem) || dirs.has(posix.dirname(test));
  });
  return { run, rest: tests.length - run.length };
}
