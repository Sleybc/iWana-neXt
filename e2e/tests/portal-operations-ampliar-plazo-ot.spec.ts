import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  apiState,
  BANDEJA,
  CONSOLA,
  openApi,
  ORDER_NUMBER,
  retention,
  SOLO_LECTURA,
  vencido,
  type ApiState,
} from './helpers/ampliar-plazo-mocks';

// MOD11 · Ampliar el plazo del historial (spec 2027-01-01 ampliar plazo: CA-4, CA-7 y CA-8).
// API simulada: aquí se prueba la pantalla. Las reglas del servidor viven en PostgreSQL.

const HASTA_2028 =
  'El historial conserva motivos, autores y notas hasta el 22 de diciembre de 2028.';
const HASTA_2029 =
  'El historial conserva motivos, autores y notas hasta el 22 de diciembre de 2029.';
const VENCIDO = 'El historial ya no conserva motivos, autores ni notas.';
const AVISO_ANULADA =
  'Orden anulada porque no debió existir. Solo puedes consultarla y ampliar el plazo de su historial.';
const VACIO = 'No hay historiales por vencer';

const CIERRE_AMPLIABLE =
  'La orden está cerrada. Solo puedes consultarla y ampliar el plazo de su historial.';
const CIERRE_SOLO_CONSULTA = 'La orden está cerrada y solo puede consultarse.';

const consola = (page: Page) => page.getByRole('dialog', { name: ORDER_NUMBER });
/** El bloque se llama «Acciones» si ampliar el plazo es lo único; con más, «Siguiente paso». */
const acciones = (page: Page) =>
  consola(page).getByRole('region', { name: 'Acciones', exact: true });
const siguientePaso = (page: Page) => consola(page).getByRole('region', { name: 'Siguiente paso' });
const cierre = (page: Page) => consola(page).getByRole('region', { name: 'Cierre' });
const masAcciones = (page: Page) => consola(page).getByRole('button', { name: 'Más acciones' });
const ampliar = (page: Page) => page.getByRole('dialog', { name: 'Ampliar plazo', exact: true });
const tiempo = (page: Page) =>
  ampliar(page).getByRole('combobox', { name: 'Tiempo que se amplía' });
const motivo = (page: Page) => ampliar(page).getByRole('combobox', { name: 'Motivo' });
const confirmar = (page: Page) =>
  ampliar(page).getByRole('button', { name: 'Ampliar plazo', exact: true });
const panelFiltros = (page: Page) => page.getByRole('dialog', { name: 'Más filtros', exact: true });
const casilla = (page: Page) =>
  panelFiltros(page).getByRole('checkbox', { name: 'Historial por vencer' });
const chip = (page: Page) =>
  page.getByRole('button', { name: /Historial por vencer/ }).filter({ visible: true });

const openConsole = async (page: Page) => {
  await expect(
    consola(page).getByRole('region', { name: 'Resumen de la orden de trabajo' }),
  ).toBeVisible();
  return consola(page);
};

/** Tab hasta que `target` tenga el foco; falla si no se alcanza. */
async function tabTo(page: Page, target: Locator) {
  for (let step = 0; step < 40; step += 1) {
    if (await target.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  await expect(target).toBeFocused();
}

/** El foco queda dentro de la consola y nunca en `body`. */
async function expectFocusInsideConsole(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const active = document.activeElement;
        return active !== null && active !== document.body && !!active.closest('[role="dialog"]');
      }),
    )
    .toBe(true);
}

async function openRetentionDialog(page: Page) {
  await masAcciones(page).click();
  await page.getByRole('menuitem', { name: 'Ampliar plazo' }).click();
  await expect(ampliar(page)).toBeVisible();
}

async function choose(page: Page, field: Locator, option: string | RegExp) {
  await field.click();
  await page.getByRole('option', { name: option }).click();
}

