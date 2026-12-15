'use client';

import * as React from 'react';

/**
 * Elemento de la capa modal que contiene a quien lo lee. `Dialog` y `OperationalSidePeek` lo
 * publican; las superficies flotantes (`Popover`, lista de `Select`, `Combobox`) montan su portal
 * ahí y no en `body`. La trampa de Tab de la capa vigila `contentRef`: un desplegable fuera de él
 * se llevaba el foco al primer control de la capa con la primera Tab (v2.41, B2a).
 */
const PortalContainerContext = React.createContext<HTMLElement | null>(null);

export const PortalContainerProvider = PortalContainerContext.Provider;

/** Contenedor de portal de la capa actual; `null` fuera de una capa (el portal va a `body`). */
export function usePortalContainer(): HTMLElement | null {
  return React.useContext(PortalContainerContext);
}
