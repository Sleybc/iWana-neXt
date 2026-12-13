/**
 * Gate de arquitectura — los layouts de servidor no usan como dato un valor de un módulo `'use client'`.
 *
 * Por qué: un Server Component que importa un VALOR (string, objeto, función) de un módulo con
 * `'use client'` no recibe el valor sino una referencia cliente. Si esa referencia viaja en el `<head>`
 * (p. ej. `dangerouslySetInnerHTML={{ __html: SIDEBAR_NAV_BOOTSTRAP_SCRIPT }}`), el documento depende de los
 * chunks de la ruta y la hidratación puede fallar con React #418 de forma intermitente. El patrón correcto
 * es `THEME_BOOTSTRAP_SCRIPT`: el valor vive en un módulo sin `'use client'`.
 *
 * Criterio (sin falsos positivos sobre componentes):
 * - Se examina cada `app/**\/layout.tsx` cuya primera directiva no es `'use client'`.
 * - Se resuelve cada import de valor (no `import type`, no tipos) hasta el archivo que lo define, también a
 *   través de barriles como `@iwana/ui` (checker de TypeScript + `getAliasedSymbol`).
 * - Si ese archivo es `'use client'`, el import solo es legítimo cuando TODAS sus referencias en el layout son
 *   la etiqueta de un elemento JSX (`<Componente />`): ahí la referencia cliente es justo lo que Next espera.
 *   Cualquier otra referencia (prop, `__html`, argumento, objeto, llamada) usa el valor como dato y es infracción.
 */

import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';

const appRoot = path.resolve(__dirname, '../..');
const appDir = path.join(appRoot, 'src/app');

/** Valores de módulos `'use client'` usados como dato que aún no se corrigen: `archivo:valor` → motivo. */
const KNOWN_EXCEPTIONS: Record<string, string> = {};

function findLayouts(dir: string, files: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      findLayouts(fullPath, files);
    } else if (entry.name === 'layout.tsx') {
      files.push(fullPath);
    }
  }
  return files;
}

function isUseClient(sourceFile: ts.SourceFile): boolean {
  for (const statement of sourceFile.statements) {
    if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression)) {
      return false;
    }
    if (statement.expression.text === 'use client') {
      return true;
    }
  }
  return false;
}

function isJsxTagName(node: ts.Identifier): boolean {
  const parent = node.parent;
  return (
    (ts.isJsxOpeningElement(parent) ||
      ts.isJsxSelfClosingElement(parent) ||
      ts.isJsxClosingElement(parent)) &&
    parent.tagName === node
  );
}

function isTypePosition(node: ts.Node): boolean {
  for (let current: ts.Node | undefined = node; current; current = current.parent) {
    if (ts.isTypeNode(current) || ts.isExpressionWithTypeArguments(current)) {
      return true;
    }
    if (ts.isStatement(current)) {
      return false;
    }
  }
  return false;
}

function findViolations(): string[] {
  const layouts = findLayouts(appDir);
  const configFile = ts.readConfigFile(path.join(appRoot, 'tsconfig.json'), ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(configFile.config, ts.sys, appRoot);
  const program = ts.createProgram(layouts, {
    ...parsed.options,
    noEmit: true,
    skipLibCheck: true,
  });
  const checker = program.getTypeChecker();
  const violations: string[] = [];

  for (const layout of layouts) {
    const sourceFile = program.getSourceFile(layout);
    if (!sourceFile || isUseClient(sourceFile)) {
      continue;
    }
    const relative = path.relative(appRoot, layout).replace(/\\/g, '/');

    const imported = new Map<string, string>(); // nombre local → archivo donde se define
    for (const statement of sourceFile.statements) {
      const clause = ts.isImportDeclaration(statement) ? statement.importClause : undefined;
      if (!clause || clause.isTypeOnly) {
        continue;
      }
      const bindings: ts.Identifier[] = [];
      if (clause.name) {
        bindings.push(clause.name);
      }
      if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
        for (const element of clause.namedBindings.elements) {
          if (!element.isTypeOnly) {
            bindings.push(element.name);
          }
        }
      }
      for (const binding of bindings) {
        const symbol = checker.getSymbolAtLocation(binding);
        const target = symbol && checker.getAliasedSymbol(symbol);
        const declaration = target?.declarations?.[0];
        if (
          declaration &&
          !isTypePosition(declaration) &&
          isUseClient(declaration.getSourceFile())
        ) {
          imported.set(binding.text, declaration.getSourceFile().fileName);
        }
      }
    }

    const visit = (node: ts.Node): void => {
      if (
        ts.isIdentifier(node) &&
        imported.has(node.text) &&
        !ts.isImportSpecifier(node.parent) &&
        !ts.isImportClause(node.parent) &&
        !isJsxTagName(node) &&
        !isTypePosition(node)
      ) {
        const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart());
        const key = `${relative}:${node.text}`;
        if (!(key in KNOWN_EXCEPTIONS)) {
          const origin = path.relative(appRoot, imported.get(node.text) ?? '').replace(/\\/g, '/');
          violations.push(
            `${relative}:${line + 1} → ${node.text} viene de un módulo 'use client' (${origin})`,
          );
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
  }

  return violations;
}

describe('layouts de servidor — sin valores de módulos use client usados como dato', () => {
  it('ningún layout sin use client usa como dato un valor importado de un módulo use client', () => {
    expect(findViolations()).toEqual([]);
  }, 120_000);
});
