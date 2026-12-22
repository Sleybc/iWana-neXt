import {
  getDefaultExpedienteView,
  getExpedienteEmptyActionKind,
  getExpedienteEmptyCopy,
  getExpedienteViewIcon,
  getExpedienteViewLabel,
  parseExpedienteViewFromSearchParams,
} from './expediente-list-view';

describe('expediente list view', () => {
  it('should default to open', () => {
    expect(getDefaultExpedienteView()).toBe('open');
    expect(getExpedienteViewLabel('archive')).toBe('Cerradas');
  });

  it('hidrata view desde searchParams (CA-V2-05 / I-7)', () => {
    expect(parseExpedienteViewFromSearchParams(new URLSearchParams('view=open'))).toBe('open');
    expect(parseExpedienteViewFromSearchParams(new URLSearchParams('view=converted'))).toBe(
      'converted',
    );
    expect(parseExpedienteViewFromSearchParams(new URLSearchParams('view=all'))).toBe('all');
    expect(parseExpedienteViewFromSearchParams(new URLSearchParams('view=nope'))).toBe('open');
  });

  it('should map all view labels correctly', () => {
    expect(getExpedienteViewLabel('open')).toBe('Abiertas');
    expect(getExpedienteViewLabel('converted')).toBe('En instalación');
    expect(getExpedienteViewLabel('all')).toBe('Todas las vistas');
  });

  it('asigna un icono temático a cada pestaña', () => {
    expect(getExpedienteViewIcon('open')).toBeDefined();
    expect(getExpedienteViewIcon('converted')).toBeDefined();
    expect(getExpedienteViewIcon('archive')).toBeDefined();
    expect(getExpedienteViewIcon('open')).not.toBe(getExpedienteViewIcon('converted'));
    expect(getExpedienteViewIcon('converted')).not.toBe(getExpedienteViewIcon('archive'));
  });

  it('describe vacíos accionables por vista', () => {
    expect(getExpedienteEmptyCopy('open').title).toBe('No hay oportunidades abiertas');
    expect(getExpedienteEmptyCopy('converted').title).toBe('No hay oportunidades en instalación');
    expect(getExpedienteEmptyCopy('archive').title).toBe('Aún no hay oportunidades cerradas');
    expect(getExpedienteEmptyCopy('all').title).toBe('Aún no hay oportunidades');
  });

  it('ofrece el alta en Abiertas y Total, y ninguna acción en En instalación ni Cerradas', () => {
    expect(getExpedienteEmptyActionKind('open')).toBe('create');
    expect(getExpedienteEmptyActionKind('all')).toBe('create');
    expect(getExpedienteEmptyActionKind('converted')).toBe('none');
    expect(getExpedienteEmptyActionKind('archive')).toBe('none');
  });
});
