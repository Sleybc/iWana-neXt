import { getVisibleRulesSettingsTabs } from './rules-settings-nav';

describe('rules-settings-nav', () => {
  it('cada pestaña pide la lectura de su grupo, en el orden de la pantalla', () => {
    const none = { canReadTax: false, canSimulate: false, canReadCompatibility: false };
    expect(getVisibleRulesSettingsTabs(none)).toEqual([]);
    expect(
      getVisibleRulesSettingsTabs({
        canReadTax: true,
        canSimulate: true,
        canReadCompatibility: true,
      }),
    ).toEqual(['tax-catalog', 'tax-rules-app', 'compatibility', 'tax-simulator']);
    expect(getVisibleRulesSettingsTabs({ ...none, canReadTax: true })).toEqual([
      'tax-catalog',
      'tax-rules-app',
    ]);
    expect(getVisibleRulesSettingsTabs({ ...none, canSimulate: true })).toEqual(['tax-simulator']);
    expect(getVisibleRulesSettingsTabs({ ...none, canReadCompatibility: true })).toEqual([
      'compatibility',
    ]);
  });
});
