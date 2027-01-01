import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

import { playwrightFileFilters } from './lib/e2e-r41-shards.mjs';
import {
  affectedSpecs,
  changedTestLines,
  dropVersionOnlyChanges,
  isVersionOnlyChange,
  changedUiTexts,
  importsChangedHelper,
  parseProvisionerMarkers,
  parseUnifiedDiff,
  selectE2E,
  spreadConflicts,
  unitPlan,
  usesRealApi,
  visibleTexts,
  checkErasureManifest,
  checkPortalSpecs,
  checkR41Assignment,
  findAsyncAnchoredWrappers,
  findConsecutiveReadingPolls,
  findSelectOptionMisuse,
  findUnanchoredWrapperUses,
  isLiveSpec,
  narrowRelatedTests,
  migrationColumnChanges,
  packagesForChanges,
  parseJestTotals,
  parseNameStatus,
  PORTAL_GUARD_PATTERN,
  portalGuardTrigger,
  routeFromAppFile,
} from './lib/prepush-checks.mjs';

const MANIFEST_TEXT = readFileSync('e2e/r41-shards.json', 'utf8');
// Recursivo: Playwright también recorre las subcarpetas.
const SPECS = readdirSync('e2e/tests', { recursive: true }).map(
  (name) => `e2e/tests/${name.replaceAll('\\', '/')}`,
);

test('parseNameStatus distingue renombrados', () => {
  assert.deepEqual(parseNameStatus('M\ta.ts\nR087\tviejo.ts\tnuevo.ts\nA\tb.ts\n'), [
    { status: 'M', path: 'a.ts', oldPath: null },
    { status: 'R', path: 'nuevo.ts', oldPath: 'viejo.ts' },
    { status: 'A', path: 'b.ts', oldPath: null },
  ]);
});

test('packagesForChanges: paquete tocado o cambio global', () => {
  const dirs = { 'apps/api': '@iwana/api', 'packages/ui': '@iwana/ui' };
  assert.deepEqual(packagesForChanges([{ path: 'packages/ui/src/Select.tsx' }], dirs), {
    all: false,
    names: ['@iwana/ui'],
  });
  assert.equal(packagesForChanges([{ path: 'pnpm-lock.yaml' }], dirs).all, true);
  assert.deepEqual(packagesForChanges([{ path: 'docs/x.md' }], dirs), { all: false, names: [] });
});

test('R4.1: solo los specs con API real necesitan parte', () => {
  assert.deepEqual(checkR41Assignment(SPECS, MANIFEST_TEXT), []);
  assert.deepEqual(
    checkR41Assignment([...SPECS, 'e2e/tests/portal-nuevo-flujo.spec.ts'], MANIFEST_TEXT),
    [],
  );
  const problems = checkR41Assignment(
    [...SPECS, 'e2e/tests/portal-nuevo-flujo-live.spec.ts'],
    MANIFEST_TEXT,
  );
  assert.equal(problems.length, 1);
  assert.match(problems[0], /sin asignar.*portal-nuevo-flujo-live\.spec\.ts/u);
});

test('los specs portal con API real sin asignar y los que desaparecen fallan', () => {
  const manifest = { files: [{ file: 'portal-a-live.spec.ts' }], portal: { specs: 2 } };
  const check = (source, total = 2) =>
    checkPortalSpecs(
      [
        { path: 'e2e/tests/portal-a-live.spec.ts', source: 'process.env.E2E_TENANT_SLUG' },
        { path: 'e2e/tests/portal-b.spec.ts', source },
      ].slice(0, total),
      manifest,
    );
  assert.deepEqual(check('page.route()'), []);
  assert.deepEqual(check('process.env.E2E_FICHA_EVIDENCE_DIR'), [], 'solo capturas');
  for (const source of [
    'if (!process.env.E2E_TENANT_SLUG) return;',
    "if (process.env.E2E_TENANT_SLUG) test('x', async () => {});",
    'process.env.API_BASE_URL',
    "process.env['E2E_TENANT_SLUG']",
    'const { E2E_TENANT_SLUG } = process.env;',
    "import { createDisposableTenant } from './disposable-tenant';",
  ]) {
    assert.match(check(source).join(), /portal-b\.spec\.ts usa la API real/u);
  }
  assert.match(check('', 1).join(), /hay 1 specs portal-\* y portal\.specs dice 2/u);
});

test('un spec portal en una subcarpeta cuenta igual que en la raíz', () => {
  const nested = 'e2e/tests/web/portal-x-live.spec.ts';
  assert.match(
    checkR41Assignment([...SPECS, nested], MANIFEST_TEXT).join(),
    /sin asignar.*portal-x-live/u,
  );
  const manifest = { files: [], portal: { specs: 1 } };
  const source = 'process.env.API_BASE_URL';
  assert.match(
    checkPortalSpecs([{ path: 'e2e/tests/web/portal-x.spec.ts', source }], manifest).join(),
    /portal-x\.spec\.ts usa la API real/u,
  );
});

