/**
 * Pruebas del motor del gate de reutilización (contrato DS «lenguaje visual
 * único» §4.5). Fuentes en memoria o en un directorio temporal: no dependen del
 * estado de `apps/`.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';

import {
  analyzeSource,
  classifyClass,
  diffBaseline,
  evaluateGate,
  planBaselineUpdate,
  scanTree,
  toBaseline,
  validateExceptions,
  type AnalyzeContext,
  type Baseline,
  type Finding,
  type Scope,
} from './ui-reuse.engine';

const appCtx: AnalyzeContext = { scope: 'app', uiExports: new Set(['Card', 'Button']) };
const uiCtx: AnalyzeContext = { scope: 'ui', uiExports: new Set() };

const rules = (source: string, ctx: AnalyzeContext = appCtx, file = 'x.tsx'): string[] =>
  analyzeSource(source, file, ctx)
    .map((f) => f.rule)
    .sort();

describe('classifyClass (§4.3)', () => {
  it.each([
    ['bg-white', 'color'],
    ['dark:hover:bg-gray-800', 'color'],
    ['border-red-500', 'shape'],
    ['border', 'shape'],
    ['text-sm', 'typography'],
    ['text-[13px]', 'typography'],
    ['text-error-700', 'color'],
    ['font-semibold', 'typography'],
    ['leading-5', 'typography'],
    ['rounded-xl', 'shape'],
    ['shadow-iwana-soft', 'shape'],
    ['ring-2', 'color'],
    ['opacity-50', 'color'],
    ['h-12', 'measure'],
    ['min-h-11', 'measure'],
    ['size-4', 'measure'],
    ['px-4', 'measure'],
    ['md:p-6', 'measure'],
    ['!mt-2', 'important'],
    ['mt-2!', 'important'],
  ])('%s es clase prohibida (%s)', (token, category) => {
    expect(classifyClass(token)).toBe(category);
  });

  it.each([
    'w-full',
    'max-w-3xl',
    'w-[28rem]',
    'min-w-0',
    'col-span-2',
    'mt-4',
    '-ml-2',
    'flex',
    'grid-cols-[1fr_2fr]',
    'max-h-96',
    'truncate',
    'text-center',
    'whitespace-nowrap',
    'z-(--z-modal)',
    'sr-only',
    'hidden',
    'md:hidden',
    '[&_p]:mt-2',
    'border-collapse',
  ])('%s es layout permitido', (token) => {
    expect(classifyClass(token)).toBeNull();
  });
});

describe('analyzeSource — U1 y U2', () => {
  it('cuenta los cuatro nativos y la tabla, y deja pasar el JSX de componentes', () => {
    const source = `
      export const A = () => (
        <div>
          <button type="button">a</button>
          <input name="n" />
          <select><option>1</option></select>
          <textarea />
          <table />
          <Button>ok</Button>
        </div>
      );`;
    expect(rules(source)).toEqual([
      'U1:button',
      'U1:input',
      'U1:select',
      'U1:table',
      'U1:textarea',
    ]);
  });

  it('separa el checkbox y exime hidden, file y radio (P1)', () => {
    const source = `
      export const A = () => (
        <form>
          <input type="checkbox" />
          <input type="hidden" />
          <input type="file" />
          <input type="radio" />
          <input type="text" />
          <input type={kind} />
        </form>
      );`;
    expect(rules(source)).toEqual(['U1:checkbox', 'U1:input', 'U1:input']);
  });

  it('detecta role literal prohibido y no los roles permitidos', () => {
    const source = `
      export const A = () => (
        <div>
          <div role="tablist" />
          <div role={'dialog'} />
          <ul role="listbox" />
          <div role="combobox" />
          <div role="menu" />
          <div role="status" />
          <div role={dynamicRole} />
        </div>
      );`;
    expect(rules(source)).toEqual(['U2', 'U2', 'U2', 'U2', 'U2']);
  });

  it('en packages/ui no aplica U1, U2, U5 ni U6 (los primitives son la implementación)', () => {
    const source = `
      export const PortalButton = () => <button role="dialog" className="bg-gray-100">x</button>;
      export const fooClassName = 'x';`;
    expect(rules(source, uiCtx)).toEqual(['U4:gray']);
  });
});

describe('analyzeSource — U3', () => {
  it('marca className con clases de color, forma, medida o tipografía sobre un primitive', () => {
    const source = `
      import { Button, Card as Panel } from '@iwana/ui';
      export const A = () => (
        <div className="bg-white p-4">
          <Button className="w-full mt-2">layout</Button>
          <Button className="h-12 px-6">medida</Button>
          <Panel className={cn('rounded-xl', open && 'shadow-lg')}>forma</Panel>
          <Button className={\`text-sm \${x}\`}>tipografía</Button>
          <Button className="!bg-red-600">importante</Button>
        </div>
      );`;
    const found = analyzeSource(source, 'x.tsx', appCtx).filter((f) => f.rule === 'U3');
    expect(found.map((f) => f.categories)).toEqual([
      ['measure'],
      ['shape'],
      ['typography'],
      ['important'],
    ]);
  });

  it('ignora className de elementos que no son primitives de @iwana/ui', () => {
    const source = `
      import { Button } from './local';
      export const A = () => <Button className="bg-white h-12">x</Button>;`;
    expect(rules(source)).not.toContain('U3');
  });

  it('cubre las props *ClassName y el namespace import', () => {
    const source = `
      import * as UI from '@iwana/ui';
      export const A = () => <UI.Input inputClassName="h-12" />;`;
    expect(rules(source)).toEqual(['U3']);
  });
});

describe('analyzeSource — U3, exenciones de §4.3 (v2.32)', () => {
  const u3 = (source: string): Finding[] =>
    analyzeSource(source, 'x.tsx', appCtx).filter((f) => f.rule === 'U3');

  it('SkeletonBlock: medida y forma son su API; color y tipografía siguen contando', () => {
    const pasa = `
      import { SkeletonBlock } from '@iwana/ui';
      export const A = () => <SkeletonBlock className="h-24 w-full rounded-2xl min-h-11 p-2 border shadow-lg" />;`;
    expect(u3(pasa)).toHaveLength(0);
    const cuenta = `
      import { SkeletonBlock } from '@iwana/ui';
      export const A = () => <SkeletonBlock className="h-24 bg-white text-sm" />;`;
    expect(u3(cuenta).map((f) => f.categories)).toEqual([['color', 'typography']]);
  });

  it('SkeletonBlock: el modificador ! sigue contando', () => {
    const source = `
      import { SkeletonBlock } from '@iwana/ui';
      export const A = () => <SkeletonBlock className="!h-24" />;`;
    expect(u3(source).map((f) => f.categories)).toEqual([['important']]);
  });

  it.each([
    'Card',
    'Alert',
    'DialogContent',
    'DialogBody',
    'TabsList',
    'TabsContent',
    'SkeletonBlock',
  ])('%s: h-full, min-h-0 y size-full son layout (también con variante)', (name) => {
    const source = `
        import { ${name} } from '@iwana/ui';
        export const A = () => <${name} className="h-full min-h-0 size-full md:h-full" />;`;
    expect(u3(source)).toHaveLength(0);
  });

  it('h-full, min-h-0 y size-full siguen contando sobre un control', () => {
    const source = `
      import { Button, Input, Select, Textarea, DatePicker, MultiSelect, Badge } from '@iwana/ui';
      export const A = () => (
        <>
          <Button className="h-full" />
          <Input className="min-h-0" />
          <Select className="size-full" />
          <Textarea className="h-full" />
          <DatePicker className="h-full" />
          <MultiSelect className="min-h-0" />
          <Badge className="size-full" />
        </>
      );`;
    expect(u3(source)).toHaveLength(7);
  });

  it('la exención de llenar es solo h-full, min-h-0 y size-full: h-fit, h-auto, h-screen y min-h-11 siguen contando sobre Card', () => {
    const source = `
      import { Card } from '@iwana/ui';
      export const A = () => (
        <>
          <Card className="h-fit" />
          <Card className="h-auto" />
          <Card className="h-screen" />
          <Card className="min-h-11" />
          <Card className="px-4 bg-white" />
        </>
      );`;
    expect(u3(source)).toHaveLength(5);
  });

  it('la exención se decide por el primitive exportado, no por el alias local ni por el namespace', () => {
    const alias = `
      import { Card as Panel, Button as Card } from '@iwana/ui';
      export const A = () => (
        <>
          <Panel className="h-full" />
          <Card className="h-full" />
        </>
      );`;
    expect(u3(alias)).toHaveLength(1);
    const namespace = `
      import * as UI from '@iwana/ui';
      export const A = () => (
        <>
          <UI.Card className="h-full" />
          <UI.SkeletonBlock className="h-8 rounded-lg" />
          <UI.Input className="h-full" />
        </>
      );`;
    expect(u3(namespace)).toHaveLength(1);
  });

  it('las exenciones no tapan otras clases prohibidas del mismo className', () => {
    const source = `
      import { Card } from '@iwana/ui';
      export const A = () => <Card className="h-full min-h-0 bg-white rounded-xl" />;`;
    const [finding] = u3(source);
    expect(finding?.categories).toEqual(['color', 'shape']);
    expect(finding?.detail).not.toContain('h-full');
  });
});

describe('analyzeSource — U3, color y forma de §4.3 (v2.35, E11)', () => {
  it.each([
    ['accent-iwana-primary', 'color'],
    ['dark:accent-white', 'color'],
    ['caret-iwana-primary', 'color'],
    ['decoration-iwana-secondary-700', 'color'],
    ['hover:placeholder-gray-400', 'color'],
    ['divide-line-subtle', 'shape'],
    ['divide-y', 'shape'],
    ['md:divide-x', 'shape'],
  ])('%s cuenta como %s', (token, category) => {
    expect(classifyClass(token)).toBe(category);
  });

  it.each([
    ['accent-iwana-primary', 'color'],
    ['caret-iwana-primary', 'color'],
    ['decoration-iwana-primary', 'color'],
    ['placeholder-iwana-neutral-700', 'color'],
    ['divide-y', 'shape'],
  ])('un %s en el className de un primitive es un hallazgo U3 de %s', (token, category) => {
    const source = `
      import { Card } from '@iwana/ui';
      export const A = () => <Card className="${token}">x</Card>;`;
    const found = analyzeSource(source, 'x.tsx', appCtx).filter((f) => f.rule === 'U3');
    expect(found.map((f) => f.categories)).toEqual([[category]]);
  });

  it('las mismas clases sobre un div de layout no cuentan, aunque esté dentro de un Card padding none', () => {
    const source = `
      import { Card } from '@iwana/ui';
      export const A = () => (
        <Card padding="none">
          <div className="divide-y accent-red-500 p-4">x</div>
        </Card>
      );`;
    expect(rules(source)).not.toContain('U3');
  });

  it('el layout de al lado no se contagia: divide-* no tapa ni se suma a clases permitidas', () => {
    const source = `
      import { Card } from '@iwana/ui';
      export const A = () => <Card className="w-full divide-y mt-2">x</Card>;`;
    const found = analyzeSource(source, 'x.tsx', appCtx).filter((f) => f.rule === 'U3');
    expect(found.map((f) => f.categories)).toEqual([['shape']]);
  });
});

describe('analyzeSource — U4', () => {
  it('cuenta cada familia fuera de token una vez por ocurrencia', () => {
    const source = `
      export const A = () => (
        <div
          className="bg-[#fff] h-[30px] min-h-[2rem] rounded-[10px] shadow-[0_0_4px_red] text-red-600 dark:bg-gray-900 text-gray-500"
          style={{ color: '#a5c330' }}
        />
      );`;
    const counted = rules(source);
    const count = (rule: string): number => counted.filter((r) => r === rule).length;
    expect(count('U4:hex')).toBe(2);
    expect(count('U4:h-arbitrary')).toBe(2);
    expect(count('U4:rounded-arbitrary')).toBe(1);
    expect(count('U4:shadow-arbitrary')).toBe(1);
    expect(count('U4:palette-state')).toBe(1);
    expect(count('U4:gray')).toBe(2);
    expect(count('U4:dark-bg-gray')).toBe(1);
  });

  it('no cuenta comentarios, anclas, entidades ni max-h-[..]', () => {
    const source = `
      // bg-gray-100 #ff0000 text-red-500
      /* h-[10px] */
      export const A = () => (
        <a href="#main" className="max-h-[400px] text-error-700">&#169; #bad-id</a>
      );`;
    expect(rules(source)).toEqual([]);
  });

  it('lee las partes de las plantillas con expresiones', () => {
    const source = 'export const c = (x: string) => `bg-gray-100 ${x} text-green-700`;';
    expect(rules(source)).toEqual(['U4:gray', 'U4:palette-state']);
  });
});

describe('analyzeSource — U5 y U6', () => {
  it('cuenta imports de *ClassName, imports de portal-ui y constantes declaradas', () => {
    const source = `
      import { interactiveFocusClassName, Card } from '@iwana/ui';
      import { portalFieldClassName, PortalPanel } from '@/components/shared/portal-ui';
      import type { PortalTone } from './portal-ui';
      export { PortalAlert } from '../shared/portal-ui';
      const localClassName = 'x';
      function badgeClassName() { return 'y'; }
      export const ok = interactiveFocusClassName + portalFieldClassName + localClassName;`;
    expect(rules(source)).toEqual([
      'U5:classname-declared',
      'U5:classname-declared',
      'U5:classname-imported',
      'U5:classname-imported',
      'U5:portal-ui-import',
      'U5:portal-ui-import',
      'U5:portal-ui-import',
    ]);
  });

  it('no confunde className ni props con constantes *ClassName', () => {
    const source = `
      export const A = ({ labelClassName }: { labelClassName?: string }) => {
        const className = labelClassName ?? '';
        return <span className={className} />;
      };`;
    expect(rules(source)).toEqual([]);
  });

  it('mide U6: Portal*, *Button, *Alert, *Panel y colisión con el barrel', () => {
    const source = `
      export const PortalChip = () => <span />;
      export function SaveButton() { return <span />; }
      export const FiscalAlert = memo(() => <span />);
      export class StatsPanel {}
      export const Card = () => <span />;
      export const Toolbar = () => <span />;
      const BUTTON_SIZE = 4;
      export type ExportButtonProps = { a: string };`;
    expect(rules(source)).toEqual(['U6', 'U6', 'U6', 'U6', 'U6']);
  });
});

describe('línea base con ratchet', () => {
  const measured: Baseline = { 'U1:button': { 'a.tsx': 3, 'b.tsx': 1 }, U2: { 'a.tsx': 2 } };

  it('pasa cuando medida y línea base coinciden', () => {
    expect(diffBaseline(measured, measured, 'app')).toEqual({ up: [], down: [], invalid: [] });
  });

  it('falla si un número sube o si aparece un archivo fuera de la lista', () => {
    const base: Baseline = { 'U1:button': { 'a.tsx': 2 }, U2: { 'a.tsx': 2 } };
    const { up } = diffBaseline(measured, base, 'app');
    expect(up).toEqual([
      'U1:button a.tsx: 3 supera la línea base de 2',
      'U1:button b.tsx: 1 hallazgo(s) y el archivo no está en la línea base (los archivos nuevos entran con 0)',
    ]);
  });

  it('U1 table y checkbox están encendidas y el mensaje nombra el primitive (ola 1)', () => {
    const now: Baseline = {
      'U1:table': { 'a.tsx': 2, 'b.tsx': 1 },
      'U1:checkbox': { 'a.tsx': 1 },
      'U1:button': { 'a.tsx': 1 },
    };
    const base: Baseline = { 'U1:table': { 'a.tsx': 1 }, 'U1:button': { 'a.tsx': 0 } };
    const diff = diffBaseline(now, base, 'app');
    expect(diff.invalid).toEqual([]);
    expect(diff.up).toEqual([
      'U1:button a.tsx: 1 hallazgo(s) y el archivo no está en la línea base (los archivos nuevos entran con 0)',
      'U1:table a.tsx: 2 supera la línea base de 1; usa Table de @iwana/ui',
      'U1:table b.tsx: 1 hallazgo(s) y el archivo no está en la línea base (los archivos nuevos entran con 0); usa Table de @iwana/ui',
      'U1:checkbox a.tsx: 1 hallazgo(s) y el archivo no está en la línea base (los archivos nuevos entran con 0); usa Checkbox de @iwana/ui',
    ]);
  });

  it('falla si un número baja sin actualizar la línea base', () => {
    const base: Baseline = {
      'U1:button': { 'a.tsx': 5, 'b.tsx': 1 },
      U2: { 'a.tsx': 2, 'z.tsx': 1 },
    };
    const { down } = diffBaseline(measured, base, 'app');
    expect(down).toEqual([
      'U1:button a.tsx: baja la línea base a 3 (era 5); ejecuta pnpm ui:baseline',
      'U2 z.tsx: baja la línea base a 0 (era 1); ejecuta pnpm ui:baseline',
    ]);
  });

  it('rechaza reglas apagadas o desconocidas en la línea base', () => {
    const base: Baseline = { ...measured, U3: { 'a.tsx': 1 } };
    expect(diffBaseline(measured, base, 'app').invalid).toHaveLength(1);
    expect(diffBaseline({}, { U2: { 'a.tsx': 1 } }, 'ui').invalid).toHaveLength(1);
  });

  it('la excepción vigente saca al archivo de la comparación', () => {
    const base: Baseline = { 'U1:button': { 'a.tsx': 1 } };
    const diff = diffBaseline(
      measured,
      base,
      'app',
      new Set(['U1:button|a.tsx', 'U1:button|b.tsx', 'U2|a.tsx']),
    );
    expect(diff).toEqual({ up: [], down: [], invalid: [] });
  });

  it('planBaselineUpdate baja números y se niega a subirlos', () => {
    const base: Baseline = { 'U1:button': { 'a.tsx': 5, 'b.tsx': 1 }, U2: { 'a.tsx': 1 } };
    const { next, raises } = planBaselineUpdate(measured, base);
    expect(next).toEqual({ 'U1:button': { 'a.tsx': 3, 'b.tsx': 1 } });
    expect(raises).toEqual(['U2 a.tsx: 1 -> 2']);
  });
});

describe('excepciones permanentes (§4.5 punto 3)', () => {
  const tree = new Map<string, Finding[]>([
    ['a.tsx', [{ rule: 'U1:button', line: 1, detail: '<button' }]],
  ]);
  const now = new Date('2026-12-11T12:00:00Z');
  const valid = {
    path: 'a.tsx',
    rule: 'U1',
    reason: 'Sin primitive equivalente',
    verdict: 'DS-OWNER, changelog Firma §9, entrada de prueba',
    expires: '2027-06-30',
  };

  it('acepta una excepción completa, vigente y con hallazgo vivo', () => {
    const { problems, exempt } = validateExceptions([valid], tree, 'app', now);
    expect(problems).toEqual([]);
    expect([...exempt]).toContain('U1:button|a.tsx');
  });

  it('rechaza sin veredicto, vencida, sin hallazgo o con regla apagada', () => {
    const { problems } = validateExceptions(
      [
        { ...valid, verdict: '' },
        { ...valid, expires: '2026-12-10' },
        { ...valid, path: 'otro.tsx' },
        { ...valid, rule: 'U3' },
      ],
      tree,
      'app',
      now,
    );
    expect(problems).toHaveLength(5);
    expect(problems[0]).toContain('falta «verdict»');
    expect(problems[1]).toContain('vencida');
    expect(problems[2]).toContain('no tiene hallazgos');
    expect(problems[3]).toContain('no está encendida');
    expect(problems[4]).toContain('no tiene hallazgos');
  });

  it('exige que el archivo sea un arreglo', () => {
    expect(validateExceptions({}, tree, 'app', now).problems).toHaveLength(1);
  });
});

describe('scanTree y evaluateGate sobre un árbol temporal', () => {
  let dir: string;
  const write = (rel: string, content: string): void => {
    const file = path.join(dir, 'src', rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  };
  const gate = (scope: Scope = 'ui') =>
    evaluateGate({
      srcDir: path.join(dir, 'src'),
      scope,
      baselinePath: path.join(dir, 'baseline.json'),
      exceptionsPath: path.join(dir, 'exceptions.json'),
    });

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-reuse-'));
    write('a.tsx', 'export const A = () => <div className="bg-gray-100 text-gray-700" />;');
    write('b.spec.tsx', 'export const B = () => <div className="bg-gray-100" />;');
    write('architecture/ui-reuse.engine.ts', "export const c = 'bg-gray-100';");
    write('node_modules/x.tsx', "export const c = 'bg-gray-100';");
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('ignora specs, architecture y node_modules', () => {
    expect([...scanTree(path.join(dir, 'src'), 'ui').keys()]).toEqual(['a.tsx']);
  });

  it('el ratchet falla al subir, al bajar y pasa al coincidir', () => {
    const tree = scanTree(path.join(dir, 'src'), 'ui');
    const measured = toBaseline(tree, ['U4:gray']);
    expect(measured).toEqual({ 'U4:gray': { 'a.tsx': 2 } });

    fs.writeFileSync(path.join(dir, 'baseline.json'), JSON.stringify(measured));
    expect(gate()).toEqual({ up: [], down: [], invalid: [], exceptionProblems: [] });

    fs.writeFileSync(
      path.join(dir, 'baseline.json'),
      JSON.stringify({ 'U4:gray': { 'a.tsx': 1 } }),
    );
    expect(gate().up).toHaveLength(1);

    fs.writeFileSync(
      path.join(dir, 'baseline.json'),
      JSON.stringify({ 'U4:gray': { 'a.tsx': 3 } }),
    );
    expect(gate().down).toHaveLength(1);
  });

  it('un archivo nuevo sin línea base falla; sin archivos de línea base se parte de 0', () => {
    expect(gate().up).toHaveLength(1);
    write('a.tsx', 'export const A = () => <div />;');
    expect(gate()).toEqual({ up: [], down: [], invalid: [], exceptionProblems: [] });
  });
});
