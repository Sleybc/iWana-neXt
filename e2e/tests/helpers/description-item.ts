import type { Locator, Page } from '@playwright/test';

/**
 * Valor (`<dd>`) de un `DescriptionItem` del DS (contrato §3.14) por su etiqueta (`<dt>`), acotado a `scope`
 * (la región o la tarjeta que lo contiene). Sustituye a las aserciones sobre «Etiqueta: valor» en un solo
 * texto: el DS pinta etiqueta y valor en dos nodos (`dt`/`dd`) y sin dos puntos, y lo que se afirma sigue
 * siendo que ese valor pertenece a esa etiqueta, no que ambos textos existan sueltos en la región.
 */
export function descriptionValue(scope: Page | Locator, label: string): Locator {
  return scope.locator(`xpath=.//dt[normalize-space()="${label}"]/following-sibling::dd[1]`);
}