test('los specs portal del repo cuadran con el manifiesto (número y API real)', () => {
  const specs = SPECS.filter((path) => path.endsWith('.spec.ts')).map((path) => ({
    path,
    source: readFileSync(path, 'utf8'),
  }));
  assert.deepEqual(checkPortalSpecs(specs, JSON.parse(MANIFEST_TEXT)), []);
});

const MIGRATION_239 = `
export class M implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(\`
      CREATE TABLE IF NOT EXISTS idem_records (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL,
        key_hmac CHAR(64) NOT NULL,
        amount numeric(12, 2) NOT NULL,
        tags text[] NOT NULL DEFAULT '{}',
        task_id UUID NOT NULL CONSTRAINT fk_x REFERENCES tasks(id) ON DELETE CASCADE,
        CONSTRAINT uq_x UNIQUE (tenant_id, key_hmac)
      )
    \`);
  }
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(\`ALTER TABLE other ADD COLUMN ignored text\`);
  }
}`;

function manifestWith(keys) {
  return keys
    .map((key) => {
      const [t, c] = key.split('.');
      return `  { t: '${t}', c: '${c}', k: 'EXCLUIDA', d: 'motivo' },`;
    })
    .join('\n');
}

test('migrationColumnChanges lee CREATE TABLE y ALTER TABLE del up()', () => {
  const { added } = migrationColumnChanges(MIGRATION_239);
  assert.deepEqual(
    added.filter((column) => column.text).map((column) => column.column),
    ['key_hmac', 'tags'],
  );
  assert.equal(
    added.some((column) => column.column === 'ignored'),
    false,
    'down() no cuenta',
  );

  const alter = migrationColumnChanges(`async up() { await q(\`
    ALTER TABLE subscriber_note
      ADD COLUMN IF NOT EXISTS external_id text NULL,
      ADD COLUMN import_batch_id uuid NULL,
      ADD CONSTRAINT ck CHECK (true),
      DROP COLUMN IF EXISTS old_body,
      RENAME COLUMN a TO b\`); } async down() {}`);
  assert.deepEqual(alter.added, [
    { table: 'subscriber_note', column: 'external_id', text: true },
    { table: 'subscriber_note', column: 'import_batch_id', text: false },
  ]);
  assert.deepEqual(alter.dropped, [{ table: 'subscriber_note', column: 'old_body' }]);
});

test('checkErasureManifest reproduce el rojo de la 239 (columnas HMAC sin clasificar)', () => {
  const spec = 'const EXPECTED_MANIFEST_SIZE = 2; // …';
  const base = ['a.x', 'b.y'];
  const missing = checkErasureManifest({
    migrations: [{ path: 'tenant/239_x.ts', source: MIGRATION_239 }],
    manifestSource: manifestWith(base),
    specSource: spec,
  });
  assert.deepEqual(missing.problems, [
    '239_x.ts: la columna de texto idem_records.key_hmac no está en text-erasure-manifest.ts',
    '239_x.ts: la columna de texto idem_records.tags no está en text-erasure-manifest.ts',
  ]);

  const full = [...base, 'idem_records.key_hmac', 'idem_records.tags'];
  const sizeOff = checkErasureManifest({
    migrations: [{ path: '239_x.ts', source: MIGRATION_239 }],
    manifestSource: manifestWith(full),
    specSource: spec,
  });
  assert.deepEqual(sizeOff.problems, [
    'el manifiesto D-BT-10 tiene 4 entradas y EXPECTED_MANIFEST_SIZE dice 2',
  ]);

  const ok = checkErasureManifest({
    migrations: [{ path: '239_x.ts', source: MIGRATION_239 }],
    manifestSource: manifestWith(full),
    specSource: 'const EXPECTED_MANIFEST_SIZE = 4;',
  });
  assert.deepEqual(ok, { problems: [], notes: [] });
});

test('checkErasureManifest: borrar una columna clasificada y nombres interpolados', () => {
  const drop = checkErasureManifest({
    migrations: [
      {
        path: '240_x.ts',
        source: 'async up() { q(`ALTER TABLE a DROP COLUMN x`) } async down() {}',
      },
    ],
    manifestSource: manifestWith(['a.x']),
    specSource: 'const EXPECTED_MANIFEST_SIZE = 1;',
  });
  assert.deepEqual(drop.problems, ['240_x.ts: a.x se borra y sigue en text-erasure-manifest.ts']);

  const resolved = migrationColumnChanges(
    "const BACKUP_TABLE = 'access_backup_240';\nasync up() { q(`CREATE TABLE ${BACKUP_TABLE} (payload jsonb)`) } async down() {}",
  );
  assert.deepEqual(resolved.added, [{ table: 'access_backup_240', column: 'payload', text: true }]);
  assert.deepEqual(
    migrationColumnChanges('async up() { q(`CREATE TABLE ${name} (payload jsonb)`) }').unparsed,
    ['CREATE TABLE ${name}'],
  );
});

