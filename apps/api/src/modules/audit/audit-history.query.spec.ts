import { BadRequestException } from '@nestjs/common';
import { createGlobalValidationPipe } from '../../common/pipes/global-validation.pipe';
import { resolveAuditHistoryRange } from './audit-history.query';
import {
  AuditLogsSummaryQueryDto,
  ListAuditLogsDto,
  ListPlatformAuditLogsDto,
  PlatformAuditLogsSummaryQueryDto,
} from './dto/audit-history.dto';

describe('resolveAuditHistoryRange', () => {
  const now = new Date('2026-12-24T12:00:00.000Z');
  const iso = (range: ReturnType<typeof resolveAuditHistoryRange>) => [
    range.previousFrom?.toISOString() ?? null,
    range.from?.toISOString() ?? null,
    range.to.toISOString(),
  ];

  it.each([
    [undefined, '2026-12-22T12:00:00.000Z', '2026-12-23T12:00:00.000Z'],
    ['24h' as const, '2026-12-22T12:00:00.000Z', '2026-12-23T12:00:00.000Z'],
    ['7d' as const, '2026-12-10T12:00:00.000Z', '2026-12-17T12:00:00.000Z'],
  ])('ventana %s', (window, previousFrom, from) => {
    const range = resolveAuditHistoryRange(window ? { window } : {}, now);
    expect(iso(range)).toEqual([previousFrom, from, now.toISOString()]);
  });

  it('las fechas mandan sobre la ventana y conservan la hora', () => {
    const range = resolveAuditHistoryRange(
      { window: '7d', fromDate: '2026-12-20T10:30:00.500Z', toDate: '2026-12-20T11:30:00.500Z' },
      now,
    );
    expect(iso(range)).toEqual([
      '2026-12-20T09:30:00.500Z',
      '2026-12-20T10:30:00.500Z',
      '2026-12-20T11:30:00.500Z',
    ]);
  });

  it('solo con inicio llega hasta ahora; solo con fin no hay periodo anterior', () => {
    expect(iso(resolveAuditHistoryRange({ fromDate: '2026-12-24T11:00:00.000Z' }, now))).toEqual([
      '2026-12-24T10:00:00.000Z',
      '2026-12-24T11:00:00.000Z',
      now.toISOString(),
    ]);
    expect(iso(resolveAuditHistoryRange({ toDate: '2026-12-01T00:00:00.000Z' }, now))).toEqual([
      null,
      null,
      '2026-12-01T00:00:00.000Z',
    ]);
  });

  it.each([
    { fromDate: '2026-12-25T00:00:00.000Z' },
    { fromDate: '2026-12-02T00:00:00.000Z', toDate: '2026-12-01T00:00:00.000Z' },
    { fromDate: '2026-W10' },
  ])('rechaza el rango %o', (query) => {
    expect(() => resolveAuditHistoryRange(query, now)).toThrow(BadRequestException);
  });
});

describe('query del historial con el pipe global', () => {
  const pipe = createGlobalValidationPipe();
  const parse = (metatype: new () => object, value: object) =>
    pipe.transform(value, { type: 'query', metatype });

  it.each([ListAuditLogsDto, ListPlatformAuditLogsDto])(
    '%p admite group, part y fechas con hora',
    async (dto) => {
      const query = {
        group: 'security',
        part: 'twoStep',
        fromDate: '2026-12-20T10:30:00.500Z',
        toDate: '2026-12-20T11:30:00.500Z',
      };
      await expect(parse(dto, query)).resolves.toMatchObject(query);
      await expect(parse(dto, { group: 'nope' })).rejects.toThrow(BadRequestException);
      await expect(parse(dto, { part: 'nope' })).rejects.toThrow(BadRequestException);
    },
  );

  it.each([AuditLogsSummaryQueryDto, PlatformAuditLogsSummaryQueryDto])(
    '%p admite window y los filtros, y rechaza group, part, cursor y limit',
    async (dto) => {
      await expect(
        parse(dto, { window: '7d', entityType: 'User', excludeAccessEvents: 'false' }),
      ).resolves.toMatchObject({ window: '7d', excludeAccessEvents: false });
      for (const extra of [
        { group: 'access' },
        { part: 'critical' },
        { cursor: 'x' },
        { limit: '5' },
        { window: '30d' },
      ]) {
        await expect(parse(dto, extra)).rejects.toThrow(BadRequestException);
      }
    },
  );
});
