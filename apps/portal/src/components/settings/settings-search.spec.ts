import { SETTINGS_AREAS } from './settings-map';
import { searchSettings } from './settings-search';

const ids = (query: string) => searchSettings(SETTINGS_AREAS, query).map((match) => match.row.id);

describe('searchSettings (spec §4, CA-5)', () => {
  it.each([
    ['iva', ['facturacion', 'impuestos', 'aplicacion-impuestos', 'simulador']],
    ['mora', ['facturacion']],
    ['festivos', ['horarios']],
  ])('«%s» encuentra sus secciones', (query, expected) => {
    expect(ids(query)).toEqual(expected);
  });

  it.each(['2fa', 'mfa', 'MFA'])(
    '«%s» encuentra la verificación sin escribir el término',
    (query) => {
      const matches = searchSettings(SETTINGS_AREAS, query);

      expect(matches.map((match) => match.row.id)).toEqual(['verificacion']);
      expect(matches[0]!.synonym).toBeUndefined();
    },
  );

  it('ignora tildes y mayúsculas', () => {
    expect(ids('VERIFICACION')).toContain('verificacion');
    expect(ids('Sustitucion')).toEqual(['reemplazos']);
    expect(ids('razon social')).toEqual(['datos']);
  });

  it('busca por inicio de palabra, no dentro de ella', () => {
    expect(ids('ora')).toEqual([]);
  });

  it('pone primero las coincidencias por nombre y marca las de sinónimo', () => {
    const matches = searchSettings(SETTINGS_AREAS, 'marca');

    expect(matches.map((match) => [match.row.id, match.synonym])).toEqual([
      ['marca', undefined],
      ['etiquetas', 'marcas'],
    ]);
  });

  it('busca también por el nombre del área', () => {
    expect(ids('atencion')).toContain('horarios');
    expect(ids('equipo y')).toEqual(['usuarios', 'perfiles', 'verificacion', 'historial']);
  });

  it('solo busca en las secciones que recibe', () => {
    expect(searchSettings([], 'iva')).toEqual([]);
    expect(searchSettings(SETTINGS_AREAS, '   ')).toEqual([]);
  });
});
