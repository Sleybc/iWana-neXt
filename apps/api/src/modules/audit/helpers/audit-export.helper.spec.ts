import { BadRequestException } from '@nestjs/common';
import {
  buildAuditCsv,
  buildPlatformAuditCsv,
  resolveAuditExportRange,
  type PlatformAuditCsvRowInput,
} from './audit-export.helper';

const row: PlatformAuditCsvRowInput = {
  // 31 de diciembre a las 21:30 en Colombia.
  createdAt: new Date('2027-01-01T02:30:05.000Z'),
  action: 'UPDATE',
  entityType: 'User',
  entityId: 'e-1',
  actorLabel: 'Ana "Ops"',
  ipAddress: '10.0.0.1',
  requestId: 'req-1',
};

describe('audit-export.helper', () => {
  describe('resolveAuditExportRange', () => {
    it('sin fechas no acota', () => {
      expect(resolveAuditExportRange()).toEqual({ from: null, to: null, toExclusive: false });
    });

    it('una fecha sin hora es el día completo de Colombia', () => {
      expect(resolveAuditExportRange('2026-12-31', '2026-12-31')).toEqual({
        from: new Date('2026-12-31T05:00:00.000Z'),
        to: new Date('2027-01-01T05:00:00.000Z'),
        toExclusive: true,
      });
    });

    it('respeta un instante con zona y lee en Colombia uno sin zona', () => {
      expect(resolveAuditExportRange('2026-01-01T00:00:00.000Z', '2026-06-30T10:00:00')).toEqual({
        from: new Date('2026-01-01T00:00:00.000Z'),
        to: new Date('2026-06-30T15:00:00.000Z'),
        toExclusive: false,
      });
    });

    it.each([
      ['2026-02-02', '2026-02-01'],
      ['2026-02-01T10:00:00Z', '2026-02-01T09:00:00Z'],
    ])('rechaza el inicio %s posterior al fin %s', (from, to) => {
      expect(() => resolveAuditExportRange(from, to)).toThrow(
        'La fecha inicial no puede ser posterior a la final.',
      );
    });

    it.each(['2026-02-30', '2026-13-01', '2026-W05'])('rechaza la fecha %s', (value) => {
      expect(() => resolveAuditExportRange(value)).toThrow(BadRequestException);
    });
  });

  describe('buildAuditCsv (empresa)', () => {
    it('BOM, hora de Colombia, nombres legibles y sin IP ni aviso', () => {
      const [header, line, ...rest] = buildAuditCsv([row]).split('\r\n');

      expect(header).toBe(
        '\uFEFF"Fecha","Acción","Entidad","ID de entidad","Actor","ID de solicitud"',
      );
      expect(line).toBe(
        '"31/12/2026, 21:30:05","Actualización","Usuario","e-1","Ana ""Ops""","req-1"',
      );
      expect(rest).toEqual([]);
    });

    it('un código sin nombre no sale crudo', () => {
      const csv = buildAuditCsv([{ ...row, action: 'NEW_CODE', entityType: 'NewThing' }]);

      expect(csv).toContain('"Cambio registrado","Otro registro"');
      expect(csv).not.toMatch(/NEW_CODE|NewThing/);
    });
  });

  describe('buildPlatformAuditCsv', () => {
    it('conserva columnas, códigos, fecha UTC e IP', () => {
      const [header, line] = buildPlatformAuditCsv([row]).split('\r\n');

      expect(header).toBe(
        '"Fecha","Acción","Entidad","ID de entidad","Actor","IP","ID de solicitud"',
      );
      expect(line).toBe(
        '"2027-01-01T02:30:05.000Z","UPDATE","User","e-1","Ana ""Ops""","10.0.0.1","req-1"',
      );
    });

    it('mantiene la fila de aviso cuando se trunca', () => {
      expect(buildPlatformAuditCsv([], { truncated: true })).toMatch(
        /^"Export limitado a 5000 registros"/,
      );
    });
  });

  describe.each([
    ['empresa', buildAuditCsv],
    ['plataforma', buildPlatformAuditCsv],
  ])('fórmulas en el archivo de %s', (_name, build) => {
    it.each(['=1+1', '+1', '-1', '@SUM(A1)', '  =cmd', '\ttab', '\rcr'])(
      'neutraliza %j',
      (value) => {
        expect(build([{ ...row, actorLabel: value }])).toContain(`"'${value}"`);
      },
    );
  });
});
