/**
 * Motor único del gate de reutilización de UI (contrato DS «lenguaje visual
 * único» v2.29 §4.5, requisito D5).
 *
 * Lo comparten tres consumidores, sin dependencia nueva (usa `typescript`, ya
 * instalado):
 * - `ui-reuse.arch.spec.ts` de `apps/portal`, `apps/web` y `packages/ui`.
 * - `scripts/ui-baseline.mjs` (`pnpm ui:baseline`), que lo carga con el type
 *   stripping nativo de Node: por eso este archivo solo usa sintaxis borrable
 *   (sin enums, namespaces ni parámetros-propiedad).
 *
 * Vive en `packages/ui` porque ya es el paquete que las tres apps comparten
 * (alias `@iwana/ui` en sus jest.config) y es dueño del contrato.
 *
 * Reglas (clave de línea base entre paréntesis):
 * - U1  JSX nativo `<button|input|select|textarea|table>` y `<input type="checkbox">`
 *       (`U1:button`…, `U1:table`, `U1:checkbox`). Las dos últimas se encendieron en
 *       la ola 1, cuando existieron `Table*` y `Checkbox` (§4.5 punto 4: una regla
 *       se enciende solo cuando existe su primitive).
 *       `<input type="hidden|file|radio">` es excepción de P1.
 * - U2  `role="tablist|dialog|menu|listbox|combobox"` literal.
 * - U3  `className` con clases prohibidas (§4.3) sobre un primitive de
 *       `@iwana/ui`. Solo MEDIDA (aún no entra en la línea base).
 * - U4  Valores fuera de token (hex, `h-[..]`, `rounded-[..]`, `shadow-[..]`,
 *       paleta cruda de estado, `gray-N`, `dark:bg-gray`), incluido `packages/ui`.
 * - U5  Declarar o importar `*ClassName`, o importar de `portal-ui`.
 * - U6  Componente local con nombre o forma de primitive. Solo MEDIDA.
 *
 * Límite conocido (§4.5): no ve clases armadas con variables ni `cva()` locales;
 * U5 y U6 cubren esa fuga. U4 y U3 miran literales de texto del AST, no CSS.
 */

import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';

export type Scope = 'app' | 'ui';

export interface Finding {
  rule: string;
  line: number;
  detail: string;
  categories?: readonly string[];
}

/** Línea base: `{ regla: { archivo: n } }`. */
export type Baseline = Record<string, Record<string, number>>;

/** Reglas que hacen fallar el gate hoy, por alcance. */
const U4_RULES = [
  'U4:hex',
  'U4:h-arbitrary',
  'U4:rounded-arbitrary',
  'U4:shadow-arbitrary',
  'U4:palette-state',
  'U4:gray',
  'U4:dark-bg-gray',
] as const;

export const ENABLED_RULES: Readonly<Record<Scope, readonly string[]>> = {
  app: [
    'U1:button',
    'U1:input',
    'U1:select',
    'U1:textarea',
    'U1:table',
    'U1:checkbox',
    'U2',
    ...U4_RULES,
    'U5:classname-declared',
    'U5:classname-imported',
    'U5:portal-ui-import',
  ],
  // En `packages/ui` los primitives SON la implementación nativa: U1/U2/U5 no
  // aplican; solo los valores fuera de token (§4.5, «incluido packages/ui»).
  ui: [...U4_RULES],
};

/** Se miden y se informan, pero no hacen fallar el gate. */
export const MEASURED_RULES: readonly string[] = ['U3', 'U6'];

/** Detectadas pero apagadas hasta que exista su primitive. Vacía desde la ola 1. */
export const OFF_RULES: readonly string[] = [];

/** Primitive que reemplaza al nativo: el mensaje del gate lo nombra (solo reglas de la ola 1). */
const PRIMITIVE_HINT: Readonly<Record<string, string>> = {
  'U1:table': 'Table',
  'U1:checkbox': 'Checkbox',
};
const hintFor = (rule: string): string =>
  PRIMITIVE_HINT[rule] ? `; usa ${PRIMITIVE_HINT[rule]} de ${UI_PACKAGE}` : '';

