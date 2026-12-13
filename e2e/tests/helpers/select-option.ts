import type { Locator, Page } from '@playwright/test';

/**
 * Elige una opción del `Select` del DS. No es un `<select>` nativo (contrato v2.37 §3.2): el campo es
 * un combobox propio y su lista se pinta en un portal, fuera del contenedor del campo. Por eso se
 * abre por su nombre accesible (dentro de `scope`, que acota el diálogo o el panel) y la opción se
 * busca en toda la página por el texto visible o por su posición (`{ index }`, la 0 es la primera
 * de la lista, incluida la opción vacía de «Selecciona…»).
 */
export async function chooseSelectOption(
  page: Page,
  scope: Page | Locator,
  name: string | RegExp,
  option: string | RegExp | { index: number },
): Promise<void> {
  await scope.getByRole('combobox', { name }).click();
  const choice =
    typeof option === 'object' && 'index' in option
      ? page.getByRole('option').nth(option.index)
      : page.getByRole('option', {
          name: option,
          ...(typeof option === 'string' ? { exact: true } : {}),
        });
  await choice.click();
}