test('checkErasureManifest cuadra con el manifiesto real y las migraciones 200-239', () => {
  const dir = 'packages/database/src/migrations/tenant';
  const migrations = readdirSync(dir)
    .filter((name) => /^2[0-3]\d_.*\.ts$/u.test(name) && !name.includes('.spec.'))
    .map((name) => ({ path: name, source: readFileSync(`${dir}/${name}`, 'utf8') }));
  const result = checkErasureManifest({
    migrations,
    manifestSource: readFileSync('apps/api/src/cli/text-erasure-manifest.ts', 'utf8'),
    specSource: readFileSync(
      'apps/api/src/cli/text-erasure-coverage.postgres.integration.spec.ts',
      'utf8',
    ),
  });
  assert.deepEqual(result.problems, []);
});

test('findSelectOptionMisuse: Select del DS falla, <select> nativo y marca pasan', () => {
  const sources = {
    'Momento del cobro': [{ path: 'Billing.tsx', source: '<Select label="Momento del cobro" />' }],
    País: [{ path: 'Profile.tsx', source: '<select aria-label="País">' }],
  };
  const find = (label) => sources[label] ?? [];
  // Línea de portal-billing-flow.spec.ts antes de 6a7068fa.
  const before = "    await page.getByLabel('Momento del cobro').selectOption('VENCIDO');";
  assert.match(
    findSelectOptionMisuse('e2e/tests/portal-billing-flow.spec.ts', before, find)[0],
    /portal-billing-flow\.spec\.ts:1: selectOption sobre «Momento del cobro».*chooseSelectOption/u,
  );
  const multiline =
    "await page\n  .getByRole('combobox', { name: 'Momento del cobro' })\n  .selectOption('X');";
  assert.equal(findSelectOptionMisuse('s.spec.ts', multiline, find).length, 1);
  assert.deepEqual(
    findSelectOptionMisuse('s.spec.ts', "await page.getByLabel('País').selectOption('CO');", find),
    [],
  );
  assert.deepEqual(
    findSelectOptionMisuse(
      's.spec.ts',
      'await locator.selectOption("x"); // prepush: select nativo',
      find,
    ),
    [],
  );
  assert.match(
    findSelectOptionMisuse('s.spec.ts', 'await locator.selectOption("x");', find)[0],
    /sin etiqueta/u,
  );
});

test('findConsecutiveReadingPolls detecta el sondeo corregido en 11c582ab', () => {
  const before = `
      let previous = '';
      await expect
        .poll(async () => {
          const now = JSON.stringify(await measureContrast(link, row));
          const stable = now === previous;
          previous = now;
          return stable;
        })
        .toBe(true);`;
  assert.deepEqual(findConsecutiveReadingPolls('s.spec.ts', before), [
    's.spec.ts:3: sondeo de «dos lecturas iguales» (previous)',
  ]);
  const after = `
  await expect
    .poll(() =>
      target.evaluate((element) => {
        let running = 0;
        for (let node = element; node; node = node.parentElement) running += node.getAnimations().length;
        return running;
      }),
    )
    .toBe(0);`;
  assert.deepEqual(findConsecutiveReadingPolls('s.spec.ts', after), []);
});

const RACES = `
  const run = <T>(operation: () => Promise<T>) => {
    const promise = TenantContext.run(context(), operation) as Promise<T>;
    void promise.catch(() => {});
    return promise;
  };
  const anchored = <T>(promise: Promise<T>): Promise<T> => {
    void promise.catch(() => {});
    return promise;
  };

  async function reserve(networkId: string): Promise<string> {
    return run(() => ipam.reserve(networkId));
  }

  async function createAddress(host: string): Promise<{ id: string; host: string }> {
    const body = { host };
    return run(() => service.create(body));
  }

  function correctAddress(id: string): Promise<unknown> {
    return run(() => service.correct(id));
  }

  it('carrera', async () => {
    reservation = reserve(networkId);
    attempt = createAddress('10.0.0.2');
    patch = anchored(reserve(networkId));
    correction = correctAddress('x');
    await expect(reservation).rejects.toThrow();
  });`;

test('findAsyncAnchoredWrappers y usos sin anclar (0d8a1dcb)', () => {
  const wrappers = findAsyncAnchoredWrappers('r.spec.ts', RACES);
  assert.deepEqual(
    wrappers.map((wrapper) => [wrapper.name, wrapper.anchor]),
    [
      ['reserve', 'run'],
      ['createAddress', 'run'],
    ],
  );
  const uses = findUnanchoredWrapperUses(
    RACES,
    wrappers.map((wrapper) => wrapper.name),
  );
  assert.deepEqual(
    uses.map((use) => `${use.variable}=${use.name}`),
    ['reservation=reserve', 'attempt=createAddress'],
  );
  assert.deepEqual(
    findAsyncAnchoredWrappers('r.spec.ts', 'async function f() { return g(); }'),
    [],
  );
});

