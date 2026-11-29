import { MIGRATION_OBSERVATIONS } from './migration-import.contract';

describe('Contrato de observaciones de facturación de UISP (spec 2026-11-28 §13)', () => {
  it('incluye los cinco códigos de la ola A mínima, sin repetidos', () => {
    expect(MIGRATION_OBSERVATIONS).toEqual(
      expect.arrayContaining([
        'FACTURA_CON_IMPUESTO',
        'FACTURA_CON_DESCUENTO',
        'COBERTURA_NOTA_CREDITO',
        'REEMBOLSO_SIN_IMPORTAR',
        'FACTURA_PROFORMA',
      ]),
    );
    expect(new Set(MIGRATION_OBSERVATIONS).size).toBe(MIGRATION_OBSERVATIONS.length);
  });
});
