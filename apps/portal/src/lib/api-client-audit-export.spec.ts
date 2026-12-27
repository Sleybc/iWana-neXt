import { auditApi } from './api-client';

const originalFetch = globalThis.fetch;

function mockFetch(headers: Record<string, string>) {
  const fetchMock = jest.fn(async (_input: RequestInfo | URL) => ({
    ok: true,
    status: 200,
    headers: new Headers(headers),
    blob: async () => new Blob(['﻿Fecha']),
  }));
  Reflect.set(globalThis, 'fetch', fetchMock);
  return fetchMock;
}

describe('auditApi.exportCsv', () => {
  afterEach(() => {
    Reflect.set(globalThis, 'fetch', originalFetch);
  });

  it('entrega el archivo con su nombre y sin marca de incompleto', async () => {
    const fetchMock = mockFetch({
      'Content-Disposition': 'attachment; filename="historial-2026-12-27.csv"',
    });

    const file = await auditApi.exportCsv({ fromDate: '2026-12-01', toDate: '2026-12-27' }, 'demo');

    expect(String(fetchMock.mock.calls[0]![0])).toContain(
      '/audit-logs/export?fromDate=2026-12-01&toDate=2026-12-27',
    );
    expect(file.filename).toBe('historial-2026-12-27.csv');
    expect(file.truncated).toBe(false);
    // El BOM son 3 bytes: el archivo pasa tal cual.
    expect(file.blob.size).toBe(8);
  });

  it('marca el archivo incompleto por la cabecera', async () => {
    mockFetch({ 'X-Export-Truncated': 'true' });

    await expect(auditApi.exportCsv({}, 'demo')).resolves.toMatchObject({
      filename: 'historial.csv',
      truncated: true,
    });
  });
});
