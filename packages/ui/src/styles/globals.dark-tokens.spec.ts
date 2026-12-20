import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from '@jest/globals';

const css = readFileSync(join(__dirname, 'globals.css'), 'utf8');

/** Cuerpo del bloque `.dark { ... }` de nivel superior (sin selectores compuestos como `.dark body`). */
function bloque(selector: string): string {
  const start = css.search(new RegExp(`^${selector.replace('.', '\\.')}\\s*\\{`, 'm'));
  expect(start).toBeGreaterThanOrEqual(0);
  return css.slice(css.indexOf('{', start) + 1, css.indexOf('\n}', start));
}

const dark = bloque('.dark');
const root = bloque(':root');

describe('globals.css: redefiniciones de .dark (contrato DS 2026-12-08 §2.2-§2.4)', () => {
  it('§2.4: el foco único pasa a iwana-primary-300 en oscuro', () => {
    expect(dark).toMatch(/--color-focus:\s*var\(--color-iwana-primary-300\)/);
  });

  it('§2.2: borde de contenedor y divisor se redefinen a dark-border-2 y dark-border', () => {
    expect(dark).toMatch(/--color-line:\s*var\(--color-dark-border-2\)/);
    expect(dark).toMatch(/--color-line-subtle:\s*var\(--color-dark-border\)/);
  });

  it('§2.2: line-control no se redefine (neutral-600 sirve a los dos temas)', () => {
    expect(dark).not.toMatch(/--color-line-control:/);
  });

  it.each(['rest', 'soft', 'active', 'overlay', 'stuck'])(
    '§2.3: --iwana-shadow-%s existe en :root y se redefine en .dark',
    (nombre) => {
      expect(root).toContain(`--iwana-shadow-${nombre}:`);
      expect(dark).toContain(`--iwana-shadow-${nombre}:`);
    },
  );

  it.each(['rest', 'soft', 'active', 'overlay', 'stuck'])(
    '§2.11 v2.32: @theme cablea --shadow-iwana-%s a su var(--iwana-shadow-*) para que el tema oscuro lo redefina',
    (nombre) => {
      expect(css).toMatch(
        new RegExp(`^\\s*--shadow-iwana-${nombre}:\\s*var\\(--iwana-shadow-${nombre}\\);`, 'm'),
      );
    },
  );

  it('§2.3: en oscuro la sombra de reposo es transparente: el borde carga la separación', () => {
    expect(dark).toMatch(/--iwana-shadow-rest:\s*0 0 0 0 transparent/);
    expect(dark).toMatch(/--iwana-shadow-soft:\s*0 0 0 0 transparent/);
  });

  it('§2.3 v2.53: soft en claro es 0 10px 40px -10px al 8 % de primary y ya no es un literal', () => {
    expect(root).toMatch(
      /--iwana-shadow-soft:\s*0 10px 40px -10px\s*color-mix\(in srgb, var\(--color-iwana-primary\) 8%, transparent\)/,
    );
    expect(css).not.toMatch(/--shadow-iwana-soft:\s*0 10px/);
  });

  it('§2.2 v2.53: el borde de campo es gray-300 / gray-400 en claro y neutral-600 / 400 en oscuro', () => {
    expect(css).toMatch(/^\s*--color-line-field:\s*var\(--color-gray-300\)/m);
    expect(css).toMatch(/^\s*--color-line-field-hover:\s*var\(--color-gray-400\)/m);
    expect(dark).toMatch(/--color-line-field:\s*var\(--color-iwana-neutral-600\)/);
    expect(dark).toMatch(/--color-line-field-hover:\s*var\(--color-iwana-neutral-400\)/);
  });

  it('§2.3: las sombras oscuras derivan de primary-950 (overlay sin anillo de 8 %)', () => {
    const overlay = dark.slice(dark.indexOf('--iwana-shadow-overlay:'));
    expect(overlay.slice(0, overlay.indexOf(';'))).toContain('--color-iwana-primary-950');
    expect(overlay.slice(0, overlay.indexOf(';'))).not.toMatch(/0 0 0 1px/);
  });
});
