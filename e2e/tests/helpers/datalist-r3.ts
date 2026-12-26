import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * Regla R3 de `DataList` (§3.15, lección de la ola 4): la tabla y la lista de tarjetas están las dos en
 * el DOM, pero solo una se expone. A 1280 px la lista va en `display:none` (`md:hidden`) y a 390 px la
 * tabla (`max-md:hidden`); ninguna aporta nombres duplicados al lector de pantalla. Se comprueba con
 * consultas por rol (excluyen lo oculto) y con el árbol de accesibilidad (`ariaSnapshot`) de `<main>`.
 */
export interface DataListR3Target {
  /** Nombre accesible de la tabla (su `caption`). */
  table: string;
  /** Nombre accesible de la lista (`label` del `DataList`). */
  list: string;
  /** Texto de una fila que aparece en las dos vistas. */
  sample: string;
  /** Nombre exacto de un botón de esa fila que existe en las dos copias; solo una debe exponerse. */
  rowButton?: string;
  /** Si la tarjeta móvil expone otro botón (su «⋯», §3.12), su nombre exacto. */
  cardButton?: string;
  /**
   * Anchos de ventana y vista que toca en cada uno. Por defecto, tabla a 1280 px y lista a 390 px;
   * las pantallas de Configuración deciden por el ancho de su columna y pasan los suyos.
   */
  views?: ReadonlyArray<{ width: number; table: boolean }>;
}

const DEFAULT_VIEWS = [
  { width: 1280, table: true },
  { width: 390, table: false },
] as const;

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

export async function expectDataListSingleCopy(
  page: Page,
  target: DataListR3Target,
): Promise<void> {
  const main = page.locator('main');
  const listWrapper = page.locator(`ul[aria-label="${target.list}"]`).locator('xpath=..');
  const listInTree = new RegExp(`^\\s*- list "${escapeRegExp(target.list)}"`, 'mu');
  const tableInTree = new RegExp(`^\\s*- table "${escapeRegExp(target.table)}"`, 'mu');

  for (const { width, table: desktop } of target.views ?? DEFAULT_VIEWS) {
    await page.setViewportSize({ width, height: 900 });

    // La copia que no corresponde sigue en el DOM (una sola vez) pero en `display:none`.
    await expect(
      page.locator(`ul[aria-label="${target.list}"]`),
      `${width}px: lista en el DOM`,
    ).toHaveCount(1);
    if (desktop) {
      await expect(listWrapper, `${width}px: la lista va oculta`).toHaveCSS('display', 'none');
    } else {
      await expect(listWrapper, `${width}px: la lista va visible`).not.toHaveCSS('display', 'none');
    }

    // Por rol (excluye lo oculto): una sola vista expuesta, con la fila una sola vez.
    await expect(main.getByRole('table', { name: target.table }), `${width}px: tablas`).toHaveCount(
      desktop ? 1 : 0,
    );
    await expect(main.getByRole('list', { name: target.list }), `${width}px: listas`).toHaveCount(
      desktop ? 0 : 1,
    );
    await expect(
      main.getByRole('row').filter({ hasText: target.sample }),
      `${width}px: filas de la tabla con «${target.sample}»`,
    ).toHaveCount(desktop ? 1 : 0);
    await expect(
      main.getByRole('listitem').filter({ hasText: target.sample }),
      `${width}px: tarjetas con «${target.sample}»`,
    ).toHaveCount(desktop ? 0 : 1);
    const button = desktop ? target.rowButton : (target.cardButton ?? target.rowButton);
    if (button) {
      await expect(
        main.getByRole('button', { name: button, exact: true }),
        `${width}px: «${button}» expuesto una sola vez`,
      ).toHaveCount(1);
    }

    // Árbol de accesibilidad: lo oculto no aparece, así que el lector solo recibe una vista.
    const snapshot = await main.ariaSnapshot();
    expect(listInTree.test(snapshot), `${width}px: lista en el árbol de accesibilidad`).toBe(
      !desktop,
    );
    expect(tableInTree.test(snapshot), `${width}px: tabla en el árbol de accesibilidad`).toBe(
      desktop,
    );
    expect(
      snapshot.split(target.sample).length - 1,
      `${width}px: «${target.sample}» en el árbol de accesibilidad`,
    ).toBeGreaterThan(0);
  }
}

/**
 * Objetivos táctiles de 44 px (WCAG 2.5.8 y CA-UX-FAC-15 / CA-5 del compositor de compras). Con puntero
 * grueso (`hasTouch` + `isMobile`) los primitives del DS suben a `pointer-coarse:h-11`; el probe mide cada
 * control visible dentro de `scope` y falla con el nombre del que no llega.
 */
export async function expectTouchTargets(scope: Locator, min = 44): Promise<void> {
  const sizes = await scope
    .locator('button, a[href], [role="button"], [role="combobox"]')
    .evaluateAll((nodes) =>
      nodes
        .filter((node) => (node as HTMLElement).offsetParent !== null)
        .map((node) => {
          const box = node.getBoundingClientRect();
          const name =
            node.getAttribute('aria-label') ?? node.textContent?.trim() ?? '(sin nombre)';
          return { name, width: Math.round(box.width), height: Math.round(box.height) };
        }),
    );
  expect(sizes.length, 'el listado expone al menos un control').toBeGreaterThan(0);
  expect(sizes.filter((size) => size.width < min || size.height < min)).toEqual([]);
}

/**
 * Alto de botones de texto `size="lg"` (contrato DS v2.38 §2.5: `h-11 px-4`, 44 px con cualquier puntero).
 * Mide cada control con `boundingBox`, comprueba antes que el navegador reporta el tipo de puntero esperado
 * (`pointer: fine` o `coarse`, para que la medida con puntero fino no se confunda con la táctil) y falla con
 * el nombre de los que no llegan. Imprime la medida de cada uno en una línea `[medida-44]`.
 */
export async function expectControlHeights(
  page: Page,
  pointer: 'fine' | 'coarse',
  controls: Record<string, Locator>,
  min = 44,
): Promise<Record<string, number>> {
  expect(
    await page.evaluate((kind) => window.matchMedia(`(pointer: ${kind})`).matches, pointer),
    `el navegador reporta puntero ${pointer}`,
  ).toBe(true);
  const heights: Record<string, number> = {};
  for (const [name, control] of Object.entries(controls)) {
    await expect(control, `«${name}» visible`).toBeVisible();
    heights[name] = (await control.boundingBox())?.height ?? 0;
  }
  console.log(`[medida-44] ${pointer} · ${test.info().title} · ${JSON.stringify(heights)}`);
  expect(Object.entries(heights).filter(([, height]) => height < min)).toEqual([]);
  return heights;
}
