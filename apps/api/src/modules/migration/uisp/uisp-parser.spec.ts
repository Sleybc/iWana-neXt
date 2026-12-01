import { buildSyntheticUispZip } from '../test/uisp-zip.fixture';
import { readZipEntries } from '../zip/safe-zip-reader';
import {
  parseUispPackage,
  UISP_MAX_RECORDS_PER_FILE,
  UispPaymentSchema,
  type ParsedUispPackage,
} from './uisp-parser';

async function parsedFixture(options = {}): Promise<ParsedUispPackage> {
  const result = parseUispPackage(await readZipEntries(await buildSyntheticUispZip(options)));
  if (!result.ok) throw new Error(`fixture rechazado: ${result.reason}`);
  return result.value;
}

describe('parseUispPackage — anatomía del ZIP de UISP (spec §1)', () => {
  it('lee cliente, servicios, facturas con PDF, pagos, tickets con adjuntos y documentos', async () => {
    const pkg = await parsedFixture();
    expect(pkg.client.id).toBe(9001);
    expect(pkg.services).toHaveLength(2);
    expect(pkg.invoices.map((invoice) => invoice.pdfPath)).toEqual([
      'invoices/900101.pdf',
      'invoices/900102.pdf',
      null,
    ]);
    expect(pkg.payments).toHaveLength(2);
    expect(pkg.tickets[0]!.attachmentPaths).toEqual(['tickets/90010001/adjunto.txt']);
    expect(pkg.tickets[1]!.attachmentPaths).toEqual([]);
    expect(pkg.documents.map((document) => document.path)).toEqual([
      'documents/contrato-firmado.pdf',
      'documents/foto-fachada.jpg',
    ]);
    expect(pkg.documents[0]!.sha256).toMatch(/^[0-9a-f]{64}$/u);
    expect(pkg.jobIds.size).toBe(0);
  });

  it('acepta una carpeta raíz única', async () => {
    const pkg = await parsedFixture({ rootFolder: 'cliente-9001' });
    expect(pkg.services).toHaveLength(2);
    expect(pkg.documents).toHaveLength(2);
  });

  it('empareja el PDF por número de factura si no hay por id', () => {
    const entries = new Map<string, Buffer>([
      ['client.json', Buffer.from('{"id":1}')],
      ['invoices.json', Buffer.from('[{"id":5,"number":"F-5"}]')],
      ['invoices/F-5.pdf', Buffer.from('%PDF')],
    ]);
    const result = parseUispPackage(entries);
    expect(result.ok && result.value.invoices[0]!.pdfPath).toBe('invoices/F-5.pdf');
  });

  it('marca como null un registro con forma inválida sin tumbar el paquete', () => {
    const entries = new Map<string, Buffer>([
      ['client.json', Buffer.from('{"id":1}')],
      ['services.json', Buffer.from('[{"id":2},{"sin":"id"}]')],
    ]);
    const result = parseUispPackage(entries);
    expect(result.ok).toBe(true);
    if (result.ok)
      expect(result.value.services.map((service) => service.record === null)).toEqual([
        false,
        true,
      ]);
  });

  it('marca como null un registro con un arreglo anidado por encima del tope', () => {
    const covers = (count: number) => JSON.stringify(Array.from({ length: count }, () => ({})));
    const parse = (count: number) =>
      parseUispPackage(
        new Map<string, Buffer>([
          ['client.json', Buffer.from('{"id":1}')],
          ['payments.json', Buffer.from(`[{"id":2,"paymentCovers":${covers(count)}}]`)],
        ]),
      );
    const record = (count: number) => {
      const result = parse(count);
      return result.ok ? result.value.payments[0]!.record : undefined;
    };
    expect(record(1000)).not.toBeNull();
    expect(record(1001)).toBeNull();
  });

  // zod >= 4.6.6 evalúa `.max()` de un arreglo antes de validar sus elementos (GHSA-mrhx-c7xc-m3w5).
  it('un arreglo anidado sobredimensionado da un único issue sin validar sus elementos', () => {
    const parsed = UispPaymentSchema.safeParse({
      id: 1,
      paymentCovers: Array.from({ length: 50_000 }, () => 'no-es-un-objeto'),
    });
    expect(parsed.success).toBe(false);
    expect(parsed.success ? [] : parsed.error.issues).toHaveLength(1);
  });

  it('rechaza el ZIP si un archivo supera el tope de registros', () => {
    const parse = (count: number) =>
      parseUispPackage(
        new Map<string, Buffer>([
          ['client.json', Buffer.from('{"id":1}')],
          [
            'invoices.json',
            Buffer.from(JSON.stringify(Array.from({ length: count }, () => ({ id: 1 })))),
          ],
        ]),
      );
    expect(parse(UISP_MAX_RECORDS_PER_FILE).ok).toBe(true);
    expect(parse(UISP_MAX_RECORDS_PER_FILE + 1)).toEqual({ ok: false, reason: 'JSON_INVALIDO' });
  });

  it('rechaza el paquete sin client.json o con dos raíces', () => {
    expect(parseUispPackage(new Map([['services.json', Buffer.from('[]')]]))).toEqual({
      ok: false,
      reason: 'CLIENTE_AUSENTE',
    });
    expect(
      parseUispPackage(
        new Map([
          ['a/client.json', Buffer.from('{"id":1}')],
          ['b/client.json', Buffer.from('{"id":2}')],
        ]),
      ),
    ).toEqual({ ok: false, reason: 'CLIENTE_AUSENTE' });
  });

  it('rechaza JSON inválido o un arreglo que no es arreglo', () => {
    expect(parseUispPackage(new Map([['client.json', Buffer.from('{no json')]]))).toEqual({
      ok: false,
      reason: 'JSON_INVALIDO',
    });
    expect(
      parseUispPackage(
        new Map([
          ['client.json', Buffer.from('{"id":1}')],
          ['payments.json', Buffer.from('{"id":1}')],
        ]),
      ),
    ).toEqual({ ok: false, reason: 'JSON_INVALIDO' });
  });

  it('refundsCount cuenta los registros de refunds.json sin tipar su forma', () => {
    const count = (refunds?: string): number | null => {
      const entries = new Map<string, Buffer>([['client.json', Buffer.from('{"id":1}')]]);
      if (refunds !== undefined) entries.set('refunds.json', Buffer.from(refunds));
      const result = parseUispPackage(entries);
      return result.ok ? result.value.refundsCount : null;
    };
    expect(count('[{"id":1,"forma":"x"},{"otra":true},7]')).toBe(3);
    expect(count('[]')).toBe(0);
    expect(count()).toBe(0);
    expect(count('{"id":1}')).toBe(0);
    expect(count('null')).toBe(0);
  });

  it('refunds.json con JSON inválido no rechaza el ZIP: cuenta 1 para avisar', () => {
    const result = parseUispPackage(
      new Map([
        ['client.json', Buffer.from('{"id":1}')],
        ['refunds.json', Buffer.from('{no json')],
      ]),
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.refundsCount).toBe(1);
  });

  it('la fixture por defecto trae refunds.json vacío', async () => {
    expect((await parsedFixture()).refundsCount).toBe(0);
  });

  it('tolera BOM al inicio del JSON', () => {
    const result = parseUispPackage(new Map([['client.json', Buffer.from('﻿{"id":3}')]]));
    expect(result.ok).toBe(true);
  });
});