/** Abre «Ampliar plazo» y deja los dos campos puestos, solo con teclado. */
async function fillByKeyboard(page: Page) {
  await tabTo(page, masAcciones(page));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Ampliar plazo' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(ampliar(page)).toBeVisible();
  await expect
    .poll(() => ampliar(page).evaluate((element) => element.contains(document.activeElement)))
    .toBe(true);
  await expect(confirmar(page)).toBeDisabled();

  // Tiempo: 12 meses.
  await tabTo(page, tiempo(page));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('listbox')).toBeVisible();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await expect(tiempo(page)).toContainText('12 meses · hasta el 22/12/2029');
  // Con un solo campo no se puede confirmar: el motivo es obligatorio.
  await expect(confirmar(page)).toBeDisabled();

  // Motivo: Garantía (segunda de la lista).
  await tabTo(page, motivo(page));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('listbox')).toBeVisible();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(motivo(page)).toContainText('Garantía');
  await expect(confirmar(page)).toBeEnabled();
}

async function expectNoHorizontalOverflow(page: Page, scope: Locator) {
  const width = page.viewportSize()!.width;
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    width,
  );
  const outside = await scope.evaluate((root, max) => {
    return Array.from(
      root.querySelectorAll<HTMLElement>(
        'p, h2, h3, button, input, [role="combobox"], [role="option"]',
      ),
    )
      .map((element) => ({ element, box: element.getBoundingClientRect() }))
      .filter(({ box }) => box.width > 1 && (box.left < -1 || box.right > max + 1))
      .filter(({ element }) => !element.closest('[aria-label="Colas de trabajo"]'))
      .map(({ element }) => element.textContent?.trim() || element.getAttribute('aria-label'));
  }, width);
  expect(outside).toEqual([]);
  // Texto recortado dentro de los campos.
  const clipped = await scope.evaluate((root) =>
    Array.from(
      root.querySelectorAll<HTMLElement>(
        '[role="combobox"], [role="combobox"] *, [role="option"], [role="option"] *',
      ),
    )
      .filter((element) => element.getClientRects().length > 0 && element.clientWidth > 1)
      .filter((element) => element.scrollWidth > element.clientWidth + 1)
      .map((element) => element.textContent),
  );
  expect.soft(clipped, 'texto recortado en un campo').toEqual([]);
}

