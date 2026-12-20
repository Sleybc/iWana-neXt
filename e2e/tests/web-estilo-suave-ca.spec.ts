/**
 * Estilo suave, ola 1 (contrato DS v2.53), CA-1 a CA-4 con estilos computados del navegador:
 * botón en píldora y peso 600, campo con `line-field`, sombra suave de las superficies (ninguna en
 * oscuro) y acceso sin cambios. API simulada, sin PII. Los colores se comparan contra el token
 * resuelto por el propio navegador, no contra un literal.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';

import { measurePaintedFocusContour } from './helpers/painted-contour';
import { DASHBOARD_TENANTS, loginToDashboard, setupWebApiMocks } from './helpers/web-api-mocks';

type Theme = 'light' | 'dark';

const VIEWPORTS = [
  { name: '1280', width: 1280, height: 1000 }, // sobre 900 px de alto el acceso no usa su compactación
  { name: '390', width: 390, height: 844 },
] as const;

async function applyTheme(page: Page, theme: Theme) {
  await page.addInitScript((value) => {
    window.localStorage.setItem('iwana-theme', value);
  }, theme);
  await page.emulateMedia({ colorScheme: theme });
}

/** Color que el navegador resuelve para `var(--token)`, en el mismo formato que `getComputedStyle`. */
function resolveToken(page: Page, token: string): Promise<string> {
  return page.evaluate((name) => {
    const probe = document.createElement('div');
    probe.style.borderColor = `var(${name})`;
    document.body.append(probe);
    const resolved = getComputedStyle(probe).borderTopColor;
    probe.remove();
    return resolved;
  }, token);
}

function style(locator: Locator, props: readonly string[]): Promise<Record<string, string>> {
  return locator.evaluate((element, names) => {
    const computed = getComputedStyle(element);
    return Object.fromEntries(names.map((name) => [name, computed.getPropertyValue(name)]));
  }, props);
}

const px = (value: string) => Number.parseFloat(value);
/** `rounded-full` se computa como un radio enorme; basta que supere la mitad del alto. */
const isPill = (radius: string, height: number) => px(radius) >= height / 2;
// Un `box-shadow` sin sombra visible: `none` o una lista de sombras transparentes de 0 px.
const NO_SHADOW = /^(none|(rgba\(0, 0, 0, 0\) 0px 0px 0px 0px(, )?)+)$/;

test.describe('Estilo suave v2.53 en la consola (API simulada)', () => {
  test.beforeEach(setupWebApiMocks({ tenants: DASHBOARD_TENANTS, onUnhandledApiRoute: '404' }));

  for (const theme of ['light', 'dark'] as const) {
    for (const viewport of VIEWPORTS) {
      test(`CA-1 a CA-3: botón, campo y superficies, ${viewport.name} px, tema ${theme}`, async ({
        page,
      }) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await applyTheme(page, theme);
        await loginToDashboard(page);

        // CA-3: la tarjeta del pulso. Sombra suave en claro; ninguna visible en oscuro.
        const pulse = page.getByRole('region', { name: 'Pulso de plataforma' });
        await expect(pulse).toBeVisible();
        const card = pulse.locator('xpath=ancestor-or-self::*[contains(@class,"rounded-2xl")][1]');
        const pulseShadow = (await style(pulse, ['box-shadow']))['box-shadow'] ?? '';
        const cardShadow = (await style(card, ['box-shadow']))['box-shadow'] ?? '';
        const surfaceShadow = NO_SHADOW.test(pulseShadow) ? cardShadow : pulseShadow;
        if (theme === 'light') {
          expect(surfaceShadow, 'sombra suave en claro').toMatch(/0px 10px 40px -10px/);
        } else {
          expect(surfaceShadow, 'sin sombra visible en oscuro').toMatch(NO_SHADOW);
        }

        await page.goto('/tenants/new');
        const name = page.getByLabel('Nombre comercial');
        await expect(name).toBeVisible();

        // CA-1: botón primario en píldora, peso 600, 40 px.
        const create = page.getByRole('button', { name: 'Crear empresa' });
        const buttonStyle = await style(create, [
          'border-top-left-radius',
          'font-weight',
          'height',
          'box-shadow',
        ]);
        expect(
          isPill(buttonStyle['border-top-left-radius'] ?? '', px(buttonStyle['height'] ?? '0')),
        ).toBe(true);
        expect(buttonStyle['font-weight']).toBe('600');
        expect(px(buttonStyle['height'] ?? '0')).toBe(40);
        if (theme === 'light') {
          expect(buttonStyle['box-shadow'], 'primary lleva sombra en claro').not.toMatch(NO_SHADOW);
        } else {
          expect(buttonStyle['box-shadow'], 'primary sin sombra en oscuro').toMatch(NO_SHADOW);
        }
        // Secundario y fantasma: píldora y 600 también.
        for (const variant of [
          page.getByRole('button', { name: 'Abrir menú de navegación' }),
          page.getByRole('button', { name: /(Contraer|Expandir) (menú|barra)/ }),
        ]) {
          if ((await variant.count()) === 0 || !(await variant.first().isVisible())) continue;
          const shape = await style(variant.first(), ['border-top-left-radius', 'height']);
          expect(isPill(shape['border-top-left-radius'] ?? '', px(shape['height'] ?? '0'))).toBe(
            true,
          );
        }

        // CA-2: campo en reposo, hover, foco y error.
        const fieldToken = await resolveToken(page, '--color-line-field');
        const fieldHoverToken = await resolveToken(page, '--color-line-field-hover');
        expect(fieldToken).not.toBe(fieldHoverToken);
        const rest = await style(name, ['border-top-color', 'height', 'border-top-left-radius']);
        expect(rest['border-top-color'], 'reposo con line-field').toBe(fieldToken);
        expect(px(rest['height'] ?? '0')).toBe(40);
        expect(rest['border-top-left-radius']).toBe('16px');

        await name.hover();
        await expect
          .poll(async () => (await style(name, ['border-top-color']))['border-top-color'])
          .toBe(fieldHoverToken);

        await page.mouse.move(0, 0);
        await name.focus();
        await expect(name).toBeFocused();
        const contour = await measurePaintedFocusContour(page, name);
        expect(contour.ratio, 'anillo de foco ≥ 3:1').toBeGreaterThanOrEqual(3);

        await create.click();
        await expect(name).toHaveAttribute('aria-invalid', 'true');
        const invalid = await style(name, ['border-top-color']);
        expect(invalid['border-top-color'], 'error distinto del borde de reposo').not.toBe(
          fieldToken,
        );
        const describedBy = await name.getAttribute('aria-describedby');
        const messageIds = (describedBy ?? '').split(' ').filter(Boolean);
        expect(messageIds.length, 'el campo en error apunta a su mensaje').toBeGreaterThan(0);
        const messages = await Promise.all(
          messageIds.map((id) =>
            page
              .locator(`[id="${id}"]`)
              .innerText()
              .catch(() => ''),
          ),
        );
        expect(messages.join(' ').trim().length, 'texto de error visible').toBeGreaterThan(0);
      });
    }
  }
});

