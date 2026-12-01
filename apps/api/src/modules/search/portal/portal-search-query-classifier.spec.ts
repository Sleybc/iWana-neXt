import { classifyPortalSearchQuery } from './portal-search-query-classifier';

const identifiers = (q: string) => Object.fromEntries(classifyPortalSearchQuery(q).identifiers);

describe('classifyPortalSearchQuery (ADR-119 D4)', () => {
  it.each([
    ['10.000.001', '10000001'],
    ['10000001', '10000001'],
    ['10 000 001', '10000001'],
    ['900.123.456-7', '900123456-7'],
  ])('normaliza el documento %s', (q, document) => {
    const query = classifyPortalSearchQuery(q);
    expect(query.identifiers.get('document')).toBe(document);
    expect(query.personal).toBe(true);
    expect(query.text).toBeNull();
  });

  it.each(['3000000000', '300 000 0000', '300-000-0000', '+57 300 000 0000', '573000000000'])(
    'normaliza el teléfono %s a 10 dígitos',
    (q) => {
      const query = classifyPortalSearchQuery(q);
      expect(query.identifiers.get('phone')).toBe('3000000000');
      expect(query.kind).toBe('phone');
      expect(query.personal).toBe(true);
    },
  );

  it('un documento incompleto no es identificador ni texto (CA-20)', () => {
    const query = classifyPortalSearchQuery('1000');
    expect(query.identifiers.has('document')).toBe(false);
    expect(query.text).toBeNull();
    expect(query.kind).toBe('none');
  });

  it('correo en minúsculas, sin búsqueda de texto', () => {
    const query = classifyPortalSearchQuery('  Titular@Example.Invalid ');
    expect(identifiers('  Titular@Example.Invalid ')).toEqual({ email: 'titular@example.invalid' });
    expect(query.kind).toBe('email');
    expect(query.text).toBeNull();
  });

  it.each([
    ['AA:BB:CC:00:11:22', 'AA:BB:CC:00:11:22'],
    ['aa-bb-cc-00-11-22', 'AA:BB:CC:00:11:22'],
    ['aabb.cc00.1122', 'AA:BB:CC:00:11:22'],
  ])('normaliza la MAC %s', (q, mac) => {
    const query = classifyPortalSearchQuery(q);
    expect(query.identifiers.get('mac')).toBe(mac);
    expect(query.kind).toBe('mac');
    expect(query.personal).toBe(false);
  });

  it('una IP no se lee además como documento', () => {
    expect(identifiers('10.0.0.1')).toEqual({ ip: '10.0.0.1' });
    expect(classifyPortalSearchQuery('10.0.0.1').personal).toBe(false);
  });

  it.each([
    ['tk-20261130-001', 'ticket_number', 'TK-20261130-001'],
    ['OTE-20261130-012', 'order_number', 'OTE-20261130-012'],
    ['FE-000123', 'invoice_number', 'FE-000123'],
    ['1234567890123456', 'cun', '1234567890123456'],
  ])('reconoce %s como %s', (q, kind, value) => {
    const query = classifyPortalSearchQuery(q);
    expect(query.kind).toBe(kind);
    expect(Object.fromEntries(query.identifiers)[kind]).toBe(value);
    expect(query.text).toBeNull();
  });

  it('texto libre desde 3 caracteres con letras, con espacios colapsados', () => {
    expect(classifyPortalSearchQuery('  Juan   Pérez ')).toMatchObject({
      normalized: 'Juan Pérez',
      text: 'Juan Pérez',
      kind: 'text',
      personal: false,
    });
    expect(classifyPortalSearchQuery('Jo')).toMatchObject({ text: null, kind: 'none' });
  });

  it('un serial alfanumérico admite también texto', () => {
    const query = classifyPortalSearchQuery('zte12345');
    expect(query.identifiers.get('serial')).toBe('ZTE12345');
    expect(query.text).toBe('zte12345');
  });
});