test.describe('Ampliar plazo (HTTP simulado)', () => {
  for (const width of [1440, 375]) {
    test(`orden cerrada a ${width}: fecha visible, ampliar solo con teclado, una petición y fecha nueva`, async ({
      page,
    }) => {
      const state = apiState({ commandDelayMs: 400 });
      await openApi(page, state);
      await page.setViewportSize({ width, height: width === 375 ? 812 : 900 });
      await page.goto(CONSOLA);

      await expect(consola(page).getByText(HASTA_2028)).toBeVisible();
      await expect(cierre(page)).toContainText(CIERRE_AMPLIABLE);
      // Ampliar va en el menú aunque sea la única acción, y el bloque no promete un paso.
      await expect(acciones(page).getByRole('button')).toHaveText(['Más acciones']);
      await expect(siguientePaso(page)).toHaveCount(0);

      await fillByKeyboard(page);
      await expect(ampliar(page)).toContainText(HASTA_2028);
      await expect(ampliar(page)).toContainText(
        'El tiempo que elijas se suma a ese plazo. No se puede deshacer.',
      );
      expect(state.sent).toHaveLength(0);

      await tabTo(page, confirmar(page));
      await page.keyboard.press('Enter');
      // Enviando: ni se cancela ni se repite.
      await expect(ampliar(page).getByRole('button', { name: 'Cancelar' })).toBeDisabled();
      await page.keyboard.press('Enter');

      await expect(ampliar(page)).toHaveCount(0);
      await expect(
        consola(page).getByRole('status').filter({ hasText: 'Plazo del historial ampliado.' }),
      ).toBeVisible();
      await expect(consola(page).getByText(HASTA_2029)).toBeVisible();
      await expect(consola(page).getByText(HASTA_2028)).toHaveCount(0);
      // Quedan ampliaciones: el foco vuelve al botón del menú o al encabezado del bloque.
      await expect
        .poll(() =>
          page.evaluate(() => (document.activeElement?.textContent ?? '').trim().slice(0, 40)),
        )
        .toMatch(/^(Más acciones|Acciones)$/);

      expect(state.sent).toHaveLength(1);
      expect(state.sent[0]).toMatchObject({
        method: 'POST',
        path: '/api/v1/tasks/execution-orders/eo-hist/extend-retention',
        ifMatch: '3',
      });
      expect(state.sent[0]?.body).toEqual({ months: 12, reason: 'WARRANTY' });
      expect(state.sent[0]?.key).toMatch(/^[0-9a-f-]{36}$/);
    });
  }

  test('Escape cierra el diálogo sin enviar y el foco vuelve a «Más acciones»', async ({
    page,
  }) => {
    const state = apiState();
    await openApi(page, state);
    await page.goto(CONSOLA);
    await openConsole(page);

    await fillByKeyboard(page);
    await page.keyboard.press('Escape');
    await expect(ampliar(page)).toHaveCount(0);
    await expect(consola(page)).toBeVisible();
    await expect(masAcciones(page)).toBeFocused();
    expect(state.sent).toHaveLength(0);
  });

  test('ampliar hasta el tope: la acción desaparece y el foco no se pierde', async ({ page }) => {
    const state = apiState({
      afterExtension: { ...retention(), expiresAt: '2030-12-22T17:00:00.000Z', options: [] },
    });
    await openApi(page, state);
    await page.goto(CONSOLA);

    await openRetentionDialog(page);
    await choose(page, tiempo(page), /^12 meses/);
    await choose(page, motivo(page), 'Revisión interna');
    await confirmar(page).click();

    await expect(ampliar(page)).toHaveCount(0);
    await expect(
      consola(page).getByText(
        'El historial conserva motivos, autores y notas hasta el 22 de diciembre de 2030.',
      ),
    ).toBeVisible();
    await expect(acciones(page)).toHaveCount(0);
    await expect(siguientePaso(page)).toHaveCount(0);
    await expect(cierre(page)).toContainText(CIERRE_SOLO_CONSULTA);
    await expectFocusInsideConsole(page);
    expect(state.sent[0]?.body).toEqual({ months: 12, reason: 'INTERNAL_REVIEW' });
  });

  for (const scenario of [
    { name: 'una orden abierta', state: () => apiState({ status: 'ASSIGNED', retention: null }) },
    { name: 'un historial vencido', state: () => apiState({ retention: vencido() }) },
    {
      name: 'quien no tiene la acción',
      state: () => apiState({ permissions: SOLO_LECTURA }),
    },
  ] satisfies Array<{ name: string; state: () => ApiState }>) {
    test(`no ofrece «Ampliar plazo» en ${scenario.name}`, async ({ page }) => {
      const state = scenario.state();
      await openApi(page, state);
      await page.goto(CONSOLA);
      await openConsole(page);

      if (state.retention === null) {
        await expect(consola(page).getByText(/El historial/)).toHaveCount(0);
        // La orden abierta sí tiene menú: la acción no está dentro.
        await masAcciones(page).click();
        await expect(page.getByRole('menuitem')).toHaveText(['Anular orden']);
      } else {
        await expect(
          consola(page).getByText(state.retention.available ? HASTA_2028 : VENCIDO),
        ).toBeVisible();
        await expect(cierre(page)).toContainText(CIERRE_SOLO_CONSULTA);
        await expect(acciones(page)).toHaveCount(0);
        await expect(siguientePaso(page)).toHaveCount(0);
        await expect(masAcciones(page)).toHaveCount(0);
      }
      await expect(page.getByRole('button', { name: /ampliar plazo/i })).toHaveCount(0);
      await expect(page.getByRole('menuitem', { name: 'Ampliar plazo' })).toHaveCount(0);
      expect(state.sent).toHaveLength(0);
    });
  }

  test('409 historial borrado: lo dice, deja solo «Cerrar» y el detalle queda vencido', async ({
    page,
  }) => {
    const state = apiState({
      failures: [{ code: 'EXECUTION_ORDER_HISTORY_PURGED', retention: vencido() }],
    });
    await openApi(page, state);
    await page.goto(CONSOLA);

    await openRetentionDialog(page);
    await choose(page, tiempo(page), /^6 meses/);
    await choose(page, motivo(page), 'Reclamo en curso');
    await confirmar(page).click();

    await expect(ampliar(page).getByRole('alert')).toHaveText(
      'El historial ya no conserva motivos, autores ni notas, así que el plazo no se puede ampliar.',
    );
    await expect(ampliar(page)).not.toContainText('EXECUTION_ORDER_HISTORY_PURGED');
    await expect(confirmar(page)).toHaveCount(0);
    await expect(ampliar(page).getByRole('button', { name: 'Cancelar' })).toHaveCount(0);
    await ampliar(page).getByRole('button', { name: 'Cerrar', exact: true }).click();

    await expect(ampliar(page)).toHaveCount(0);
    await expect(consola(page).getByText(VENCIDO)).toBeVisible();
    await expect(acciones(page)).toHaveCount(0);
    await expect(siguientePaso(page)).toHaveCount(0);
    await expect(cierre(page)).toContainText(CIERRE_SOLO_CONSULTA);
    await expectFocusInsideConsole(page);
    expect(state.sent).toHaveLength(1);
  });

  test('409 tope superado: relee las opciones y deja elegir otra', async ({ page }) => {
    const base = retention();
    const solo6 = { ...base, options: base.options.slice(0, 1) };
    const state = apiState({
      failures: [{ code: 'EXECUTION_ORDER_RETENTION_LIMIT_REACHED', retention: solo6 }],
    });
    await openApi(page, state);
    await page.goto(CONSOLA);

    await openRetentionDialog(page);
    await choose(page, tiempo(page), /^12 meses/);
    await choose(page, motivo(page), 'Requerimiento de una autoridad');
    await confirmar(page).click();

    await expect(ampliar(page).getByRole('alert')).toHaveText(
      'Ese tiempo supera el máximo que admite esta orden. Elige otro.',
    );
    await expect(ampliar(page)).not.toContainText('EXECUTION_ORDER_RETENTION_LIMIT_REACHED');
    // Lo que ya no cabe se vacía; el motivo se conserva.
    await expect(tiempo(page)).toContainText('Selecciona el tiempo');
    await expect(motivo(page)).toContainText('Requerimiento de una autoridad');
    await expect(confirmar(page)).toBeDisabled();
    await tiempo(page).click();
    await expect(page.getByRole('option', { name: /12 meses/ })).toHaveCount(0);
    await page.getByRole('option', { name: /^6 meses/ }).click();
    await confirmar(page).click();

    await expect(ampliar(page)).toHaveCount(0);
    await expect(consola(page).getByText(HASTA_2029)).toBeVisible();
    await expectFocusInsideConsole(page);
    expect(state.sent.map(({ ifMatch, body }) => ({ ifMatch, body }))).toEqual([
      { ifMatch: '3', body: { months: 12, reason: 'AUTHORITY_REQUEST' } },
      { ifMatch: '3', body: { months: 6, reason: 'AUTHORITY_REQUEST' } },
    ]);
    // Otra petición, otra clave.
    expect(state.sent[1]?.key).not.toBe(state.sent[0]?.key);
  });

  test('con «Devolver a programación» además, el bloque sigue siendo «Siguiente paso»', async ({
    page,
  }) => {
    const state = apiState({ canReturn: true });
    await openApi(page, state);
    await page.goto(CONSOLA);
    await openConsole(page);

    await expect(siguientePaso(page).getByRole('button')).toHaveText([
      'Devolver a programación',
      'Más acciones',
    ]);
    await expect(acciones(page)).toHaveCount(0);
    await expect(cierre(page)).toContainText(CIERRE_AMPLIABLE);
    await masAcciones(page).click();
    await expect(page.getByRole('menuitem')).toHaveText(['Ampliar plazo']);
    await page.getByRole('menuitem', { name: 'Ampliar plazo' }).click();
    await choose(page, tiempo(page), /^6 meses/);
    await expect(tiempo(page)).toContainText('6 meses · hasta el 22/06/2029');
    await choose(page, motivo(page), 'Garantía');
    await confirmar(page).click();

    await expect(ampliar(page)).toHaveCount(0);
    await expect(siguientePaso(page).getByRole('button')).toHaveText([
      'Devolver a programación',
      'Más acciones',
    ]);
    await expectFocusInsideConsole(page);
    expect(state.sent[0]?.body).toEqual({ months: 6, reason: 'WARRANTY' });
  });

  test('una anulada muestra su aviso y se puede ampliar', async ({ page }) => {
    const state = apiState({ status: 'CANCELLED', annulled: true });
    await openApi(page, state);
    await page.goto(CONSOLA);
    await openConsole(page);

    await expect(consola(page).getByText(AVISO_ANULADA)).toBeVisible();
    await expect(consola(page).getByText(HASTA_2028)).toBeVisible();
    const otras = consola(page).getByRole('button', {
      name: /asignar|reasignar|anular|devolver|iniciar|bloque|cerrar orden/i,
    });
    // Consultar y ampliar: ni «Cierre» ni ninguna otra acción de la orden.
    await expect(acciones(page).getByRole('button')).toHaveText(['Más acciones']);
    await expect(siguientePaso(page)).toHaveCount(0);
    await expect(cierre(page)).toHaveCount(0);
    await expect(otras).toHaveCount(0);
    await masAcciones(page).click();
    await expect(page.getByRole('menuitem')).toHaveText(['Ampliar plazo']);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);

    await openRetentionDialog(page);
    await choose(page, tiempo(page), /^12 meses/);
    await choose(page, motivo(page), 'Garantía');
    await confirmar(page).click();

    await expect(ampliar(page)).toHaveCount(0);
    await expect(consola(page).getByText(HASTA_2029)).toBeVisible();
    await expect(consola(page).getByText(AVISO_ANULADA)).toBeVisible();
    await expectFocusInsideConsole(page);
    expect(state.sent[0]?.body).toEqual({ months: 12, reason: 'WARRANTY' });
  });
});