const NATIVE_TAGS = new Set(['button', 'input', 'select', 'textarea', 'table']);
/** P1: sin primitive aún (`Checkbox`/`Radio`), con veredicto. */
const INPUT_TYPES_EXEMPT = new Set(['hidden', 'file', 'radio']);
const ROLES_BANNED = new Set(['tablist', 'dialog', 'menu', 'listbox', 'combobox']);
const UI_PACKAGE = '@iwana/ui';

// ---------------------------------------------------------------------------
// Clasificación de clases (U3, §4.3)
// ---------------------------------------------------------------------------

const TEXT_LAYOUT = new Set([
  'left',
  'center',
  'right',
  'justify',
  'start',
  'end',
  'wrap',
  'nowrap',
  'balance',
  'pretty',
  'ellipsis',
  'clip',
]);
const TEXT_SIZE = /^(xs|sm|base|lg|xl|[2-9]xl)$/;

/** Parte `a:b:[&_x]:core` sin cortar dentro de `[]` ni `()`. */
function splitVariants(token: string): { core: string } {
  let depth = 0;
  let last = 0;
  for (let i = 0; i < token.length; i += 1) {
    const ch = token[i];
    if (ch === '[' || ch === '(') depth += 1;
    else if (ch === ']' || ch === ')') depth -= 1;
    else if (ch === ':' && depth === 0) last = i + 1;
  }
  return { core: token.slice(last) };
}

/**
 * Categoría prohibida de una clase sobre un primitive (§4.3) o `null` si es
 * layout permitido. El valor arbitrario `[..]` solo se castiga cuando la
 * utilidad ya es de una categoría prohibida (`w-[28rem]` es layout).
 */
export function classifyClass(token: string): string | null {
  let { core } = splitVariants(token);
  let important = false;
  if (core.startsWith('!')) {
    important = true;
    core = core.slice(1);
  }
  if (core.endsWith('!')) {
    important = true;
    core = core.slice(0, -1);
  }
  if (core.startsWith('-')) core = core.slice(1);
  if (important) return 'important';
  const name = (core.replace(/\[[^\]]*\]/g, '[]').split('/')[0] ?? '').trim();
  if (name === '') return null;

  if (
    /^(bg|ring|fill|stroke|from|via|to|accent|caret|decoration|placeholder|opacity)(-|$)/.test(name)
  ) {
    return 'color';
  }
  if (name.startsWith('text-')) {
    const rest = name.slice(5);
    if (TEXT_LAYOUT.has(rest)) return null;
    if (TEXT_SIZE.test(rest) || rest.startsWith('[')) return 'typography';
    return 'color';
  }
  if (name === 'border' || name.startsWith('border-')) {
    return /^border-(collapse|separate|spacing)/.test(name) ? null : 'shape';
  }
  if (/^(rounded|shadow|outline|divide)(-|$)/.test(name)) return 'shape';
  if (/^(h|min-h|size)-/.test(name)) return 'measure';
  if (/^(p|px|py|pt|pr|pb|pl|ps|pe)-/.test(name)) return 'measure';
  if (/^(font|tracking|leading)-/.test(name)) return 'typography';
  return null;
}

/** Primitives sobre los que `h-full`, `min-h-0` y `size-full` son layout (§4.3 v2.32); sobre un control no. */
const FILL_PRIMITIVES = /^(Card|Alert|Dialog[A-Za-z]*|SkeletonBlock|Tabs[A-Za-z]*)$/;
const FILL_UTILITIES = new Set(['h-full', 'min-h-0', 'size-full']);

/**
 * Exenciones de §4.3 (v2.32) que dependen del primitive: `SkeletonBlock` no
 * tiene medida ni forma propias (`h-* w-* rounded-*` son su API) y los
 * contenedores pueden llenar o encoger (`h-full`, `min-h-0`, `size-full`).
 * Todo lo demás sigue contando como U3.
 */
export function isExemptOnPrimitive(primitive: string, token: string, category: string): boolean {
  if (primitive === 'SkeletonBlock' && (category === 'measure' || category === 'shape')) {
    return true;
  }
  if (!FILL_PRIMITIVES.test(primitive)) return false;
  const { core } = splitVariants(token);
  return FILL_UTILITIES.has(core);
}

// ---------------------------------------------------------------------------
// U4: valores fuera de token (sobre el texto de literales; los comentarios
// quedan fuera porque no son nodos de texto)
// ---------------------------------------------------------------------------

