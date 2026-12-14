/**
 * Comprobaciones puras del gate local previo al push (`pnpm prepush`). Cada una
 * reproduce, sin red ni servicios, un rojo de CI del 2026-12-14:
 *
 * - spec `portal-*` nuevo sin parte en `e2e/r41-shards.json` (mismo validador que R4.1);
 * - migración tenant con columnas de texto fuera del manifiesto D-BT-10;
 * - `selectOption` sobre el `Select` del DS (no es un `<select>` nativo);
 * - sondeos «dos lecturas iguales» y envoltorios `async` de una promesa anclada.
 *
 * Sin dependencias fuera de Node; el orquestador (`scripts/prepush.mjs`) lee los
 * archivos y estas funciones solo reciben texto.
 */
import { posix } from 'node:path';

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
 * Specs `portal-*` de `e2e/tests` frente al manifiesto: el mismo `verifyManifestCoverage`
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
    .map((path) => ({ file: posix.basename(path) }));
  try {
    verifyManifestCoverage(info, listed);
    return [];
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)];
  }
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
