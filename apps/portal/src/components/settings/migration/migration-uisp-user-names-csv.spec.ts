/** Lectura del CSV de «Importar nombres» (spec usuarios v1.6 §2.2.1). */
import { MIGRATION_UISP_USER_NAMES_MAX_ITEMS } from '@iwana/shared';
import { parseUispUserNamesCsv } from './migration-uisp-user-names-csv';

describe('parseUispUserNamesCsv', () => {
  it('lee el separador coma y recorta el nombre', () => {
    const result = parseUispUserNamesCsv('numero,nombre\n3301,  Ana Prueba \n3302,Luis Muestra\n');
    expect(result).toEqual({
      items: [
        { uispUserId: 3301, displayName: 'Ana Prueba' },
        { uispUserId: 3302, displayName: 'Luis Muestra' },
      ],
      invalidRows: 0,
      error: null,
    });
  });

  it('detecta el punto y coma por el encabezado y tolera BOM, CRLF y encabezado con comillas o tilde', () => {
    const result = parseUispUserNamesCsv('﻿"Número";"Nombre"\r\n3301;Ana, Prueba\r\n');
    expect(result.error).toBeNull();
    expect(result.items).toEqual([{ uispUserId: 3301, displayName: 'Ana, Prueba' }]);
  });

  it('respeta comillas CSV, comas y comillas dobles dentro del nombre', () => {
    const result = parseUispUserNamesCsv(
      'numero,nombre\n1,"Pérez, Ana"\n2,"Luis ""Lucho"" Muestra"\n',
    );
    expect(result.items.map((i) => i.displayName)).toEqual(['Pérez, Ana', 'Luis "Lucho" Muestra']);
  });

  it('ignora filas vacías y cuenta las inválidas sin enviarlas', () => {
    const result = parseUispUserNamesCsv(
      [
        'numero,nombre',
        '',
        '1,Ana',
        ',',
        'abc,Luis',
        '0,Cero',
        '4,',
        '5,x,y',
        '6,' + 'x'.repeat(121),
        '7,Ok',
      ].join('\n'),
    );
    expect(result.items.map((i) => i.uispUserId)).toEqual([1, 7]);
    expect(result.invalidRows).toBe(5);
    expect(result.error).toBeNull();
  });

  it('rechaza números repetidos sin mostrar nombres', () => {
    const result = parseUispUserNamesCsv('numero,nombre\n1,Ana\n1,Otra\n2,Luis\n2,Luis\n');
    expect(result.items).toEqual([]);
    expect(result.error).toBe(
      'El archivo repite 2 números de UISP. Deja una sola fila por número y vuelve a intentarlo.',
    );
    expect(result.error).not.toMatch(/Ana|Luis/);
  });

  it('rechaza más filas que el tope', () => {
    const rows = Array.from(
      { length: MIGRATION_UISP_USER_NAMES_MAX_ITEMS + 1 },
      (_, i) => `${i + 1},Nombre`,
    );
    const result = parseUispUserNamesCsv(['numero,nombre', ...rows].join('\n'));
    expect(result.error).toContain(`el máximo por envío es ${MIGRATION_UISP_USER_NAMES_MAX_ITEMS}`);
    expect(result.items).toEqual([]);
  });

  it.each([
    ['', 'El archivo está vacío.'],
    ['   \n\n', 'El archivo está vacío.'],
    [
      'id,name\n1,Ana',
      'El archivo debe empezar con el encabezado «numero,nombre» (o «numero;nombre»).',
    ],
    ['numero\n1', 'El archivo debe empezar con el encabezado «numero,nombre» (o «numero;nombre»).'],
    ['numero,nombre\n', 'El archivo no trae filas con nombres.'],
    ['numero,nombre\nabc,Ana\n', 'Ninguna fila es válida (1 fila con número o nombre incorrecto).'],
  ])('devuelve error claro para %j', (input, message) => {
    expect(parseUispUserNamesCsv(input).error).toBe(message);
  });
});
