import { PqrCun2230000000223 } from './223_pqr_cun';

function capture(emittedCun = 0) {
  const sql: string[] = [];
  const queryRunner = {
    query: jest.fn(async (q: string) => {
      sql.push(q);
      if (q.includes('information_schema.columns')) return [{ '?column?': 1 }];
      if (q.includes('COUNT(*)')) return [{ total: emittedCun }];
      return [];
    }),
  };
  return { sql, queryRunner };
}

describe('Migración 223 — CUN de la PQR', () => {
  it('up crea columnas, índices únicos parciales y el contador por año', async () => {
    const { sql, queryRunner } = capture();
    await new PqrCun2230000000223().up(queryRunner as never);
    const all = sql.join('\n');
    expect(all).toMatch(/ADD COLUMN IF NOT EXISTS pqr_cun varchar\(16\) NULL/u);
    expect(all).toMatch(/uq_support_tickets_tenant_pqr_cun[\s\S]*WHERE pqr_cun IS NOT NULL/u);
    expect(all).toMatch(
      /uq_support_tickets_tenant_pqr_cun_seq[\s\S]*\(tenant_id, pqr_cun_year, pqr_cun_seq\)/u,
    );
    expect(all).toMatch(/CREATE TABLE IF NOT EXISTS pqr_cun_counters/u);
    expect(all).toMatch(/PRIMARY KEY \(tenant_id, year\)/u);
    expect(all).toMatch(
      /ix_support_tickets_pqr_cun_pending\s+ON support_tickets \(tenant_id\) WHERE pqr_cun IS NULL AND pqr_cun_seq IS NOT NULL/u,
    );
  });

  it('up reserva CUN a las PQR existentes por orden de creación en el año de Bogotá (G0-4)', async () => {
    const { sql, queryRunner } = capture();
    await new PqrCun2230000000223().up(queryRunner as never);
    const all = sql.join('\n');
    expect(all).toMatch(/ROW_NUMBER\(\) OVER[\s\S]*ORDER BY created_at, id/u);
    expect(all).toMatch(/AT TIME ZONE 'America\/Bogota'/u);
    expect(all).toMatch(/type::text = 'PQR'/u);
    expect(all).toMatch(/INSERT INTO pqr_cun_counters[\s\S]*MAX\(pqr_cun_seq\)/u);
  });

  it('down retira todo lo que creó up', async () => {
    const { sql, queryRunner } = capture();
    await new PqrCun2230000000223().down(queryRunner as never);
    const all = sql.join('\n');
    expect(all).toMatch(/DROP TABLE IF EXISTS pqr_cun_counters/u);
    expect(all).toMatch(/DROP INDEX IF EXISTS uq_support_tickets_tenant_pqr_cun_seq/u);
    expect(all).toMatch(/DROP INDEX IF EXISTS ix_support_tickets_pqr_cun_pending/u);
    expect(all).toMatch(/DROP INDEX IF EXISTS uq_support_tickets_tenant_pqr_cun\b/u);
    expect(all).toMatch(/DROP COLUMN IF EXISTS pqr_cun_seq/u);
    expect(all).toMatch(/DROP COLUMN IF EXISTS pqr_cun_year/u);
    expect(all).toMatch(/DROP COLUMN IF EXISTS pqr_cun\b/u);
  });

  describe('guarda de down con CUN emitidos', () => {
    const previous = process.env['IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN'];
    afterEach(() => {
      if (previous === undefined) delete process.env['IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN'];
      else process.env['IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN'] = previous;
    });

    it('aborta sin tocar nada si hay CUN emitidos', async () => {
      delete process.env['IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN'];
      const { sql, queryRunner } = capture(3);
      await expect(new PqrCun2230000000223().down(queryRunner as never)).rejects.toThrow(
        /bloqueado: 3 PQR con CUN emitido/u,
      );
      expect(sql.join('\n')).not.toMatch(/DROP/u);
    });

    it('baja con CUN emitidos solo con la declaración explícita', async () => {
      process.env['IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN'] = 'true';
      const { sql, queryRunner } = capture(3);
      await new PqrCun2230000000223().down(queryRunner as never);
      expect(sql.join('\n')).toMatch(/DROP COLUMN IF EXISTS pqr_cun\b/u);
    });
  });
});