const STATE_PALETTE = 'red|amber|emerald|sky|rose|green|yellow|blue|slate|zinc';
const COLOR_UTILITY =
  'bg|text|border(?:-[xytblrse])?|ring|ring-offset|fill|stroke|from|via|to|divide|outline|decoration|accent|caret|shadow|placeholder';
const NOT_IDENT = '(?<![A-Za-z0-9_-])';

const U4_PATTERNS: ReadonlyArray<{ rule: (typeof U4_RULES)[number]; re: RegExp }> = [
  {
    rule: 'U4:hex',
    re: /(?<![\w&#/.-])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/g,
  },
  { rule: 'U4:h-arbitrary', re: new RegExp(`${NOT_IDENT}(?:min-)?h-\\[`, 'g') },
  { rule: 'U4:rounded-arbitrary', re: new RegExp(`${NOT_IDENT}rounded(?:-[a-z]{1,2})?-\\[`, 'g') },
  { rule: 'U4:shadow-arbitrary', re: new RegExp(`${NOT_IDENT}shadow-\\[`, 'g') },
  {
    rule: 'U4:palette-state',
    re: new RegExp(`${NOT_IDENT}(?:${COLOR_UTILITY})-(?:${STATE_PALETTE})-\\d{2,3}`, 'g'),
  },
  { rule: 'U4:gray', re: new RegExp(`${NOT_IDENT}(?:${COLOR_UTILITY})-gray-\\d{2,3}`, 'g') },
  { rule: 'U4:dark-bg-gray', re: /dark:bg-gray-\d{2,3}/g },
];

// ---------------------------------------------------------------------------
// Análisis de un archivo
// ---------------------------------------------------------------------------

export interface AnalyzeContext {
  scope: Scope;
  /** Nombres exportados (valores) por el barrel de `@iwana/ui`; para U6. */
  uiExports: ReadonlySet<string>;
}

const isPortalUiModule = (specifier: string): boolean =>
  /(^|\/)portal-ui(\.tsx?)?$/.test(specifier);

function literalTextOf(node: ts.Node): string | null {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (
    node.kind === ts.SyntaxKind.TemplateHead ||
    node.kind === ts.SyntaxKind.TemplateMiddle ||
    node.kind === ts.SyntaxKind.TemplateTail
  ) {
    return (node as ts.TemplateLiteralLikeNode).text;
  }
  return null;
}

function collectFragments(node: ts.Node, out: string[]): void {
  const text = literalTextOf(node);
  if (text !== null) out.push(text);
  ts.forEachChild(node, (child) => collectFragments(child, out));
}

function attributeLiteral(attr: ts.JsxAttribute): string | null {
  const init = attr.initializer;
  if (!init) return null;
  if (ts.isStringLiteral(init)) return init.text;
  if (ts.isJsxExpression(init) && init.expression && ts.isStringLiteralLike(init.expression)) {
    return init.expression.text;
  }
  return null;
}

function findAttribute(attributes: ts.JsxAttributes, name: string): ts.JsxAttribute | undefined {
  for (const prop of attributes.properties) {
    if (ts.isJsxAttribute(prop) && ts.isIdentifier(prop.name) && prop.name.text === name) {
      return prop;
    }
  }
  return undefined;
}

function rootIdentifier(tagName: ts.JsxTagNameExpression): string | null {
  if (ts.isIdentifier(tagName)) return tagName.text;
  if (ts.isPropertyAccessExpression(tagName)) {
    let current: ts.Expression = tagName;
    while (ts.isPropertyAccessExpression(current)) current = current.expression;
    return ts.isIdentifier(current) ? current.text : null;
  }
  return null;
}

const isComponentName = (name: string): boolean => /^[A-Z][A-Za-z0-9]*$/.test(name);

function isLocalPrimitiveShape(name: string, uiExports: ReadonlySet<string>): boolean {
  return /^Portal[A-Z]/.test(name) || /(Button|Alert|Panel)$/.test(name) || uiExports.has(name);
}

function isComponentInitializer(init: ts.Expression | undefined): boolean {
  if (!init) return false;
  if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) return true;
  if (ts.isCallExpression(init)) {
    const callee = init.expression.getText();
    return /^(React\.)?(forwardRef|memo)$/.test(callee);
  }
  return false;
}

export function analyzeSource(source: string, fileName: string, ctx: AnalyzeContext): Finding[] {
  const kind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, kind);
  const findings: Finding[] = [];
  const appRules = ctx.scope === 'app';
  const lineOf = (node: ts.Node): number =>
    sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  const push = (
    rule: string,
    node: ts.Node,
    detail: string,
    categories?: readonly string[],
  ): void => {
    findings.push(
      categories
        ? { rule, line: lineOf(node), detail, categories }
        : { rule, line: lineOf(node), detail },
    );
  };

  // Primitives importados de `@iwana/ui` (nombre local → nombre exportado; `*` si es namespace) para U3.
  const uiLocals = new Map<string, string>();
  if (appRules) {
    for (const stmt of sf.statements) {
      if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
      if (stmt.moduleSpecifier.text !== UI_PACKAGE || stmt.importClause?.isTypeOnly) continue;
      const bindings = stmt.importClause?.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings)) uiLocals.set(bindings.name.text, '*');
      if (bindings && ts.isNamedImports(bindings)) {
        for (const el of bindings.elements) {
          if (!el.isTypeOnly) uiLocals.set(el.name.text, (el.propertyName ?? el.name).text);
        }
      }
    }
  }

  const visitImportLike = (node: ts.ImportDeclaration | ts.ExportDeclaration): void => {
    const spec = node.moduleSpecifier;
    if (!spec || !ts.isStringLiteral(spec)) return;
    const fromPortalUi = isPortalUiModule(spec.text);
    const countName = (importedName: string, at: ts.Node): void => {
      if (importedName.endsWith('ClassName')) {
        push('U5:classname-imported', at, importedName);
      } else if (fromPortalUi) {
        push('U5:portal-ui-import', at, importedName);
      }
    };
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      if (!clause) return;
      if (clause.name) countName(clause.name.text, clause.name);
      const bindings = clause.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings) && fromPortalUi) {
        push('U5:portal-ui-import', bindings, `* as ${bindings.name.text}`);
      }
      if (bindings && ts.isNamedImports(bindings)) {
        for (const el of bindings.elements) countName((el.propertyName ?? el.name).text, el);
      }
      return;
    }
    if (node.exportClause && ts.isNamedExports(node.exportClause)) {
      for (const el of node.exportClause.elements) countName((el.propertyName ?? el.name).text, el);
    } else if (fromPortalUi) {
      push('U5:portal-ui-import', node, 'export *');
    }
  };

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      // Los especificadores de módulo no son valores de estilo: no se descienden.
      if (appRules) visitImportLike(node);
      return;
    }

    // U4 — literales de texto
    const text = literalTextOf(node);
    if (text !== null) {
      for (const { rule, re } of U4_PATTERNS) {
        re.lastIndex = 0;
        for (const match of text.matchAll(re)) push(rule, node, match[0]);
      }
    }

    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = ts.isIdentifier(node.tagName) ? node.tagName.text : null;

      if (appRules && tag !== null && NATIVE_TAGS.has(tag)) {
        // U1
        if (tag === 'input') {
          const typeAttr = findAttribute(node.attributes, 'type');
          const type = typeAttr ? attributeLiteral(typeAttr) : null;
          if (type === 'checkbox') push('U1:checkbox', node, '<input type="checkbox">');
          else if (type === null || !INPUT_TYPES_EXEMPT.has(type)) push('U1:input', node, '<input');
        } else {
          push(`U1:${tag}`, node, `<${tag}`);
        }
      }

      if (appRules) {
        // U2 (cualquier elemento)
        const roleAttr = findAttribute(node.attributes, 'role');
        const role = roleAttr ? attributeLiteral(roleAttr) : null;
        if (role !== null && ROLES_BANNED.has(role)) push('U2', node, `role="${role}"`);

        // U3 (solo sobre primitives de @iwana/ui)
        const root = rootIdentifier(node.tagName);
        if (root !== null && uiLocals.has(root)) {
          const imported = uiLocals.get(root) as string;
          const primitive =
            imported === '*' && ts.isPropertyAccessExpression(node.tagName)
              ? node.tagName.name.text
              : imported;
          for (const prop of node.attributes.properties) {
            if (!ts.isJsxAttribute(prop) || !ts.isIdentifier(prop.name)) continue;
            if (!/classname$/i.test(prop.name.text) || !prop.initializer) continue;
            const fragments: string[] = [];
            collectFragments(prop.initializer, fragments);
            const bad: string[] = [];
            const categories = new Set<string>();
            for (const token of fragments.join(' ').split(/\s+/)) {
              const category = token === '' ? null : classifyClass(token);
              if (category && !isExemptOnPrimitive(primitive, token, category)) {
                bad.push(token);
                categories.add(category);
              }
            }
            if (bad.length > 0) {
              push(
                'U3',
                prop,
                `<${root} ${prop.name.text}> ${bad.join(' ')}`,
                [...categories].sort(),
              );
            }
          }
        }
      }
    }

    if (appRules) {
      // U5 — declarar `*ClassName`
      if (
        (ts.isVariableDeclaration(node) || ts.isFunctionDeclaration(node)) &&
        node.name &&
        ts.isIdentifier(node.name) &&
        node.name.text.endsWith('ClassName')
      ) {
        push('U5:classname-declared', node, node.name.text);
      }

      // U6 — componente local con nombre o forma de primitive
      if (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) {
        const name = node.name?.text;
        if (name && isComponentName(name) && isLocalPrimitiveShape(name, ctx.uiExports)) {
          push('U6', node, name);
        }
      } else if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        isComponentName(node.name.text) &&
        isComponentInitializer(node.initializer) &&
        isLocalPrimitiveShape(node.name.text, ctx.uiExports)
      ) {
        push('U6', node, node.name.text);
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(sf);
  return findings;
}

