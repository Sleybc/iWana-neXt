const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]';

/**
 * Controles a los que Tab llega de verdad. Las filas `<a role="option" tabindex="-1">` reciben el foco
 * por `aria-activedescendant` y nunca por Tab: contarlas como «último» dejaba escapar el Tab desde el
 * último control real. Fuera quedan lo `hidden` (el `<select>` nativo que `Select` deja oculto bajo su
 * botón), lo `inert` y lo que el CSS oculta (`display: none`).
 */
export function tabbableIn(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) =>
      element.tabIndex >= 0 &&
      // Cubre lo que desactiva un `<fieldset disabled>`, que el selector no ve.
      !element.matches(':disabled') &&
      !element.closest('[hidden], [inert]') &&
      // jsdom no trae `checkVisibility`: allí solo cuentan `hidden` e `inert`.
      (typeof element.checkVisibility !== 'function' || element.checkVisibility()),
  );
}

/**
 * Trampa de Tab de una capa que atrapa el foco (`ShellSearchSheet`, cajón de `SidebarNav`): Tab en el
 * último control va al primero, Shift+Tab en el primero va al último y, si el foco está fuera del
 * contenedor, entra por el extremo que corresponde. Quien la llama decide si su capa es la superior.
 */
export function trapTab(event: KeyboardEvent, container: HTMLElement): void {
  if (event.key !== 'Tab') return;
  const focusables = tabbableIn(container);
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (!first || !last) return;
  const active = document.activeElement;
  if (event.shiftKey) {
    if (active === first || !container.contains(active)) {
      event.preventDefault();
      last.focus();
    }
    return;
  }
  if (active === last || !container.contains(active)) {
    event.preventDefault();
    first.focus();
  }
}