test('routeFromAppFile y affectedSpecs', () => {
  assert.deepEqual(routeFromAppFile('apps/portal/src/app/(app)/dashboard/billing/[id]/page.tsx'), {
    app: 'portal',
    route: '/dashboard/billing',
  });
  assert.equal(routeFromAppFile('apps/portal/src/components/x.tsx'), null);

  const specs = [
    {
      path: 'e2e/tests/portal-billing.spec.ts',
      source: "await page.goto('/dashboard/billing?tab=x');",
    },
    {
      path: 'e2e/tests/portal-billing-docs.spec.ts',
      source: "await page.goto('/dashboard/billing-docs');",
    },
    { path: 'e2e/tests/web-billing.spec.ts', source: "await page.goto('/dashboard/billing');" },
    {
      path: 'e2e/tests/portal-helper-user.spec.ts',
      source: "import { x } from './helpers/contrast';",
    },
  ];
  const appFiles = [
    {
      path: 'apps/portal/src/app/(app)/dashboard/billing/page.tsx',
      source:
        "import { Policy } from '@/components/settings/BillingPolicySettingsClient';\nimport { Select } from '@iwana/ui';",
    },
    { path: 'apps/portal/src/components/settings/BillingPolicySettingsClient.tsx', source: '' },
  ];
  const fromComponent = affectedSpecs({
    changed: ['apps/portal/src/components/settings/BillingPolicySettingsClient.tsx'],
    specs,
    appFiles,
  });
  assert.deepEqual([...fromComponent.keys()], ['e2e/tests/portal-billing.spec.ts']);

  const fromDs = affectedSpecs({
    changed: ['packages/ui/src/components/Select.tsx'],
    specs,
    appFiles,
  });
  assert.deepEqual([...fromDs.keys()], ['e2e/tests/portal-billing.spec.ts']);

  // Un archivo de la consola web con el mismo nombre no arrastra specs del portal (ni al revés).
  const crossApp = affectedSpecs({
    changed: ['apps/web/src/lib/BillingPolicySettingsClient.tsx'],
    specs,
    appFiles,
  });
  assert.deepEqual([...crossApp.keys()], []);

  const fromHelper = affectedSpecs({ changed: ['e2e/tests/helpers/contrast.ts'], specs, appFiles });
  assert.deepEqual([...fromHelper.keys()], ['e2e/tests/portal-helper-user.spec.ts']);
});

test('isLiveSpec y parseJestTotals', () => {
  assert.equal(isLiveSpec('e2e/tests/portal-privacy-live.spec.ts'), true);
  assert.equal(isLiveSpec('e2e/tests/portal-billing-flow.spec.ts'), false);
  const output = [
    '@iwana/ui:test: Test Suites: 2 passed, 2 total',
    '@iwana/ui:test: Tests:       1 skipped, 10 passed, 11 total',
    '@iwana/api:test: Test Suites: 1 failed, 3 passed, 4 total',
    '@iwana/api:test: Tests:       2 failed, 40 passed, 42 total',
  ].join('\n');
  assert.deepEqual(parseJestTotals(output), {
    passed: 50,
    failed: 2,
    skipped: 1,
    total: 53,
    suites: 6,
    failedSuites: 1,
  });
});

// ── Selección por texto, pruebas cambiadas, unit relacionado ─────────────────

const PRIVACY_DIFF = `diff --git a/apps/portal/src/components/crm/expedientes/ConsentsPanel.tsx b/apps/portal/src/components/crm/expedientes/ConsentsPanel.tsx
--- a/apps/portal/src/components/crm/expedientes/ConsentsPanel.tsx
+++ b/apps/portal/src/components/crm/expedientes/ConsentsPanel.tsx
@@ -120,3 +120,0 @@ export function ConsentsPanel() {
-                        Registrar autorización
-          className="flex items-center gap-2"
-      import { Badge,
@@ -200,0 +198,2 @@ export function ConsentsPanel() {
+                  Registrar autorización
+ // Badge de estado
`;

test('visibleTexts: texto de usuario sí; clases, claves, imports y comentarios no', () => {
  assert.deepEqual(visibleTexts('                  Registrar autorización'), [
    'Registrar autorización',
  ]);
  assert.deepEqual(
    visibleTexts('<Button aria-label="Menú de usuario">Guardar cambios</Button>').sort(),
    ['Guardar cambios', 'Menú de usuario'],
  );
  assert.deepEqual(visibleTexts("completed: 'Completada',"), ['Completada']);
  assert.deepEqual(visibleTexts('`Creada ${fecha}`'), ['Creada']);
  for (const noise of [
    '  Badge,',
    'className="flex items-center gap-2"',
    "case 'Home':",
    "if (event.key === 'Enter') {",
    '/** mismo patrón que `Chart` de la app */',
    "import { Badge } from '@iwana/ui';",
    "const kind = 'button';",
    '// Resultados de la búsqueda',
  ]) {
    assert.deepEqual(visibleTexts(noise), [], noise);
  }
});

test('parseUnifiedDiff y changedUiTexts: el texto movido cuenta (borrado y añadido)', () => {
  const diffs = parseUnifiedDiff(PRIVACY_DIFF);
  assert.equal(diffs.length, 1);
  assert.equal(diffs[0].path, 'apps/portal/src/components/crm/expedientes/ConsentsPanel.tsx');
  assert.deepEqual(
    diffs[0].removed.map((line) => line.line),
    [120, 121, 122],
  );
  assert.deepEqual(
    diffs[0].added.map((line) => line.line),
    [198, 199],
  );
  const texts = changedUiTexts(diffs);
  assert.deepEqual([...texts.keys()], ['Registrar autorización']);
  assert.deepEqual([...texts.get('Registrar autorización').apps], ['portal']);
});

