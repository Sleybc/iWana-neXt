import type { QueryRunner } from 'typeorm';
import { assertTitularWritable } from './assert-titular-writable';

const SUBSCRIBER = '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b';
const CONTRACT = '8d1e2f3a-4b5c-4d6e-8f70-a1b2c3d4e5f6';
const EXPEDIENTE = 'c0ffee00-1234-4abc-9def-0123456789ab';

function runnerRecording(contractSubscriber: string | null = null) {
  const calls: Array<{ sql: string; ids: string[] }> = [];
  const query = jest.fn(async (sql: string, params: [string[]]) => {
    calls.push({ sql, ids: params[0] });
    return sql.includes('FROM contracts')
      ? contractSubscriber
        ? [{ subscriber_id: contractSubscriber }]
        : []
      : [];
  });
  return { qr: { query } as unknown as QueryRunner, calls };
}

describe('assertTitularWritable: el parámetro va en forma canónica', () => {
  it('normaliza mayúsculas, espacios y UUID sin guiones antes de consultar, sin duplicar', async () => {
    const { qr, calls } = runnerRecording();
    await assertTitularWritable(
      [
        { type: 'SUBSCRIBER', id: SUBSCRIBER.toUpperCase() },
        { type: 'SUBSCRIBER', id: ` ${SUBSCRIBER.replaceAll('-', '')} ` },
        { type: 'EXPEDIENTE', id: `\t${EXPEDIENTE.toUpperCase()}\n` },
      ],
      qr,
    );

    expect(calls.map((call) => call.ids)).toEqual([[SUBSCRIBER], [EXPEDIENTE]]);
  });

  it('un contrato con id sin normalizar bloquea al suscriptor que devuelve la base', async () => {
    const { qr, calls } = runnerRecording(SUBSCRIBER);
    await assertTitularWritable([{ type: 'CONTRACT', id: CONTRACT.toUpperCase() }], qr);

    expect(calls[0]).toMatchObject({
      sql: expect.stringContaining('FROM contracts'),
      ids: [CONTRACT],
    });
    expect(calls[1]).toMatchObject({ ids: [SUBSCRIBER] });
  });

  it('conserva el orden de bloqueo (contratos, suscriptores, expedientes) y el FOR UPDATE', async () => {
    const { qr, calls } = runnerRecording(SUBSCRIBER);
    await assertTitularWritable(
      [
        { type: 'EXPEDIENTE', id: EXPEDIENTE },
        { type: 'CONTRACT', id: CONTRACT },
      ],
      qr,
    );

    expect(calls.map((call) => /FROM (\w+)/u.exec(call.sql)![1])).toEqual([
      'contracts',
      'subscribers',
      'expediente_records',
    ]);
    expect(calls[1]!.sql).toMatch(/ORDER BY id FOR UPDATE$/u);
    expect(calls[2]!.sql).toMatch(/ORDER BY id FOR UPDATE$/u);
  });

  it('una referencia que no es UUID no coincide con ninguna fila: no consulta', async () => {
    const { qr, calls } = runnerRecording();
    await assertTitularWritable(
      [
        { type: 'SUBSCRIBER', id: 'CRM-EXTERNO-1' },
        { type: 'CONTRACT', id: '' },
      ],
      qr,
    );

    expect(calls).toEqual([]);
  });
});
