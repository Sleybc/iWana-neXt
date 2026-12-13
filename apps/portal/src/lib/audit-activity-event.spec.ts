import type { AuditLogEntry } from '@/lib/api-client';
import {
  groupActivityByDay,
  resolveAuditEntityHref,
  toActivityEvent,
} from './audit-activity-event';

const BOGOTA = 'America/Bogota';
// Miércoles 9 de diciembre de 2026, 4:05 p. m. en Bogotá (UTC-5).
const NOW = new Date('2026-12-09T21:05:00Z');

function entry(
  id: string,
  createdAt: string,
  overrides: Partial<AuditLogEntry> = {},
): AuditLogEntry {
  return {
    id,
    tenantId: 't-1',
    userId: 'u-1',
    actor: { id: 'u-1', type: 'tenant', displayName: 'Ana Operaciones' },
    action: 'UPDATE',
    entityType: 'Subscriber',
    entityId: 'sub-1',
    oldValue: { clave: 'valor' },
    newValue: null,
    ipAddress: '203.0.113.10',
    userAgent: 'Agente',
    requestId: 'req-1',
    createdAt,
    ...overrides,
  };
}

describe('groupActivityByDay', () => {
  it('agrupa por día de la zona, rotula «Hoy» y «Ayer» y deja la fecha larga sin año', () => {
    const days = groupActivityByDay(
      [
        entry('a', '2026-12-09T20:42:00Z'),
        entry('b', '2026-12-09T14:00:00Z'),
        entry('c', '2026-12-08T15:00:00Z'),
        entry('d', '2026-12-04T15:00:00Z'),
      ],
      NOW,
      BOGOTA,
    );

    expect(days.map((day) => [day.key, day.relativeLabel, day.dateLabel])).toEqual([
      ['2026-12-09', 'Hoy', 'miércoles 9 de diciembre'],
      ['2026-12-08', 'Ayer', 'martes 8 de diciembre'],
      ['2026-12-04', undefined, 'viernes 4 de diciembre'],
    ]);
    expect(days[0]!.events.map((event) => event.id)).toEqual(['a', 'b']);
  });

  it('la medianoche se corta en la zona de la empresa, no en UTC', () => {
    // 02:30 UTC del 10 es todavía el 9 a las 9:30 p. m. en Bogotá.
    const [day] = groupActivityByDay([entry('a', '2026-12-10T02:30:00Z')], NOW, BOGOTA);

    expect(day!.key).toBe('2026-12-09');
    expect(day!.events[0]!.timeLabel).toMatch(/^9:30\s?p\.\s?m\.$/);
  });

  it('un evento de otro año lleva el año', () => {
    const [day] = groupActivityByDay([entry('a', '2025-03-03T15:00:00Z')], NOW, BOGOTA);

    expect(day!.dateLabel).toBe('lunes 3 de marzo de 2025');
  });

  it('descarta una fecha inválida sin romper el resto', () => {
    const days = groupActivityByDay(
      [entry('a', 'no-es-fecha'), entry('b', '2026-12-09T20:42:00Z')],
      NOW,
      BOGOTA,
    );

    expect(days.flatMap((day) => day.events.map((event) => event.id))).toEqual(['b']);
  });
});

describe('toActivityEvent', () => {
  it('solo lleva acción, entidad, actor y hora: nunca valores, IP, agente ni solicitud', () => {
    const event = toActivityEvent(entry('a', '2026-12-09T20:42:00Z'), 'hace 5 minutos');

    expect(event).toMatchObject({
      id: 'a',
      summary: 'Actualización · suscriptor',
      actor: 'Ana Operaciones',
      timeLabel: 'hace 5 minutos',
      href: '/dashboard/crm/subscribers/sub-1',
      hrefLabel: 'ver suscriptor',
    });
    expect(JSON.stringify(event)).not.toMatch(/203\.0\.113|valor|Agente|req-1/);
  });

  it('sin actor identificado lo omite y sin ruta segura no enlaza', () => {
    const event = toActivityEvent(
      entry('a', '2026-12-09T20:42:00Z', { actor: null, entityType: 'User' }),
      'ahora',
    );

    expect(event.actor).toBeUndefined();
    expect(event.href).toBeUndefined();
  });

  it('las consultas a datos personales llevan la marca y las demás acciones no', () => {
    const access = toActivityEvent(
      entry('a', '2026-12-09T20:42:00Z', { action: 'LIST_ACCESS' }),
      'x',
    );
    const update = toActivityEvent(entry('b', '2026-12-09T20:42:00Z'), 'x');

    expect(access.personalData).toBe(true);
    expect(update.personalData).toBeUndefined();
  });
});

describe('resolveAuditEntityHref', () => {
  it('solo da ruta a entidades con ficha y escapa el identificador', () => {
    expect(resolveAuditEntityHref('Expediente', 'a/b')).toBe('/dashboard/crm/expedientes/a%2Fb');
    expect(resolveAuditEntityHref('InventoryItem', 'x')).toBeNull();
    expect(resolveAuditEntityHref('Subscriber', '  ')).toBeNull();
  });
});
