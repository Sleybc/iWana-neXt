import { ExpedienteStatus } from '../../enums/crm/expediente-status.enum';
import {
  EXPEDIENTE_VIEW_STATUSES,
  parseExpedienteListView,
  resolveExpedienteStatusesForView,
  resolveExpedienteViewForStatus,
} from './expediente-list-view';

describe('expediente-list-view', () => {
  it('omite la vista cuando el valor no existe o no está reconocido', () => {
    expect(parseExpedienteListView()).toBeUndefined();
    expect(parseExpedienteListView('')).toBeUndefined();
    expect(parseExpedienteListView('unknown')).toBeUndefined();
    expect(parseExpedienteListView('converted')).toBe('converted');
  });

  it('resuelve cada vista a su partición de etapas; «Listo para instalación» va en converted (D4)', () => {
    expect(resolveExpedienteStatusesForView('open')).toEqual([
      ExpedienteStatus.NUEVO_POTENCIAL,
      ExpedienteStatus.PRECALIFICADO,
      ExpedienteStatus.VALIDANDO_COBERTURA,
      ExpedienteStatus.EN_COTIZACION,
    ]);
    expect(resolveExpedienteStatusesForView('converted')).toEqual([
      ExpedienteStatus.LISTO_PARA_INSTALACION,
      ExpedienteStatus.INSTALACION_AGENDADA,
    ]);
    expect(resolveExpedienteStatusesForView('archive')).toEqual([
      ExpedienteStatus.CLIENTE_ACTIVO,
      ExpedienteStatus.DESCARTADO,
    ]);
    expect(resolveExpedienteStatusesForView('all')).toBeNull();
  });

  it('cada etapa pertenece a exactamente una vista y la inversa coincide', () => {
    for (const status of Object.values(ExpedienteStatus)) {
      const owners = (['open', 'converted', 'archive'] as const).filter((v) =>
        EXPEDIENTE_VIEW_STATUSES[v]?.includes(status),
      );
      expect(owners).toHaveLength(1);
      expect(resolveExpedienteViewForStatus(status)).toBe(owners[0]);
    }
  });
});
