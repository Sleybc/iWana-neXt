import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

import {
  affectedSpecs,
  checkErasureManifest,
  checkR41Assignment,
  findAsyncAnchoredWrappers,
  findConsecutiveReadingPolls,
  findSelectOptionMisuse,
  findUnanchoredWrapperUses,
  isLiveSpec,
  migrationColumnChanges,
  packagesForChanges,
  parseJestTotals,
  parseNameStatus,
  routeFromAppFile,
} from './lib/prepush-checks.mjs';

const MANIFEST_TEXT = readFileSync('e2e/r41-shards.json', 'utf8');
const SPECS = readdirSync('e2e/tests').map((name) => `e2e/tests/${name}`);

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

test('R4.1: el árbol actual cuadra y un spec portal nuevo sin parte falla', () => {
  assert.deepEqual(checkR41Assignment(SPECS, MANIFEST_TEXT), []);
  const problems = checkR41Assignment(
    [...SPECS, 'e2e/tests/portal-nuevo-flujo.spec.ts'],
    MANIFEST_TEXT,
  );
  assert.equal(problems.length, 1);
  assert.match(problems[0], /sin asignar.*portal-nuevo-flujo\.spec\.ts/u);
  // Los specs web y las carpetas de capturas no cuentan.
  assert.deepEqual(
    checkR41Assignment(
      [...SPECS, 'e2e/tests/web-x.spec.ts', 'e2e/tests/portal-a.spec.ts-snapshots'],
      MANIFEST_TEXT,
    ),
    [],
  );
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
