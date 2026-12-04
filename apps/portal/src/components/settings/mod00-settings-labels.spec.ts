import { getAccessModuleLabel } from './mod00-settings-labels';

describe('getAccessModuleLabel', () => {
  it.each([
    ['audit', 'Historial de cambios'],
    ['tenant', 'Empresa'],
    ['media', 'Archivos'],
    ['parties', 'Terceros'],
    ['network', 'Red'],
    ['privacy', 'Datos personales'],
  ])('el módulo «%s» se muestra como «%s», no como «Sección»', (moduleKey, label) => {
    expect(getAccessModuleLabel(moduleKey)).toBe(label);
  });

  it('un módulo desconocido cae a «Sección»', () => {
    expect(getAccessModuleLabel('desconocido')).toBe('Sección');
  });
});
