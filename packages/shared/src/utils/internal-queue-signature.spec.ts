import { canonicalizeSignedQueueMessage } from './internal-queue-signature';

describe('canonicalizeSignedQueueMessage', () => {
  it('no depende del orden de las claves, en ningún nivel', () => {
    const a = canonicalizeSignedQueueMessage('d:v1', '2026-12-03T00:00:00.000Z', {
      b: 1,
      a: { y: [1, { q: 1, p: 2 }], x: null },
    });
    const b = canonicalizeSignedQueueMessage('d:v1', '2026-12-03T00:00:00.000Z', {
      a: { x: null, y: [1, { p: 2, q: 1 }] },
      b: 1,
    });
    expect(a).toBe(b);
  });

  it('el dominio y la fecha de emisión cambian lo firmado', () => {
    const base = canonicalizeSignedQueueMessage('d:v1', '2026-12-03T00:00:00.000Z', { a: 1 });
    expect(
      canonicalizeSignedQueueMessage('otra:v1', '2026-12-03T00:00:00.000Z', { a: 1 }),
    ).not.toBe(base);
    expect(canonicalizeSignedQueueMessage('d:v1', '2026-12-03T00:00:01.000Z', { a: 1 })).not.toBe(
      base,
    );
  });
});
