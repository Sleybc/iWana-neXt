import type { AccessPermissionKey } from '@iwana/shared';
import {
  parseRulesSettingsTab,
  RULES_SETTINGS_PATH,
  RULES_SETTINGS_TABS,
} from './rules/rules-settings-params';
import {
  getVisibleSettingsAreas,
  SETTINGS_AREAS,
  type SettingsArea,
  type SettingsRow,
  type SettingsRowId,
} from './settings-map';

const parts = (href: string) => new URL(href, 'http://portal');

/** Filas cuya pantalla es `pathname` o lo contiene (el informe de un lote es de Importaciones). */
function rowsAt(areas: readonly SettingsArea[], pathname: string): SettingsRow[] {
  return areas
    .flatMap((area) => area.items)
    .filter((row) => {
      const path = parts(row.href).pathname;
      return pathname === path || pathname.startsWith(`${path}/`);
    });
}

/**
 * Pestaña actual (spec §16.1): la de la pantalla de `pathname`, con el id de su primera fila visible.
 * En Reglas decide `?tab` y, si esa pestaña no se puede ver, la primera que la pantalla abre en su
 * lugar. El ancla no cuenta: las filas de una misma pantalla comparten pestaña.
 */
export function getActiveSettingsTab(
  areas: readonly SettingsArea[],
  pathname: string,
  tab: string | null,
): SettingsRowId | undefined {
  const rows = rowsAt(areas, pathname);

  if (pathname === RULES_SETTINGS_PATH) {
    const tabOf = (row: SettingsRow) =>
      parseRulesSettingsTab(parts(row.href).searchParams.get('tab'));
    const requested = parseRulesSettingsTab(tab);

    return (
      rows.find((row) => tabOf(row) === requested) ??
      [...rows].sort(
        (a, b) => RULES_SETTINGS_TABS.indexOf(tabOf(a)) - RULES_SETTINGS_TABS.indexOf(tabOf(b)),
      )[0]
    )?.id;
  }

  return rows[0]?.id;
}

/** La ruta tiene filas en el mapa y la sesión no puede ver ninguna. */
export function isSettingsRouteDenied(
  pathname: string,
  hasPermission: (permission: AccessPermissionKey) => boolean,
): boolean {
  return (
    rowsAt(SETTINGS_AREAS, pathname).length > 0 &&
    rowsAt(getVisibleSettingsAreas(hasPermission), pathname).length === 0
  );
}
