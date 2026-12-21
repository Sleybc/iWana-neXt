import { describe, expect, it } from '@jest/globals';
import { renderToStaticMarkup } from 'react-dom/server';
import { ExpedienteStatus } from '@iwana/shared';
import { STAGE_DISPLAY, StageBadge, getStageDisplay } from './StageBadge';

const STAGES: ReadonlyArray<[ExpedienteStatus, string, string]> = [
  [ExpedienteStatus.NUEVO_POTENCIAL, 'Nuevo', 'bg-iwana-primary-100'],
  [ExpedienteStatus.PRECALIFICADO, 'Precalificado', 'bg-iwana-primary-100'],
  [ExpedienteStatus.VALIDANDO_COBERTURA, 'Validando cobertura', 'bg-iwana-primary-100'],
  [ExpedienteStatus.EN_COTIZACION, 'En cotización', 'bg-iwana-primary-100'],
  [ExpedienteStatus.LISTO_PARA_INSTALACION, 'Listo para instalación', 'bg-iwana-secondary-100'],
  [ExpedienteStatus.INSTALACION_AGENDADA, 'Instalación agendada', 'bg-iwana-secondary-100'],
  [ExpedienteStatus.CLIENTE_ACTIVO, 'Activo', 'bg-success-50'],
  [ExpedienteStatus.DESCARTADO, 'Descartado', 'bg-iwana-neutral-100'],
];

describe('StageBadge (§3.24 «Etapa y tono», v2.53)', () => {
  it.each(STAGES)('%s: texto «%s», tono (%s) e icono decorativo', (status, label, tone) => {
    const html = renderToStaticMarkup(<StageBadge status={status} />);

    expect(html).toContain(label);
    expect(html).toContain(tone);
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/);
  });

  it('cubre las ocho etapas del enum y las cuatro de venta se distinguen por icono y texto', () => {
    expect(Object.keys(STAGE_DISPLAY).sort()).toEqual(Object.values(ExpedienteStatus).sort());

    const sales = [
      ExpedienteStatus.NUEVO_POTENCIAL,
      ExpedienteStatus.PRECALIFICADO,
      ExpedienteStatus.VALIDANDO_COBERTURA,
      ExpedienteStatus.EN_COTIZACION,
    ].map((status) => STAGE_DISPLAY[status]);
    expect(new Set(sales.map((stage) => stage.icon)).size).toBe(4);
    expect(new Set(sales.map((stage) => stage.label)).size).toBe(4);
  });

  it.each([['ETAPA_RARA'], [''], [null], [undefined]])(
    'una etapa no reconocida (%p) dice «Sin etapa», nunca el valor técnico',
    (status) => {
      const html = renderToStaticMarkup(<StageBadge status={status} />);

      expect(html).toContain('Sin etapa');
      expect(html).not.toContain('ETAPA_RARA');
      expect(getStageDisplay(status).tone).toBe('neutral');
    },
  );

  it('admite el tamaño md de la cabecera de la ficha', () => {
    expect(renderToStaticMarkup(<StageBadge status="CLIENTE_ACTIVO" size="md" />)).toContain(
      'h-6 px-3',
    );
  });
});