test.describe('Filtro «Historial por vencer» (HTTP simulado)', () => {
  for (const width of [1440, 375]) {
    test(`a ${width}, con teclado: cambia a «Todas», queda en la URL, sobrevive a recargar y se quita`, async ({
      page,
    }) => {
      const state = apiState();
      await openApi(page, state);
      await page.setViewportSize({ width, height: width === 375 ? 812 : 900 });
      await page.goto(`${BANDEJA}?queue=UNASSIGNED`);

      const more = page.getByRole('button', { name: /Más filtros/ });
      await expect(more).toBeVisible();
      await more.focus();
      await page.keyboard.press('Enter');
      await expect(panelFiltros(page)).toBeVisible();
      await tabTo(page, casilla(page));
      await page.keyboard.press('Space');
      await expect(casilla(page)).toBeChecked();
      await tabTo(page, panelFiltros(page).getByRole('button', { name: 'Aplicar' }));
      await page.keyboard.press('Enter');

      await expect(panelFiltros(page)).toHaveCount(0);
      await expect(more).toBeFocused();
      await expect(page).toHaveURL(/historyRetention=EXPIRING_30_DAYS/);
      await expect(page).toHaveURL(/queue=ALL/);
      await expect
        .poll(() => Object.fromEntries(state.listQueries.at(-1) ?? []))
        .toMatchObject({ historyRetention: 'EXPIRING_30_DAYS', queue: 'ALL' });

      const main = page.getByRole('main');
      await expect(
        main.getByText('Anulada', { exact: true }).filter({ visible: true }),
      ).toBeVisible();
      await expect(main.getByText('OTE-20250110-001').filter({ visible: true })).toBeVisible();

      // Recargar: la URL manda.
      const before = state.listQueries.length;
      await page.reload();
      await expect(chip(page)).toBeVisible();
      await expect(main.getByText('OTE-20250110-001').filter({ visible: true })).toBeVisible();
      await expect.poll(() => state.listQueries.length).toBeGreaterThan(before);
      expect(state.listQueries.at(-1)?.get('historyRetention')).toBe('EXPIRING_30_DAYS');
      await expect(page).toHaveURL(/historyRetention=EXPIRING_30_DAYS/);
      await more.click();
      await expect(casilla(page)).toBeChecked();
      await page.keyboard.press('Escape');
      await expect(panelFiltros(page)).toHaveCount(0);

      // El chip también se quita con teclado.
      await chip(page).focus();
      await page.keyboard.press('Enter');
      await expect(page).not.toHaveURL(/historyRetention=/);
      await expect(main.getByText('OTE-20270101-009').filter({ visible: true })).toBeVisible();
      expect(state.listQueries.at(-1)?.get('historyRetention')).toBeNull();
    });
  }

  for (const width of [1440, 375]) {
    for (const vacio of [
      {
        boton: 'Quitar filtro',
        title: VACIO,
        message: 'Ninguna orden terminada tiene un historial que venza en los próximos 30 días.',
        query: 'historyRetention=EXPIRING_30_DAYS',
        gone: /historyRetention=/,
        // Solo el del vacío: el chip se llama «Quitar filtro: …».
        copies: 1,
      },
      {
        boton: 'Limpiar filtros',
        title: 'No hay órdenes con estos filtros',
        message: 'Prueba con otros filtros o límpialos para ver todas las órdenes.',
        query: 'status=CANCELLED',
        gone: /status=/,
        // El de la tira de chips y el del vacío, que va después.
        copies: 2,
      },
    ]) {
      test(`«${vacio.boton}» del vacío a ${width}, con teclado, lleva el foco a «Más filtros»`, async ({
        page,
      }) => {
        await openApi(page, apiState({ expiring: [] }));
        await page.setViewportSize({ width, height: width === 375 ? 812 : 900 });
        await page.goto(`${BANDEJA}?queue=ALL&${vacio.query}`);

        await expect(page.getByText(vacio.title)).toBeVisible();
        await expect(page.getByText(vacio.message)).toBeVisible();
        const botones = page.getByRole('button', { name: vacio.boton, exact: true });
        await expect(botones).toHaveCount(vacio.copies);
        await botones.last().focus();
        await page.keyboard.press('Enter');

        await expect(page).not.toHaveURL(vacio.gone);
        await expect(page).toHaveURL(/queue=ALL/);
        await expect(page.getByText(vacio.title)).toHaveCount(0);
        await expect(page.getByText('OTE-20270101-009').filter({ visible: true })).toBeVisible();
        await expect(page.getByRole('button', { name: /Más filtros/ })).toBeFocused();
      });
    }
  }

  test('quien no supervisa no ve el filtro', async ({ page }) => {
    await openApi(page, apiState({ permissions: SOLO_LECTURA }));
    await page.goto(`${BANDEJA}?queue=ALL`);

    await page.getByRole('button', { name: /Más filtros/ }).click();
    // Guardarraíl: el panel ya cargó sus campos.
    await expect(panelFiltros(page).getByLabel('Desde')).toBeVisible();
    await expect(casilla(page)).toHaveCount(0);
    await expect(panelFiltros(page).getByText('Historial por vencer')).toHaveCount(0);
  });
});

