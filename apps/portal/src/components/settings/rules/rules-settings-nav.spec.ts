import {
  RULES_SETTINGS_NAV_GROUPS,
  getRulesSettingsNavGroups,
  getVisibleRulesSettingsTabs,
  isRulesSettingsNavId,
} from './rules-settings-nav';

describe('rules-settings-nav', () => {
  it('expone los cuatro destinos federados', () => {
    const ids = RULES_SETTINGS_NAV_GROUPS.flatMap((group) => group.items.map((item) => item.id));
    const labels = RULES_SETTINGS_NAV_GROUPS.flatMap((group) =>
      group.items.map((item) => item.label),
    );

    expect(ids).toEqual(['tax-catalog', 'tax-rules-app', 'compatibility', 'tax-simulator']);
    expect(labels).toEqual(['Impuestos', 'Aplicación de impuestos', 'Reemplazos', 'Simulador']);
    expect(RULES_SETTINGS_NAV_GROUPS.map((group) => group.label)).toEqual(['Reglas']);
  });

  it('reconoce solo ids de la sección', () => {
    expect(isRulesSettingsNavId('tax-simulator')).toBe(true);
    expect(isRulesSettingsNavId('plans')).toBe(false);
  });

  it('cada pestaña pide la lectura de su grupo', () => {
    const none = { canReadTax: false, canSimulate: false, canReadCompatibility: false };
    expect(getVisibleRulesSettingsTabs(none)).toEqual([]);
    expect(getVisibleRulesSettingsTabs({ ...none, canReadTax: true })).toEqual([
      'tax-catalog',
      'tax-rules-app',
    ]);
    expect(getVisibleRulesSettingsTabs({ ...none, canSimulate: true })).toEqual(['tax-simulator']);
    expect(getVisibleRulesSettingsTabs({ ...none, canReadCompatibility: true })).toEqual([
      'compatibility',
    ]);
    expect(getRulesSettingsNavGroups([])).toEqual([]);
  });
});
