import { RULES_SETTINGS_TABS, type RulesSettingsTab } from './rules-settings-params';
import type { RulesAccess } from '@/components/commercial/commercial-access';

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
  return RULES_SETTINGS_TABS.filter((tab) => allowed[tab]);
}
