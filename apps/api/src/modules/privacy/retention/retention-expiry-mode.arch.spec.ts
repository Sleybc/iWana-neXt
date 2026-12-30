import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import * as ts from 'typescript';

/**
 * Ningún proceso anonimiza por lote: lo decide una persona. En producción, `runTenantBatch` solo se
 * nombra para llamarlo con `mode: 'classify'` escrito a la vista.
 */
const SOURCE_ROOT = resolve(__dirname, '../../..');
const DEFINITION = 'modules/privacy/retention/retention-expiry.service.ts';

function productionFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return productionFiles(path);
    return path.endsWith('.ts') && !path.endsWith('.spec.ts') ? [path] : [];
  });
}

/** Veces que se nombra y veces que se llama clasificando. */
function usage(text: string): { named: number; classifying: number } {
  let classifying = 0;
  const visit = (node: ts.Node): void => {
    const input = ts.isCallExpression(node) ? node.arguments[1] : undefined;
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'runTenantBatch' &&
      input &&
      ts.isObjectLiteralExpression(input) &&
      !input.properties.some(ts.isSpreadAssignment) &&
      input.properties.some(
        (property) =>
          ts.isPropertyAssignment(property) &&
          property.name.getText() === 'mode' &&
          ts.isStringLiteral(property.initializer) &&
          property.initializer.text === 'classify',
      )
    )
      classifying += 1;
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile('source.ts', text, ts.ScriptTarget.Latest, true));
  return { named: text.match(/runTenantBatch/gu)?.length ?? 0, classifying };
}

describe('Vencimiento de retención: ningún proceso usa el modo apply', () => {
  it('solo el procesador llama al lote, y siempre clasificando', () => {
    const users = productionFiles(SOURCE_ROOT).flatMap((path) => {
      const file = relative(SOURCE_ROOT, path).replaceAll('\\', '/');
      const found = usage(readFileSync(path, 'utf8'));
      return found.named > 0 && file !== DEFINITION ? [{ file, ...found }] : [];
    });
    expect(users).toEqual([
      {
        file: 'modules/privacy/retention/retention-expiry.processor.ts',
        named: 1,
        classifying: 1,
      },
    ]);
  });

  it.each([
    ["service.runTenantBatch(manager, { mode: 'classify', runId })", 1],
    ["service.runTenantBatch(manager, { mode: 'apply', runId })", 0],
    ['service.runTenantBatch(manager, { mode, runId })', 0],
    ["service.runTenantBatch(manager, { mode: 'classify', ...input })", 0],
    ['service.runTenantBatch(manager, input)', 0],
    ["service['runTenantBatch'](manager, { mode: 'classify' })", 0],
  ])('reconoce %s', (text, classifying) => {
    expect(usage(text)).toEqual({ named: 1, classifying });
  });
});
