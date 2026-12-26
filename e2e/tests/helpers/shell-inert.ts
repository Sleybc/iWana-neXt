import { expect, type Locator, type Page } from '@playwright/test';

/**
 * Inercia del shell bajo una capa del DS (contrato §3.16 req. 4, `ShellLayout` + `SidebarNav`).
 * Con una capa modal abierta, el `aside` del menú y la columna del contenido (padre de `<main>`)
 * llevan `inert`; al cerrarla se liberan. Solo se mide a 1280 px, donde el menú es columna fija.
 */
export async function expectShellInert(page: Page, inert: boolean): Promise<void> {
  const sidebar = page.locator('aside#sidebar');
  const content = page.locator('main#main').locator('xpath=..');
  if (inert) {
    await expect(sidebar).toHaveAttribute('inert', '');
    await expect(content).toHaveAttribute('inert', '');
  } else {
    await expect(sidebar).not.toHaveAttribute('inert', '');
    await expect(content).not.toHaveAttribute('inert', '');
  }
}

export interface ShellLayerCycle {
  /** Disparador de la capa: debe recuperar el foco al cerrarla. */
  trigger: Locator;
  /** Abre la capa con el foco en el disparador; por defecto, Enter. */
  open?: () => Promise<void>;
  /** La capa abierta (rol `dialog` con su nombre). */
  layer: Locator;
  /** Cierra la capa por la vía del usuario (× o Escape). */
  close: () => Promise<void>;
  /** Sale de la pantalla con la capa abierta (p. ej. `page.goBack()`); el shell debe quedar libre. */
  unmount: () => Promise<void>;
}

/**
 * Ciclo de inercia de una capa del DS a 1280 px (ola 5, M4). El llamador fija el viewport y navega antes.
 * 1. Libre, con la capa cerrada. 2. Abrir con el teclado desde el disparador: inerte. 3. Cerrar: libre y el
 * foco vuelve al disparador. 4. Abrir otra vez y salir de la ruta con la capa abierta: libre y sin capa.
 */
export async function expectShellLayerCycle(page: Page, cycle: ShellLayerCycle): Promise<void> {
  const { trigger, layer, close, unmount } = cycle;
  const open = cycle.open ?? (() => page.keyboard.press('Enter'));
  expect(page.viewportSize()?.width ?? 0, 'la inercia se mide con el menú fijo (≥ 1280 px)').toBe(
    1280,
  );

  await expect(trigger).toBeVisible();
  await expectShellInert(page, false);

  await trigger.focus();
  await open();
  await expect(layer).toBeVisible();
  await expectShellInert(page, true);

  await close();
  await expect(layer).toHaveCount(0);
  await expectShellInert(page, false);
  await expect(trigger, 'el foco vuelve al disparador').toBeFocused();

  await trigger.focus();
  await open();
  await expect(layer).toBeVisible();
  await expectShellInert(page, true);

  await unmount();
  await expect(layer, 'la capa no sobrevive a la navegación').toHaveCount(0);
  await expectShellInert(page, false);
}