test('selectE2E: portal-privacy-live entra por el texto movido; lo común y lo web no', () => {
  const live = readFileSync('e2e/tests/portal-privacy-live.spec.ts', 'utf8');
  assert.match(live, /Registrar autorización/u);
  const specs = [
    { path: 'e2e/tests/portal-privacy-live.spec.ts', source: live },
    { path: 'e2e/tests/portal-otro.spec.ts', source: "await page.goto('/crm/otro');" },
    { path: 'e2e/tests/web-x.spec.ts', source: "getByText('Registrar autorización')" },
  ];
  const uiTexts = changedUiTexts(parseUnifiedDiff(PRIVACY_DIFF));
  const { selected, deferred } = selectE2E({ changed: [], specs, appFiles: [], uiTexts });
  assert.deepEqual([...selected.keys()], ['e2e/tests/portal-privacy-live.spec.ts']);
  assert.match(selected.get('e2e/tests/portal-privacy-live.spec.ts'), /Registrar autorización/u);
  assert.equal(deferred.size, 0);
  // Con más de `maxSpecsPerText` coincidencias el texto es genérico: no selecciona por sí solo.
  const many = Array.from({ length: 3 }, (_, i) => ({
    path: `e2e/tests/portal-m${i}.spec.ts`,
    source: "getByText('Guardar cambios')",
  }));
  const generic = selectE2E({
    changed: [],
    specs: many,
    appFiles: [],
    uiTexts: new Map([['Guardar cambios', { apps: new Set(['portal']), files: new Set() }]]),
    maxSpecsPerText: 2,
  });
  assert.equal(generic.selected.size, 0);
  assert.deepEqual(generic.generic, [{ text: 'Guardar cambios', specs: 3 }]);
});

test('selectE2E: vacío sin cambios; spec y ayudante cambiados se seleccionan; la ruta se difiere', () => {
  const specs = [
    { path: 'e2e/tests/portal-a.spec.ts', source: "import { f } from './helpers/ayuda';" },
    { path: 'e2e/tests/portal-b.spec.ts', source: "await page.goto('/crm/clientes');" },
  ];
  const appFiles = [{ path: 'apps/portal/src/app/(app)/crm/clientes/page.tsx', source: '' }];
  const empty = selectE2E({ changed: [], specs, appFiles, uiTexts: new Map() });
  assert.equal(empty.selected.size + empty.deferred.size, 0);
  const result = selectE2E({
    changed: ['e2e/tests/helpers/ayuda.ts', 'apps/portal/src/app/(app)/crm/clientes/page.tsx'],
    specs,
    appFiles,
    uiTexts: new Map(),
  });
  assert.deepEqual([...result.selected.keys()], ['e2e/tests/portal-a.spec.ts']);
  assert.deepEqual([...result.deferred.keys()], ['e2e/tests/portal-b.spec.ts']);
  assert.equal(importsChangedHelper(specs[0].source, ['e2e/tests/helpers/ayuda.ts']), true);
  assert.equal(importsChangedHelper(specs[1].source, ['e2e/tests/helpers/ayuda.ts']), false);
});

test('usesRealApi y parseProvisionerMarkers', () => {
  assert.equal(usesRealApi('e2e/tests/portal-x-live.spec.ts', ''), true);
  assert.equal(
    usesRealApi('e2e/tests/portal-billing-flow.spec.ts', 'process.env.E2E_TENANT_SLUG'),
    true,
  );
  assert.equal(usesRealApi('e2e/tests/portal-y.spec.ts', 'page.route()'), false);
  const markers = parseProvisionerMarkers(
    [
      'E2E_SETUP=OK|tenants=a',
      'E2E_PLAYWRIGHT_PASSED=1',
      'E2E_PLAYWRIGHT_FAILED=2',
      'E2E_PLAYWRIGHT_SKIPPED=0',
      'E2E_PLAYWRIGHT_FAILED_TEST=e2e/tests/portal-privacy-live.spec.ts:350 › a',
      'E2E_CLEANUP=OK',
      'E2E_TOTAL_DURATION_MS=5',
    ].join('\n'),
  );
  assert.equal(markers.passed, 1);
  assert.equal(markers.failed, 2);
  assert.equal(markers.setupOk && markers.ran && markers.cleanup === 'OK', true);
  assert.equal(markers.failedTests.length, 1);
  assert.equal(parseProvisionerMarkers('nada').setupOk, false);
});

test('playwrightFileFilters conserva archivo:línea fuera de la expresión', () => {
  assert.deepEqual(playwrightFileFilters(['a.spec.ts', 'b.spec.ts:350']), [
    '[/\\\\]a\\.spec\\.ts$',
    '[/\\\\]b\\.spec\\.ts$:350',
  ]);
});

const SPEC = `import { test } from '@playwright/test';
test.describe('grupo', () => {
  test.beforeEach(async () => {
    await preparar();
  });

  test('uno', async ({ page }) => {
    await page.goto('/a');
  });

  test(
    'dos',
    async ({ page }) => {
      await page.goto('/b');
    },
  );
});
`;