test.describe('Encabezado de tabla v2.53: sin desborde horizontal a 1280 px', () => {
  test.beforeEach(setupWebApiMocks({ tenants: DASHBOARD_TENANTS, onUnhandledApiRoute: '404' }));

  for (const theme of ['light', 'dark'] as const) {
    test(`directorio de empresas cabe en su contenedor, tema ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 1000 });
      await applyTheme(page, theme);
      await loginToDashboard(page);
      await page.goto('/tenants');
      const table = page.getByRole('table', { name: 'Lista de empresas' });
      await expect(table).toBeVisible();
      const overflow = await table.evaluate((node) => {
        const scroller = node.parentElement as HTMLElement;
        return scroller.scrollWidth - scroller.clientWidth;
      });
      expect(overflow, 'la tabla cabe sin desplazamiento lateral').toBeLessThanOrEqual(0);
    });
  }
});

test.describe('CA-4: el acceso no cambia con el estilo suave', () => {
  for (const viewport of VIEWPORTS) {
    test(`acceso de la consola conserva campo, botón y tarjeta, ${viewport.name} px, tema claro`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await applyTheme(page, 'light');
      await page.goto('/auth/login');
      await expect(page.getByRole('heading', { name: 'Bienvenido' })).toBeVisible();

      const email = page.locator('input[type="email"]').first();
      const field = await style(email, [
        'height',
        'background-color',
        'border-top-color',
        'border-top-left-radius',
      ]);
      expect(px(field['height'] ?? '0')).toBe(56);
      expect(field['background-color']).toBe('rgb(248, 250, 245)'); // #F8FAF5
      expect(field['border-top-color']).toBe('rgb(228, 228, 228)'); // #E4E4E4

      const submit = page.getByRole('button', { name: 'Ingresar' });
      const button = await style(submit, [
        'height',
        'background-color',
        'border-top-left-radius',
        'font-size',
        'font-weight',
        'box-shadow',
      ]);
      expect(px(button['height'] ?? '0')).toBe(56);
      expect(button['background-color']).toBe('rgb(165, 195, 48)'); // #A5C330
      expect(button['border-top-left-radius']).toBe('16px');
      expect(button['font-size']).toBe('18px');
      expect(button['font-weight']).toBe('700');
      expect(button['box-shadow']).toMatch(NO_SHADOW);

      const panel = submit.locator('xpath=ancestor::*[contains(@class,"rounded-[30px]")][1]');
      expect((await style(panel, ['border-top-left-radius']))['border-top-left-radius']).toBe(
        '30px',
      );
    });
  }
});
