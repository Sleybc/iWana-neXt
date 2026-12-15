/**
 * Jest de las pruebas que también corren con el navegador en otra zona (`jest.tz-runner.js`):
 * la misma configuración, sin umbrales de cobertura. La zona llega por `IWANA_TEST_TZ`.
 *
 * Para sumar pruebas a Los Ángeles y Madrid agrega un patrón de ruta a `ZONE_SUITES`. Un archivo
 * `*.tz.spec` entra siempre y solo corre aquí; una carpeta o spec que ya corre en la suite
 * principal (en Bogotá) entra también por su patrón y corre en las dos partes. Ejemplo para
 * toda una carpeta: '/components/scheduling/.*\\.spec\\.tsx?$'.
 */
const base = require('./jest.config');

const ZONE_SUITES = [
  '\\.tz\\.spec\\.tsx?$',
  // Toda la Agenda y el Inicio: sus pruebas montan la empresa en Bogotá y deben dar lo mismo
  // con el navegador en Los Ángeles o Madrid (en Bogotá no distinguen la hora de la empresa).
  '/components/scheduling/.*\\.spec\\.tsx?$',
  '/components/dashboard/.*\\.spec\\.tsx?$',
  // Visitas de CRM: pintan la hora con la zona de la Agenda.
  '/components/crm/subscribers/SubscriberVisitsSection\\.spec\\.tsx?$',
  '/components/crm/subscribers/SubscriberSupportTab\\.proximas-visitas\\.spec\\.tsx?$',
];

module.exports = {
  ...base,
  testRegex: ZONE_SUITES,
  testPathIgnorePatterns: ['/node_modules/'],
  coverageThreshold: undefined,
};