function hunks(...ranges) {
  return {
    hunks: ranges.map(([start, count, removedText = []]) => ({ start, count, removedText })),
  };
}

test('changedTestLines: líneas de las pruebas tocadas; fuera de ellas es `outside`; spec nuevo = completo', () => {
  assert.deepEqual(changedTestLines(SPEC, hunks([8, 1])), {
    whole: false,
    outside: false,
    lines: [7],
  });
  assert.deepEqual(changedTestLines(SPEC, hunks([14, 1], [8, 1])).lines, [7, 11]);
  // Línea de `test(` partida en varias: cuenta la del nombre dentro del bloque.
  assert.deepEqual(changedTestLines(SPEC, hunks([12, 1])).lines, [11]);
  // Preparación (beforeEach) o ayudante cambiado: `outside` y completo solo para --full.
  assert.deepEqual(changedTestLines(SPEC, hunks([4, 1])), {
    whole: true,
    outside: true,
    lines: [],
  });
  const mixed = changedTestLines(SPEC, hunks([4, 1], [8, 1]));
  assert.deepEqual([mixed.whole, mixed.outside, mixed.lines], [true, true, [7]]);
  assert.equal(changedTestLines(SPEC, hunks([8, 1]), true).outside, true); // ayudante importado
  assert.deepEqual(changedTestLines(SPEC, null), { whole: true, outside: false, lines: [] });
  // Borrado dentro de una prueba: esa prueba; una prueba entera borrada: nada que repetir.
  assert.deepEqual(changedTestLines(SPEC, hunks([8, 0])).lines, [7]);
  assert.deepEqual(changedTestLines(SPEC, hunks([10, 0, ["  test('tres', async () => {"]])), {
    whole: false,
    outside: false,
    lines: [],
  });
});

test('narrowRelatedTests: hasta 100 todo; con más, cambiados y de los archivos cambiados; nunca en silencio', () => {
  const few = ['a/x.spec.ts', 'b/y.spec.ts'];
  assert.deepEqual(narrowRelatedTests(few, ['a/x.ts']), { run: few, rest: 0 });
  const many = Array.from({ length: 150 }, (_, i) => `apps/portal/src/lejos/otro${i}.spec.tsx`);
  const near = [
    'apps/portal/src/crm/Panel.spec.tsx', // mismo nombre
    'apps/portal/src/crm/Panel.estados.spec.tsx', // mismo nombre con aspecto
    'apps/portal/src/crm/Otra.spec.tsx', // misma carpeta
    'apps/portal/src/cambiado.spec.tsx', // spec cambiado
  ];
  const changed = ['apps/portal/src/crm/Panel.tsx', 'apps/portal/src/cambiado.spec.tsx'];
  const result = narrowRelatedTests([...many, ...near], changed);
  assert.deepEqual([...result.run].sort(), [...near].sort());
  assert.equal(result.rest, 150);
  // Nada cerca: cero que correr, pero el resto se cuenta para el aviso.
  const none = narrowRelatedTests(many.concat('x/y.spec.ts'), ['q/z.ts']);
  assert.deepEqual([none.run.length, none.rest], [0, 151]);
});

const PACKAGES = {
  'apps/web': {
    name: '@iwana/web',
    deps: ['@iwana/ui', '@iwana/shared'],
    hasJest: true,
    mapped: ['@iwana/ui', '@iwana/shared'],
  },
  'apps/api': {
    name: '@iwana/api',
    deps: ['@iwana/db', '@iwana/shared'],
    hasJest: true,
    mapped: ['@iwana/db', '@iwana/shared'],
  },
  'packages/ui': {
    name: '@iwana/ui',
    deps: ['@iwana/shared'],
    hasJest: true,
    mapped: ['@iwana/shared'],
  },
  'packages/database': { name: '@iwana/db', deps: ['@iwana/shared'], hasJest: true, mapped: [] },
  'packages/shared': { name: '@iwana/shared', deps: [], hasJest: true, mapped: [] },
  'packages/storage': { name: '@iwana/storage', deps: [], hasJest: false, mapped: [] },
};