// ---------------------------------------------------------------------------
// Barrel de `@iwana/ui` (U6: colisión de nombres)
// ---------------------------------------------------------------------------

function exportedValueNames(file: string): string[] {
  if (!fs.existsSync(file)) return [];
  const sf = ts.createSourceFile(
    file,
    fs.readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const names: string[] = [];
  const isExported = (n: ts.Node): boolean =>
    (ts.getCombinedModifierFlags(n as ts.Declaration) & ts.ModifierFlags.Export) !== 0;
  for (const stmt of sf.statements) {
    if (
      (ts.isFunctionDeclaration(stmt) || ts.isClassDeclaration(stmt)) &&
      stmt.name &&
      isExported(stmt)
    ) {
      names.push(stmt.name.text);
    } else if (ts.isVariableStatement(stmt) && isExported(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name)) names.push(decl.name.text);
      }
    } else if (
      ts.isExportDeclaration(stmt) &&
      !stmt.isTypeOnly &&
      !stmt.moduleSpecifier &&
      stmt.exportClause &&
      ts.isNamedExports(stmt.exportClause)
    ) {
      for (const el of stmt.exportClause.elements) if (!el.isTypeOnly) names.push(el.name.text);
    }
  }
  return names;
}

function resolveModule(fromDir: string, specifier: string): string | null {
  const base = path.resolve(fromDir, specifier);
  for (const candidate of [
    `${base}.ts`,
    `${base}.tsx`,
    path.join(base, 'index.ts'),
    path.join(base, 'index.tsx'),
  ]) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

/** Valores en PascalCase que exporta el barrel (`export *` y `export { }` de un nivel). */
export function collectUiExports(uiSrcDir: string): Set<string> {
  const indexFile = path.join(uiSrcDir, 'index.ts');
  const result = new Set<string>();
  if (!fs.existsSync(indexFile)) return result;
  const sf = ts.createSourceFile(
    indexFile,
    fs.readFileSync(indexFile, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  for (const stmt of sf.statements) {
    if (!ts.isExportDeclaration(stmt) || stmt.isTypeOnly) continue;
    const spec = stmt.moduleSpecifier;
    if (stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
      for (const el of stmt.exportClause.elements) if (!el.isTypeOnly) result.add(el.name.text);
    } else if (spec && ts.isStringLiteral(spec) && spec.text.startsWith('.')) {
      const resolved = resolveModule(uiSrcDir, spec.text);
      if (resolved) for (const name of exportedValueNames(resolved)) result.add(name);
    }
  }
  return new Set([...result].filter(isComponentName));
}

// ---------------------------------------------------------------------------
// Recorrido del árbol
// ---------------------------------------------------------------------------

const SKIPPED_DIRS = new Set([
  'node_modules',
  '.next',
  'coverage',
  'dist',
  '__mocks__',
  '__fixtures__',
  '__tests__',
  // El gate no se escanea a sí mismo (sus fixtures y regex contienen valores prohibidos).
  'architecture',
]);
const SKIPPED_FILE = /(\.(spec|test)\.[tj]sx?$)|(\.d\.ts$)|(\.stories\.[tj]sx?$)/;

function walk(dir: string, out: string[]): void {
  const entries = fs
    .readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRS.has(entry.name)) walk(full, out);
    } else if (/\.tsx?$/.test(entry.name) && !SKIPPED_FILE.test(entry.name)) {
      out.push(full);
    }
  }
}

