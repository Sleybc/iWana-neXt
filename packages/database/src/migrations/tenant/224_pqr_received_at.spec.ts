import { PqrReceivedAt2240000000224 } from './224_pqr_received_at';

function capture(manualReceivedAt = 0) {
  const sql: string[] = [];
  const queryRunner = {
    query: jest.fn(async (q: string) => {
      sql.push(q);
      if (q.includes('information_schema.columns')) return [{ '?column?': 1 }];
      if (q.includes('COUNT(*)')) return [{ total: manualReceivedAt }];
      return [];
    }),
  };
  return { sql, queryRunner };
}

describe('Migración 224 — fecha de presentación de la PQR', () => {
  it('up añade pqr_received_at y rellena las PQR existentes', async () => {
    const { sql, queryRunner } = capture();
    await new PqrReceivedAt2240000000224().up(queryRunner as never);
    const all = sql.join('\n');
    expect(all).toMatch(/ADD COLUMN IF NOT EXISTS pqr_received_at timestamptz NULL/u);
    expect(all).toMatch(/SET pqr_received_at = created_at[\s\S]*type::text = 'PQR'/u);
    expect(all).toMatch(/SET sla_resolve_by_at = p\.deadline_at[\s\S]*INITIAL_RESPONSE/u);
  });

  it('down devuelve las PQR a sla_resolve_by_at nulo y retira la columna', async () => {
    const { sql, queryRunner } = capture();
    await new PqrReceivedAt2240000000224().down(queryRunner as never);
    const all = sql.join('\n');
    expect(all).toMatch(/SET sla_resolve_by_at = NULL[\s\S]*type::text = 'PQR'/u);
    expect(all).toMatch(/DROP COLUMN IF EXISTS pqr_received_at/u);
  });

  describe('guarda de down con fechas de presentación propias', () => {
    const previous = process.env['IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN'];
    afterEach(() => {
      if (previous === undefined) delete process.env['IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN'];
      else process.env['IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN'] = previous;
    });

    it('aborta sin tocar nada si alguna PQR tiene fecha distinta de su registro', async () => {
      delete process.env['IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN'];
      const { sql, queryRunner } = capture(2);
      await expect(new PqrReceivedAt2240000000224().down(queryRunner as never)).rejects.toThrow(
        /bloqueado: 2 PQR con fecha de presentación/u,
      );
      expect(sql.join('\n')).not.toMatch(/DROP|UPDATE/u);
    });

    it('baja con esas fechas solo con la declaración explícita', async () => {
      process.env['IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN'] = 'true';
      const { sql, queryRunner } = capture(2);
      await new PqrReceivedAt2240000000224().down(queryRunner as never);
      expect(sql.join('\n')).toMatch(/DROP COLUMN IF EXISTS pqr_received_at/u);
    });
  });
});