test('unitPlan: relacionadas en el paquete y en dependientes; vacío; paquete completo con motivo', () => {
  const plan = (changes) =>
    Object.fromEntries(
      unitPlan(
        changes.map((path) => ({ status: 'M', path })),
        PACKAGES,
      ).map((p) => [p.name, p]),
    );
  const ui = plan(['packages/ui/src/lib/listbox.ts']);
  assert.equal(ui['@iwana/ui'].mode, 'related');
  assert.equal(ui['@iwana/web'].mode, 'related'); // dependiente que resuelve @iwana/ui a src
  assert.deepEqual(ui['@iwana/web'].roots, ['apps/web', 'packages/ui']);
  assert.equal(ui['@iwana/api'].mode, 'none');
  // Sin cambios de código: nada. Documentos del paquete no cuentan.
  assert.equal(plan(['docs/x.md'])['@iwana/web'].mode, 'none');
  assert.equal(plan(['apps/web/README.md'])['@iwana/web'].mode, 'none');
  // Una dependencia que Jest no resuelve a src (el db del fixture, sin mapa): completo, nunca selección vacía.
  const shared = plan(['packages/shared/src/index.ts']);
  assert.equal(shared['@iwana/db'].mode, 'full');
  assert.match(shared['@iwana/db'].reason, /fuera de src/u);
  assert.equal(shared['@iwana/api'].mode, 'related');
  // Configuración: no corre el paquete entero aquí; AVISO y suite completa en CI.
  const config = plan(['apps/api/jest.config.js'])['@iwana/api'];
  assert.equal(config.mode, 'none');
  assert.match(config.warn, /configuración cambiada.*suite completa en CI/u);
  assert.match(plan(['packages/ui/package.json'])['@iwana/web'].warn, /suite completa en CI/u);
  const mixed = plan(['apps/api/jest.config.js', 'apps/api/src/a.ts'])['@iwana/api'];
  assert.deepEqual(
    [mixed.mode, mixed.files, Boolean(mixed.warn)],
    ['related', ['apps/api/src/a.ts'], true],
  );
  // Un borrado no se pasa a Jest (no existe en la copia).
  const deleted = unitPlan([{ status: 'D', path: 'apps/web/src/a.ts' }], PACKAGES).find(
    (p) => p.name === '@iwana/web',
  );
  assert.equal(deleted.mode, 'none');
});

test('spreadConflicts: MOD13 junto a cierre de venta sin margen; con margen o sin ancla no', () => {
  const manifest = JSON.parse(MANIFEST_TEXT);
  const venta = 'portal-mod05-cierre-venta-live.spec.ts';
  const mod13 = 'portal-network-provisioning-live.spec.ts';
  const conflict = spreadConflicts(
    [mod13, venta, 'portal-mod05-ficha-uisp-live.spec.ts'],
    manifest,
  );
  assert.equal(conflict.length, 1);
  assert.deepEqual([conflict[0].file, conflict[0].between, conflict[0].min], [venta, 1, 9]);
  const filler = Array.from({ length: 9 }, (_, i) => `portal-mod05-x${i}-live.spec.ts`);
  assert.deepEqual(spreadConflicts([venta, ...filler, mod13], manifest), []);
  assert.deepEqual(spreadConflicts([venta], manifest), []);
  assert.deepEqual(spreadConflicts([mod13], manifest), []);
});

test('selectE2E con los specs reales: el tope del gate conserva portal-privacy-live', () => {
  const specs = [
    ...readdirSync('e2e/tests').filter((name) => /^(portal|web)-.*\.spec\.ts$/u.test(name)),
  ].map((name) => ({
    path: `e2e/tests/${name}`,
    source: readFileSync(`e2e/tests/${name}`, 'utf8'),
  }));
  const uiTexts = changedUiTexts(parseUnifiedDiff(PRIVACY_DIFF));
  // El tope que pasa el gate (prepush.mjs no se puede importar: ejecuta al cargarse).
  const gate = readFileSync('scripts/prepush.mjs', 'utf8');
  const cap = Number(/\bmaxSpecsPerText: (\d+)/u.exec(gate)?.[1]);
  assert.ok(cap >= 1, 'prepush.mjs ya no declara maxSpecsPerText');
  const { selected, generic } = selectE2E({
    changed: [],
    specs,
    appFiles: [],
    uiTexts,
    maxSpecsPerText: cap,
  });
  assert.ok(
    selected.has('e2e/tests/portal-privacy-live.spec.ts'),
    `tope ${cap}; genéricos: ${JSON.stringify(generic)}`,
  );
});

const PKG = { name: '@iwana/x', version: '0.1.1', dependencies: { a: '1.0.0' } };
const pkgText = (extra = {}, space = 2) => JSON.stringify({ ...PKG, ...extra }, null, space);

test('isVersionOnlyChange: compara el JSON, no el texto', () => {
  assert.equal(isVersionOnlyChange(pkgText(), pkgText({ version: '0.1.2' })), true);
  // Otro formato y otro orden de claves con el mismo contenido: solo versión.
  const reordered = JSON.stringify({
    dependencies: PKG.dependencies,
    version: '0.1.2',
    name: PKG.name,
  });
  assert.equal(isVersionOnlyChange(pkgText(), reordered), true);
  assert.equal(isVersionOnlyChange(pkgText(), pkgText({ version: '0.1.2' }, 4)), true);
  // Versión más dependencia, o cualquier otro campo: es un cambio.
  assert.equal(
    isVersionOnlyChange(pkgText(), pkgText({ version: '0.1.2', dependencies: { a: '2.0.0' } })),
    false,
  );
  assert.equal(
    isVersionOnlyChange(pkgText(), pkgText({ version: '0.1.2', scripts: { t: 'x' } })),
    false,
  );
  assert.equal(isVersionOnlyChange(pkgText(), pkgText({ name: '@iwana/y' })), false);
  // Nuevo o borrado (falta un lado) o ilegible: es un cambio.
  assert.equal(isVersionOnlyChange(null, pkgText()), false);
  assert.equal(isVersionOnlyChange(pkgText(), null), false);
  assert.equal(isVersionOnlyChange('{ no es json', pkgText()), false);
});

