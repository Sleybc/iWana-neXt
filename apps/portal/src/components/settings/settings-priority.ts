import {
  SettingsPriorityKey,
  SettingsPriorityState,
  type SettingsPriorityItem,
  type SettingsPriorityResponse,
} from '@iwana/shared';
import { SETTINGS_PRIORITY_COPY } from './mod00-settings-labels';
import type { SettingsArea, SettingsRowId } from './settings-map';

export type SettingsPriorityPresentation =
  (typeof SETTINGS_PRIORITY_COPY)[keyof typeof SETTINGS_PRIORITY_COPY];

export interface PendingSetting {
  item: SettingsPriorityItem;
  areaId: string;
  copy: SettingsPriorityPresentation;
}

/** Fila en la que se resuelve cada motivo. */
const PRIORITY_ROW: Record<SettingsPriorityKey, SettingsRowId> = {
  [SettingsPriorityKey.MFA_POLICY_DISABLED]: 'verificacion',
  [SettingsPriorityKey.MFA_ENROLLMENT_INCOMPLETE]: 'verificacion',
  [SettingsPriorityKey.NO_ACTIVE_ORGANIZATION_SITE]: 'sedes',
  [SettingsPriorityKey.COMPANY_HOURS_NOT_CONFIGURED]: 'horarios',
  [SettingsPriorityKey.BRANDING_NOT_CUSTOMIZED]: 'marca',
};

export function getSettingsPriorityPresentation(
  item: SettingsPriorityItem,
): SettingsPriorityPresentation {
  return SETTINGS_PRIORITY_COPY[item.key];
}

const pathOf = (href: string) => href.split('#')[0];

/**
 * Todos los motivos activos cuya sección ve la sesión, en el orden del servidor. La API decide el
 * motivo; el portal solo comprueba que su destino sea una fila visible. Un API anterior (durante un
 * despliegue) no envía `items`: se usa `item`.
 */
export function getPendingSettings(
  priority: SettingsPriorityResponse | null,
  areas: readonly SettingsArea[],
): PendingSetting[] {
  if (priority?.state !== SettingsPriorityState.ACTION_REQUIRED) return [];

  const { items, item }: Partial<SettingsPriorityResponse> = priority;

  return (items ?? (item ? [item] : [])).flatMap((pending) => {
    for (const area of areas) {
      const row = area.items.find((candidate) => candidate.id === PRIORITY_ROW[pending.key]);
      if (row && pathOf(row.href) === pathOf(pending.targetPath)) {
        return [{ item: pending, areaId: area.id, copy: getSettingsPriorityPresentation(pending) }];
      }
    }
    return [];
  });
}
