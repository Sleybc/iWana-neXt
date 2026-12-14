import { FlaskConical, Receipt, Replace, Scale, type LucideIcon } from 'lucide-react';
import type { RulesSettingsTab } from './rules-settings-params';
import type { RulesAccess } from '@/components/commercial/commercial-access';

interface RulesSettingsNavGroup {
  id: string;
  label: string;
  items: { id: string; label: string; icon: LucideIcon }[];
}

export const RULES_SETTINGS_NAV_GROUPS: RulesSettingsNavGroup[] = [
  {
    id: 'rules',
    label: 'Reglas',
    items: [
      { id: 'tax-catalog', label: 'Impuestos', icon: Receipt },
      { id: 'tax-rules-app', label: 'Aplicación de impuestos', icon: Scale },
      { id: 'compatibility', label: 'Reemplazos', icon: Replace },
      { id: 'tax-simulator', label: 'Simulador', icon: FlaskConical },
    ],
  },
];

export function isRulesSettingsNavId(id: string): id is RulesSettingsTab {
  return (
    id === 'compatibility' ||
    id === 'tax-catalog' ||
    id === 'tax-rules-app' ||
    id === 'tax-simulator'
  );
}

/** Pestaña → lectura que la abre: impuestos `taxation.read`, reemplazos `commercial.compatibility.read`, simulador `taxation.simulate`. */
export function getVisibleRulesSettingsTabs(
  access: Pick<RulesAccess, 'canReadTax' | 'canSimulate' | 'canReadCompatibility'>,
): RulesSettingsTab[] {
  const allowed: Record<RulesSettingsTab, boolean> = {
    'tax-catalog': access.canReadTax,
    'tax-rules-app': access.canReadTax,
    compatibility: access.canReadCompatibility,
    'tax-simulator': access.canSimulate,
  };
  return RULES_SETTINGS_NAV_GROUPS.flatMap((group) => group.items)
    .map((item) => item.id as RulesSettingsTab)
    .filter((id) => allowed[id]);
}

export function getRulesSettingsNavGroups(visibleTabs: readonly RulesSettingsTab[]) {
  return RULES_SETTINGS_NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => visibleTabs.includes(item.id as RulesSettingsTab)),
  })).filter((group) => group.items.length > 0);
}
