import { expect, type Page } from '@playwright/test';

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