/** Hallazgos por archivo (ruta relativa a `srcDir`, con `/`). Solo archivos con hallazgos. */
export function scanTree(srcDir: string, scope: Scope): Map<string, Finding[]> {
  const uiSrc = scope === 'ui' ? srcDir : path.resolve(srcDir, '../../../packages/ui/src');
  const ctx: AnalyzeContext = { scope, uiExports: collectUiExports(uiSrc) };
  const files: string[] = [];
  walk(srcDir, files);
  const result = new Map<string, Finding[]>();
  for (const file of files) {
    const findings = analyzeSource(fs.readFileSync(file, 'utf8'), file, ctx);
    if (findings.length > 0)
      result.set(path.relative(srcDir, file).split(path.sep).join('/'), findings);
  }
  return result;
}

/** Cuenta por regla y archivo, solo las reglas pedidas, sin ceros. */
export function toBaseline(tree: Map<string, Finding[]>, rules: readonly string[]): Baseline {
  const baseline: Baseline = {};
  for (const rule of rules) baseline[rule] = {};
  for (const [file, findings] of [...tree.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    for (const finding of findings) {
      const bucket = baseline[finding.rule];
      if (bucket) bucket[file] = (bucket[file] ?? 0) + 1;
    }
  }
  for (const rule of rules)
    if (Object.keys(baseline[rule] ?? {}).length === 0) delete baseline[rule];
  return baseline;
}

// ---------------------------------------------------------------------------
// Excepciones permanentes (§4.5 punto 3)
// ---------------------------------------------------------------------------

export interface UiReuseException {
  path: string;
  rule: string;
  reason: string;
  verdict: string;
  expires: string;
}

export function validateExceptions(
  exceptions: unknown,
  tree: Map<string, Finding[]>,
  scope: Scope,
  now: Date,
): { problems: string[]; exempt: Set<string> } {
  const problems: string[] = [];
  const exempt = new Set<string>();
  if (!Array.isArray(exceptions)) {
    return { problems: ['ui-reuse.exceptions.json debe ser un arreglo'], exempt };
  }
  const enabled = ENABLED_RULES[scope];
  exceptions.forEach((raw: unknown, index) => {
    const entry = (raw ?? {}) as Partial<Record<keyof UiReuseException, unknown>>;
    const label = `excepción #${index + 1} (${String(entry.path)} ${String(entry.rule)})`;
    for (const field of ['path', 'rule', 'reason', 'verdict', 'expires'] as const) {
      if (typeof entry[field] !== 'string' || (entry[field] as string).trim() === '') {
        problems.push(`${label}: falta «${field}»`);
      }
    }
    if (
      typeof entry.path !== 'string' ||
      typeof entry.rule !== 'string' ||
      typeof entry.expires !== 'string'
    ) {
      return;
    }
    const expires = new Date(`${entry.expires}T23:59:59.999Z`);
    if (Number.isNaN(expires.getTime())) problems.push(`${label}: «expires» debe ser AAAA-MM-DD`);
    else if (expires.getTime() < now.getTime())
      problems.push(`${label}: vencida el ${entry.expires}`);
    const rules = enabled.filter((r) => r === entry.rule || r.startsWith(`${entry.rule}:`));
    if (rules.length === 0) problems.push(`${label}: la regla no está encendida en este alcance`);
    const findings = tree.get(entry.path) ?? [];
    if (!findings.some((f) => rules.includes(f.rule))) {
      problems.push(`${label}: el archivo no tiene hallazgos de esa regla (borra la excepción)`);
    }
    for (const rule of rules) exempt.add(`${rule}|${entry.path}`);
  });
  return { problems, exempt };
}

// ---------------------------------------------------------------------------
// Ratchet
// ---------------------------------------------------------------------------

export interface BaselineDiff {
  /** Archivos que superan su número o aparecen fuera de la lista. */
  up: string[];
  /** Archivos por debajo de su número: la línea base debe bajar. */
  down: string[];
  /** Reglas desconocidas en la línea base. */
  invalid: string[];
}

export function diffBaseline(
  measured: Baseline,
  baseline: Baseline,
  scope: Scope,
  exempt: ReadonlySet<string> = new Set(),
): BaselineDiff {
  const diff: BaselineDiff = { up: [], down: [], invalid: [] };
  const enabled = ENABLED_RULES[scope];
  for (const rule of Object.keys(baseline)) {
    if (!enabled.includes(rule))
      diff.invalid.push(`${rule}: regla ausente o apagada en este alcance`);
  }
  for (const rule of enabled) {
    const current = measured[rule] ?? {};
    const base = baseline[rule] ?? {};
    for (const file of [...new Set([...Object.keys(current), ...Object.keys(base)])].sort()) {
      if (exempt.has(`${rule}|${file}`)) continue;
      const now = current[file] ?? 0;
      const was = base[file] ?? 0;
      if (now > was) {
        diff.up.push(
          was === 0
            ? `${rule} ${file}: ${now} hallazgo(s) y el archivo no está en la línea base (los archivos nuevos entran con 0)${hintFor(rule)}`
            : `${rule} ${file}: ${now} supera la línea base de ${was}${hintFor(rule)}`,
        );
      } else if (now < was) {
        diff.down.push(
          `${rule} ${file}: baja la línea base a ${now} (era ${was}); ejecuta pnpm ui:baseline`,
        );
      }
    }
  }
  return diff;
}

/** Línea base nueva a partir de la medida. Nunca sube un número: lo que sube va en `raises`. */
export function planBaselineUpdate(
  measured: Baseline,
  baseline: Baseline,
  exempt: ReadonlySet<string> = new Set(),
): { next: Baseline; raises: string[] } {
  const next: Baseline = {};
  const raises: string[] = [];
  for (const [rule, files] of Object.entries(measured)) {
    for (const [file, now] of Object.entries(files)) {
      if (exempt.has(`${rule}|${file}`)) continue;
      const was = baseline[rule]?.[file] ?? 0;
      if (now > was) {
        raises.push(`${rule} ${file}: ${was} -> ${now}`);
        continue;
      }
      (next[rule] ??= {})[file] = now;
    }
  }
  return { next, raises };
}

// ---------------------------------------------------------------------------
// Orquestación del gate (la usan los specs delgados)
// ---------------------------------------------------------------------------

export interface GateInput {
  srcDir: string;
  scope: Scope;
  baselinePath: string;
  exceptionsPath: string;
  now?: Date;
}

export interface GateResult extends BaselineDiff {
  exceptionProblems: string[];
}

function readJson<T>(file: string, fallback: T): T {
  return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')) as T) : fallback;
}

export function evaluateGate(input: GateInput): GateResult {
  const tree = scanTree(input.srcDir, input.scope);
  const measured = toBaseline(tree, ENABLED_RULES[input.scope]);
  const baseline = readJson<Baseline>(input.baselinePath, {});
  const exceptions = readJson<unknown>(input.exceptionsPath, []);
  const { problems, exempt } = validateExceptions(
    exceptions,
    tree,
    input.scope,
    input.now ?? new Date(),
  );
  return { ...diffBaseline(measured, baseline, input.scope, exempt), exceptionProblems: problems };
}

/** Totales por regla (reglas encendidas, apagadas y medidas) para el informe. */
export function summarize(
  tree: Map<string, Finding[]>,
): Array<{ rule: string; findings: number; files: number }> {
  const totals = new Map<string, { findings: number; files: Set<string> }>();
  for (const [file, findings] of tree) {
    for (const finding of findings) {
      const entry = totals.get(finding.rule) ?? { findings: 0, files: new Set<string>() };
      entry.findings += 1;
      entry.files.add(file);
      totals.set(finding.rule, entry);
    }
  }
  return [...totals.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([rule, { findings, files }]) => ({ rule, findings, files: files.size }));
}
