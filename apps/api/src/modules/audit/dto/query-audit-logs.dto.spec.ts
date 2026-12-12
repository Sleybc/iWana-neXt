import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { QueryAuditLogsDto } from './query-audit-logs.dto';

/** `excludeAccessEvents` del historial de la empresa llega como texto de query string (riesgo 100). */
describe('QueryAuditLogsDto.excludeAccessEvents', () => {
  const build = (query: Record<string, unknown>) => plainToInstance(QueryAuditLogsDto, query);

  it("'true' se convierte en true y valida", async () => {
    const dto = build({ excludeAccessEvents: 'true' });
    expect(dto.excludeAccessEvents).toBe(true);
    expect(await validate(dto)).toHaveLength(0);
  });

  it("'false' se convierte en false y valida", async () => {
    const dto = build({ excludeAccessEvents: 'false' });
    expect(dto.excludeAccessEvents).toBe(false);
    expect(await validate(dto)).toHaveLength(0);
  });

  it('ausente queda en false por defecto', async () => {
    const dto = build({});
    expect(dto.excludeAccessEvents).toBe(false);
    expect(await validate(dto)).toHaveLength(0);
  });

  it('un texto que no es booleano se rechaza', async () => {
    const errors = await validate(build({ excludeAccessEvents: 'yes' }));
    expect(errors.map((e) => e.property)).toEqual(['excludeAccessEvents']);
  });
});