test('dropVersionOnlyChanges y packagesForChanges: la versión sola no es cambio; el lockfile sí es global', () => {
  const dirs = { 'apps/api': '@iwana/api', 'packages/shared': '@iwana/shared' };
  const files = {
    'package.json': [pkgText(), pkgText({ version: '0.1.2' })],
    'apps/api/package.json': [pkgText(), pkgText({ version: '0.1.2' })],
    'packages/shared/package.json': [
      pkgText(),
      pkgText({ version: '0.1.2', dependencies: { a: '2.0.0' } }),
    ],
  };
  const read = (side) => (path) => files[path]?.[side] ?? null;
  const change = (status, path) => ({ status, path, oldPath: null });
  const changes = [
    change('M', 'package.json'),
    change('M', 'apps/api/package.json'),
    change('M', 'packages/shared/package.json'),
    change('M', 'CHANGELOG.md'),
  ];
  const kept = dropVersionOnlyChanges(changes, read(0), read(1)).map((c) => c.path);
  assert.deepEqual(kept, ['packages/shared/package.json', 'CHANGELOG.md']);
  // Solo versión en la raíz y en un paquete: ningún paquete tocado, nada global.
  const onlyVersions = dropVersionOnlyChanges(changes.slice(0, 2), read(0), read(1));
  assert.deepEqual(packagesForChanges(onlyVersions, dirs), { all: false, names: [] });
  // Raíz con otro campo: global. package.json nuevo o borrado: no se descarta. Lockfile: global.
  const rootWithDependency = {
    'package.json': [pkgText(), pkgText({ version: '0.1.2', scripts: { t: 'x' } })],
  };
  const rootKept = dropVersionOnlyChanges(
    [change('M', 'package.json')],
    (p) => rootWithDependency[p][0],
    (p) => rootWithDependency[p][1],
  );
  assert.equal(packagesForChanges(rootKept, dirs).all, true);
  const addedOrDeleted = dropVersionOnlyChanges(
    [change('A', 'apps/api/package.json'), change('D', 'packages/shared/package.json')],
    () => pkgText(),
    () => pkgText({ version: '0.1.2' }),
  );
  assert.equal(addedOrDeleted.length, 2);
  assert.equal(packagesForChanges([change('M', 'pnpm-lock.yaml')], dirs).all, true);
});

test('release-notes.json: Jest lo sigue y el recorte conserva release-notes.spec.ts', () => {
  const listed = spawnSync(
    'pnpm',
    [
      'exec',
      'jest',
      '--roots',
      `${process.cwd()}/packages/shared/src`,
      '--findRelatedTests',
      `${process.cwd()}/packages/shared/src/release/release-notes.json`,
      '--listTests',
    ],
    { cwd: 'packages/shared', encoding: 'utf8' },
  );
  assert.match(listed.stdout, /release\/release-notes\.spec\.ts/u);
  const tests = Array.from(
    { length: 120 },
    (_, i) => `packages/shared/src/lejos/otro${i}.spec.ts`,
  ).concat('packages/shared/src/release/release-notes.spec.ts');
  const { run, rest } = narrowRelatedTests(tests, [
    'packages/shared/src/release/release-notes.json',
  ]);
  assert.deepEqual(run, ['packages/shared/src/release/release-notes.spec.ts']);
  assert.equal(rest, 120);
});

test('guardas del portal: se disparan por el portal y lo que leen, con borrados y renombrados', () => {
  const trigger = (text) => portalGuardTrigger(parseNameStatus(text));
  assert.equal(trigger('M\tapps/portal/src/a.spec.tsx\n'), 'apps/portal/src/a.spec.tsx');
  assert.equal(trigger('D\tapps/portal/src/a.tsx\n'), 'apps/portal/src/a.tsx');
  assert.equal(
    trigger('R090\tapps/portal/src/a.ts\tpackages/shared/src/a.ts\n'),
    'apps/portal/src/a.ts',
  );
  assert.ok(trigger('M\tpackages/ui/src/index.ts\n'));
  assert.ok(trigger('A\tapps/web/src/a.ts\n'));
  assert.equal(trigger('M\tapps/api/src/a.ts\nM\te2e/tests/portal-x.spec.ts\n'), null);
});

test('guardas del portal: el patrón encuentra las del repo', () => {
  const pattern = new RegExp(PORTAL_GUARD_PATTERN, 'u');
  const found = readdirSync('apps/portal/src', { recursive: true })
    .map((name) => name.replaceAll('\\', '/'))
    .filter((name) => pattern.test(name));
  for (const guard of [
    'lib/jest-context-mocks-stable.structure.spec.ts',
    'components/shared/z-layer-contract.structure.spec.ts',
    'architecture/ui-reuse.arch.spec.ts',
    'architecture/c3-no-token-storage.arch.spec.ts',
    'components/scheduling/scheduling-no-role-access.arch.spec.ts',
  ]) {
    assert.ok(found.includes(guard), guard);
  }
  assert.equal(pattern.test('components/a.spec.tsx'), false);
});
