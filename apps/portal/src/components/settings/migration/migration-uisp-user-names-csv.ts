import {
  MIGRATION_UISP_USER_NAMES_MAX_ITEMS,
  MigrationUispUserNameItemSchema,
  type MigrationUispUserNameItem,
} from '@iwana/shared';

/**
 * Lectura en el navegador del CSV de «Importar nombres» (spec usuarios v1.6 §2.2.1):
 * encabezado `numero,nombre` con `,` o `;`, BOM tolerado, comillas CSV. Solo lleva conteos y
 * mensajes: nunca devuelve ni registra un nombre fuera de `items`.
 */
export interface UispUserNamesCsvResult {
  items: MigrationUispUserNameItem[];
  /** Filas con número o nombre que el contrato rechaza; no se envían. */
  invalidRows: number;
  /** Motivo por el que el archivo no se puede enviar; `null` si se puede. */
  error: string | null;
}

/** Tope de tamaño del archivo (el contrato admite pocos cientos de nombres). */
export const UISP_USER_NAMES_MAX_FILE_BYTES = 1_000_000;

const HEADER_PATTERN = /^numero([,;])nombre$/u;

/** Separa en filas de celdas respetando comillas dobles (`""` es una comilla literal). */
function splitRows(text: string, separator: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]!;
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else quoted = false;
      } else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === separator) {
      row.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += char;
  }
  row.push(cell);
  rows.push(row);
  return rows;
}

function normalizeHeader(line: string): string {
  return line
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/["\s]/gu, '')
    .toLowerCase();
}

export function parseUispUserNamesCsv(raw: string): UispUserNamesCsvResult {
  const fail = (error: string): UispUserNamesCsvResult => ({ items: [], invalidRows: 0, error });
  const text = raw.replace(/^﻿/u, '');
  const firstLine = text.split(/\r\n|\n|\r/u).find((line) => line.trim() !== '');
  if (firstLine === undefined) return fail('El archivo está vacío.');
  const separator = HEADER_PATTERN.exec(normalizeHeader(firstLine))?.[1];
  if (!separator) {
    return fail('El archivo debe empezar con el encabezado «numero,nombre» (o «numero;nombre»).');
  }

  const rows = splitRows(text, separator).filter((cells) => cells.some((c) => c.trim() !== ''));
  const items: MigrationUispUserNameItem[] = [];
  const seen = new Set<number>();
  let invalidRows = 0;
  let repeated = 0;
  for (const cells of rows.slice(1)) {
    const number = (cells[0] ?? '').trim();
    const parsed =
      cells.length === 2 && /^\d{1,10}$/u.test(number)
        ? MigrationUispUserNameItemSchema.safeParse({
            uispUserId: Number(number),
            displayName: cells[1],
          })
        : null;
    if (!parsed?.success) {
      invalidRows += 1;
    } else if (seen.has(parsed.data.uispUserId)) {
      repeated += 1;
    } else {
      seen.add(parsed.data.uispUserId);
      items.push(parsed.data);
    }
  }

  if (repeated > 0) {
    return {
      items: [],
      invalidRows,
      error: `El archivo repite ${repeated === 1 ? '1 número' : `${repeated} números`} de UISP. Deja una sola fila por número y vuelve a intentarlo.`,
    };
  }
  if (items.length > MIGRATION_UISP_USER_NAMES_MAX_ITEMS) {
    return {
      items: [],
      invalidRows,
      error: `El archivo trae ${items.length} nombres y el máximo por envío es ${MIGRATION_UISP_USER_NAMES_MAX_ITEMS}. Divídelo en partes.`,
    };
  }
  if (items.length === 0) {
    return {
      items,
      invalidRows,
      error:
        invalidRows > 0
          ? `Ninguna fila es válida (${invalidRows === 1 ? '1 fila con número o nombre incorrecto' : `${invalidRows} filas con número o nombre incorrecto`}).`
          : 'El archivo no trae filas con nombres.',
    };
  }
  return { items, invalidRows, error: null };
}
