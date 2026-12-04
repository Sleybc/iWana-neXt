import { supplierNameLabel } from './supplier-name-access';

describe('supplierNameLabel', () => {
  it('devuelve el nombre cuando llega', () => {
    expect(supplierNameLabel(' Alfa ', true, false)).toBe('Alfa');
  });
  it('restringido sin la clave y con proveedor asociado', () => {
    expect(supplierNameLabel(null, true, false)).toBe('Restringido');
  });
  it('con la clave y proveedor sin nombre, no identificado', () => {
    expect(supplierNameLabel(null, true, true)).toBe('Proveedor no identificado');
  });
  it('sin proveedor asociado, siempre «Sin proveedor»', () => {
    expect(supplierNameLabel(null, false, false)).toBe('Sin proveedor');
    expect(supplierNameLabel(null, false, true)).toBe('Sin proveedor');
  });
});
