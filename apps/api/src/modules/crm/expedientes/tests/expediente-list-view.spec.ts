import { ExpedienteStatus, resolveExpedienteStatusesForView as fromShared } from '@iwana/shared';
import { parseExpedienteListView, resolveExpedienteStatusesForView } from '../expediente-list-view';

// La agrupación se prueba en @iwana/shared; aquí solo se verifica que la API reutiliza esa misma definición.
describe('expediente-list-view', () => {
  it('omite la vista cuando el filtro no existe o no está reconocido', () => {
    expect(parseExpedienteListView()).toBeUndefined();
    expect(parseExpedienteListView('')).toBeUndefined();
    expect(parseExpedienteListView('unknown')).toBeUndefined();
  });

  it('usa la agrupación compartida, con «Listo para instalación» en converted (D4)', () => {
    expect(resolveExpedienteStatusesForView).toBe(fromShared);
    expect(resolveExpedienteStatusesForView('converted')).toContain(
      ExpedienteStatus.LISTO_PARA_INSTALACION,
    );
    expect(resolveExpedienteStatusesForView('open')).not.toContain(
      ExpedienteStatus.LISTO_PARA_INSTALACION,
    );
    expect(resolveExpedienteStatusesForView('all')).toBeNull();
  });
});