// ─── 375 px y accesibilidad (CA-8) ──────────────────────────────────────────

interface Surface {
  name: string;
  state: () => ApiState;
  path: string;
  open: (page: Page) => Promise<Locator>;
}

const openFilledDialog = async (page: Page) => {
  await openConsole(page);
  await openRetentionDialog(page);
  await choose(page, tiempo(page), /^12 meses/);
  await choose(page, motivo(page), 'Requerimiento de una autoridad');
  return ampliar(page);
};
const openMain = (text: string) => async (page: Page) => {
  await expect(page.getByText(text).filter({ visible: true })).toBeVisible();
  // `main`: el menú lateral cerrado vive fuera de pantalla en móvil.
  return page.getByRole('main');
};

const FILTRADA = `${BANDEJA}?queue=ALL&historyRetention=EXPIRING_30_DAYS`;

const SURFACES: Surface[] = [
  { name: 'detalle de orden cerrada', state: apiState, path: CONSOLA, open: openConsole },
  {
    name: 'detalle vencido',
    state: () => apiState({ retention: vencido() }),
    path: CONSOLA,
    open: openConsole,
  },
  {
    name: 'detalle de anulada con la acción',
    state: () => apiState({ status: 'CANCELLED', annulled: true }),
    path: CONSOLA,
    open: openConsole,
  },
  {
    name: 'detalle con devolver y ampliar',
    state: () => apiState({ canReturn: true }),
    path: CONSOLA,
    open: openConsole,
  },
  {
    name: 'menú de orden cerrada',
    state: apiState,
    path: CONSOLA,
    open: async (page) => {
      await masAcciones(page).click();
      await expect(page.getByRole('menu')).toBeVisible();
      return page.getByRole('menu');
    },
  },
  {
    name: 'diálogo vacío',
    state: apiState,
    path: CONSOLA,
    open: async (page) => {
      await openRetentionDialog(page);
      return ampliar(page);
    },
  },
  { name: 'diálogo relleno', state: apiState, path: CONSOLA, open: openFilledDialog },
  {
    name: 'diálogo con la lista de tiempos abierta',
    state: apiState,
    path: CONSOLA,
    open: async (page) => {
      await openRetentionDialog(page);
      await tiempo(page).click();
      await expect(page.getByRole('listbox')).toBeVisible();
      return page.getByRole('listbox');
    },
  },
  {
    name: 'diálogo rechazado',
    state: () =>
      apiState({
        failures: [{ code: 'EXECUTION_ORDER_HISTORY_PURGED', retention: vencido() }],
      }),
    path: CONSOLA,
    open: async (page) => {
      await openFilledDialog(page);
      await confirmar(page).click();
      await expect(ampliar(page).getByRole('alert')).toBeVisible();
      return ampliar(page);
    },
  },
  {
    name: 'panel con el filtro marcado',
    state: apiState,
    path: FILTRADA,
    open: async (page) => {
      await page.getByRole('button', { name: /Más filtros/ }).click();
      await expect(casilla(page)).toBeChecked();
      return panelFiltros(page);
    },
  },
  { name: 'listado filtrado', state: apiState, path: FILTRADA, open: openMain('OTE-20250110-001') },
  {
    name: 'vacío del filtro',
    state: () => apiState({ expiring: [] }),
    path: FILTRADA,
    open: openMain(VACIO),
  },
];

