import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import * as ts from 'typescript';

/**
 * Un `QueryRunner`, el `manager` de una transacción y todo lo que sale de ellos
 * (repositorios, query builders) comparten UN solo cliente pg. Lanzar dos
 * consultas a la vez sobre él hace que pg@8 avise «Calling client.query() when
 * the client is already executing a query» y pg@9 lo rechazará. Las consultas
 * sobre ese cliente van una tras otra; en paralelo solo sobre el `DataSource`
 * o sobre puertos de otros módulos, que toman su propia conexión del pool.
 *
 * Gate de AST (no grep): ningún `Promise.all` de `apps/api/src` ni
 * `apps/worker/src` referencia, en sus argumentos, un cliente transaccional.
 * Se considera cliente: `qr`, `queryRunner`, `manager`, `em`, `entityManager`,
 * el primer parámetro de los callbacks de `runInTenantSchema`/`withTransaction`
 * /`transaction`, y las variables no esperadas derivadas de cualquiera de ellos
 * (`const repo = qr.manager.getRepository(X)`, `const qb = manager.createQueryBuilder()`).
 */
const BASE_CLIENT_NAMES = ['qr', 'queryRunner', 'manager', 'em', 'entityManager'];
const TRANSACTION_CALLS = ['runInTenantSchema', 'withTransaction', 'transaction'];

function workspaceRoot(start: string): string {
  let current = resolve(start);
  while (!existsSync(join(current, 'AGENTS.md'))) {
    const parent = dirname(current);
    if (parent === current) throw new Error('No se encontró la raíz del workspace.');
    current = parent;
  }
  return current;
}

function productionFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : productionFiles(path);
    return path.endsWith('.ts') && !path.endsWith('.spec.ts') ? [path] : [];
  });
}

const CLIENT_FACTORIES = ['getRepository', 'getTreeRepository', 'createQueryBuilder'];

/** Raíz de una cadena `a.b(c).d`, o `null` si no es una cadena de accesos y llamadas. */
function chainRoot(expression: ts.Expression): ts.Identifier | null {
  let current = expression;
  for (;;) {
    if (ts.isIdentifier(current)) return current;
    if (ts.isPropertyAccessExpression(current)) current = current.expression;
    else if (ts.isCallExpression(current)) current = current.expression;
    else if (ts.isNonNullExpression(current)) current = current.expression;
    else return null;
  }
}

/** `x.manager` o una cadena que pasa por un repositorio o un query builder del cliente. */
function producesClient(expression: ts.Expression): boolean {
  if (ts.isPropertyAccessExpression(expression) && expression.name.text === 'manager') return true;
  let current: ts.Expression = expression;
  for (;;) {
    if (ts.isCallExpression(current)) {
      const callee = current.expression;
      if (ts.isPropertyAccessExpression(callee) && CLIENT_FACTORIES.includes(callee.name.text)) {
        return true;
      }
      current = callee;
    } else if (ts.isPropertyAccessExpression(current) || ts.isNonNullExpression(current)) {
      current = current.expression;
    } else return false;
  }
}

export function findSharedClientPromiseAll(file: string, source: string): string[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const clients = new Set(BASE_CLIENT_NAMES);

  const collect = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = ts.isPropertyAccessExpression(node.expression)
        ? node.expression.name.text
        : node.expression.getText(sf);
      if (TRANSACTION_CALLS.includes(callee)) {
        for (const arg of node.arguments) {
          if (!ts.isArrowFunction(arg) && !ts.isFunctionExpression(arg)) continue;
          for (const param of arg.parameters.slice(0, 1)) {
            if (ts.isIdentifier(param.name)) clients.add(param.name.text);
          }
        }
      }
    }
    ts.forEachChild(node, collect);
  };
  collect(sf);

  // Derivadas sin `await`: repositorios y query builders del cliente. Punto fijo.
  for (let changed = true; changed; ) {
    changed = false;
    const derive = (node: ts.Node): void => {
      if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        node.initializer &&
        !clients.has(node.name.text)
      ) {
        const root = chainRoot(node.initializer);
        if (root && clients.has(root.text) && producesClient(node.initializer)) {
          clients.add(node.name.text);
          changed = true;
        }
      }
      ts.forEachChild(node, derive);
    };
    derive(sf);
  }

  const findings: string[] = [];
  const scan = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && node.expression.getText(sf) === 'Promise.all') {
      const used = new Set<string>();
      const visit = (child: ts.Node): void => {
        if (ts.isIdentifier(child) && clients.has(child.text)) {
          const parent = child.parent;
          const isPropertyName =
            (ts.isPropertyAccessExpression(parent) && parent.name === child) ||
            (ts.isPropertyAssignment(parent) && parent.name === child);
          if (!isPropertyName) used.add(child.text);
        }
        ts.forEachChild(child, visit);
      };
      node.arguments.forEach(visit);
      if (used.size > 0) {
        const { line } = sf.getLineAndCharacterOfPosition(node.getStart());
        findings.push(
          `${file}:${line + 1} Promise.all sobre un cliente compartido (${[...used].join(', ')})`,
        );
      }
    }
    ts.forEachChild(node, scan);
  };
  scan(sf);
  return findings;
}

describe('Promise.all no se lanza sobre un cliente pg transaccional', () => {
  const root = workspaceRoot(process.cwd());

  it('detecta el patrón en un manager, un repositorio derivado y un callback renombrado', () => {
    const source = `
      async function a(qr) { await Promise.all([qr.manager.find(X), qr.manager.count(X)]); }
      async function b(qr) {
        const repo = qr.manager.getRepository(X);
        await Promise.all([repo.count(), repo.count()]);
      }
      async function c(ds) {
        return runInTenantSchema(ds, 's', async (client) => Promise.all([client.manager.find(X)]));
      }
      async function d(ds, port) {
        await Promise.all([ds.query('SELECT 1'), ds.manager.find(X), port.read()]);
      }`;
    expect(findSharedClientPromiseAll('x.ts', source)).toHaveLength(3);
  });

  it.each(['apps/api/src', 'apps/worker/src'])(
    '%s no tiene Promise.all sobre un cliente transaccional',
    (dir) => {
      const findings = productionFiles(join(root, dir)).flatMap((file) =>
        findSharedClientPromiseAll(relative(root, file), readFileSync(file, 'utf8')),
      );
      expect(findings).toEqual([]);
    },
  );
});
