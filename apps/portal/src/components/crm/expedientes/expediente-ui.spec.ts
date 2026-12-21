import {
  CUSTOMER_SEGMENT_OPTIONS,
  formatAcquisitionChannel,
  formatCrmShortDate,
  formatExpedienteStatus,
  getExpedienteTimelineKindMeta,
  getStatusMeta,
} from './expediente-ui';

describe('expediente-ui status labels', () => {
  it('debe mostrar Listo para instalación para LISTO_PARA_INSTALACION', () => {
    expect(getStatusMeta('LISTO_PARA_INSTALACION').label).toBe('Listo para instalación');
    expect(formatExpedienteStatus('LISTO_PARA_INSTALACION')).toBe('Listo para instalación');
  });

  it('debe mantener compatibilidad con estados legacy al formatear', () => {
    expect(formatExpedienteStatus('VIABLE_COMERCIALMENTE')).toBe('Validando cobertura');
  });

  it('debe resolver metadatos visuales para eventos de seguimiento', () => {
    expect(getExpedienteTimelineKindMeta('contact')).toEqual({
      label: 'Intento de contacto',
    });

    expect(getExpedienteTimelineKindMeta('responsibility')).toEqual({
      label: 'Cambio de responsable',
    });
  });

  it('una etapa no reconocida es «Sin etapa», nunca el valor técnico', () => {
    expect(formatExpedienteStatus('ETAPA_RARA')).toBe('Sin etapa');
    expect(getStatusMeta('ETAPA_RARA').label).toBe('Sin etapa');
  });

  it('«Origen» es el nombre único: sin origen, «Sin origen»; no reconocido, «Otro»', () => {
    expect(formatAcquisitionChannel(null)).toBe('Sin origen');
    expect(formatAcquisitionChannel('')).toBe('Sin origen');
    expect(formatAcquisitionChannel('CANAL_RARO')).toBe('Otro');
    expect(formatAcquisitionChannel('WEB')).toBe('Formulario web');
  });

  it('los tipos de cliente van en el orden de la lámina y SOHO se dice «Micronegocio»', () => {
    expect(CUSTOMER_SEGMENT_OPTIONS.map((option) => option.label)).toEqual([
      'Residencial',
      'Micronegocio',
      'PyME',
      'Corporativo',
      'Gobierno',
      'Mayorista',
    ]);
  });

  it('la fecha corta es «19 dic 2026» y el día lo marca la zona de la empresa', () => {
    expect(formatCrmShortDate('2026-12-19T15:00:00.000Z', 'America/Bogota')).toBe('19 dic 2026');
    // 01:00 UTC del 20 es todavía el 19 a las 20:00 en Bogotá.
    expect(formatCrmShortDate('2026-12-20T01:00:00.000Z', 'America/Bogota')).toBe('19 dic 2026');
    expect(formatCrmShortDate('2026-12-20T01:00:00.000Z', 'UTC')).toBe('20 dic 2026');
  });

  it('sin zona de la empresa no se pinta con la del navegador: «Fecha no disponible»', () => {
    expect(formatCrmShortDate('2026-12-19T15:00:00.000Z', null)).toBe('Fecha no disponible');
  });
});
