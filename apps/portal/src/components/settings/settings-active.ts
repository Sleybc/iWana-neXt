import type { AccessPermissionKey } from '@iwana/shared';
import { RULES_SETTINGS_NAV_GROUPS } from './rules/rules-settings-nav';
import { parseRulesSettingsTab, RULES_SETTINGS_PATH } from './rules/rules-settings-params';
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
 * Fila actual del raíl. En Reglas decide `?tab` y, si esa pestaña no se puede ver, la primera que la
 * pantalla abre en su lugar. En Organización y Accesos hay dos filas por ruta: la del ancla de la
 * URL y, sin ancla, la de la pantalla entera (la primera).
 */
export function getActiveSettingsRow(
  areas: readonly SettingsArea[],
  pathname: string,
  tab: string | null,
  hash: string,
): SettingsRowId | undefined {
  const rows = rowsAt(areas, pathname);

  if (pathname === RULES_SETTINGS_PATH) {
    const order = RULES_SETTINGS_NAV_GROUPS.flatMap((group) => group.items.map((item) => item.id));
    const tabOf = (row: SettingsRow) =>
      parseRulesSettingsTab(parts(row.href).searchParams.get('tab'));
    const requested = parseRulesSettingsTab(tab);

    return (
      rows.find((row) => tabOf(row) === requested) ??
      [...rows].sort((a, b) => order.indexOf(tabOf(a)) - order.indexOf(tabOf(b)))[0]
    )?.id;
  }

  return (rows.find((row) => parts(row.href).hash === hash) ?? rows[0])?.id;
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