/** Sin animaciones en curso; una cancelada (se rechaza) también terminó. */
const settleAnimations = (page: Page) =>
  page.evaluate(() =>
    Promise.allSettled(document.getAnimations().map((animation) => animation.finished)).then(
      () => undefined,
    ),
  );

test.describe('375 px sin desplazamiento horizontal', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  for (const surface of SURFACES) {
    test(surface.name, async ({ page }) => {
      await openApi(page, surface.state());
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.goto(surface.path);
      const scope = await surface.open(page);
      await settleAnimations(page);
      await expectNoHorizontalOverflow(page, scope);
    });
  }
});

for (const theme of ['light', 'dark'] as const) {
  test.describe(`axe · ampliar plazo · tema ${theme === 'light' ? 'claro' : 'oscuro'}`, () => {
    for (const surface of SURFACES) {
      test(`sin violaciones en ${surface.name}`, async ({ page }) => {
        await openApi(page, surface.state());
        await page.addInitScript((value) => {
          window.localStorage.setItem('iwana-theme', value);
        }, theme);
        await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(surface.path);
        await surface.open(page);
        // Guardarraíl: sin el tema aplicado la auditoría mediría el otro.
        await expect(page.locator('html.dark')).toHaveCount(theme === 'dark' ? 1 : 0);
        await settleAnimations(page);

        const result = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
          .analyze();
        expect(
          result.violations.map((violation) => ({
            id: violation.id,
            nodes: violation.nodes.map((node) => node.target.join(' ')),
          })),
        ).toEqual([]);
      });
    }
  });
}
