import { AccessPermissionKey, ScheduleEventStatus, UserRole, WfmWorkType } from '@iwana/shared';
import type { SubscriberUpcomingVisitItem } from '@iwana/shared';
import { PERMISSIONS_KEY } from '../../access-control/decorators/permissions.decorator';
import { categoryKeys } from '../../access-control/tests/category-keys';
import { WfmSubscriberVisitsController } from '../wfm-subscriber-visits.controller';
import {
  buildOrigin,
  sortUpcomingVisits,
  SubscriberUpcomingVisitsService,
} from './subscriber-upcoming-visits.service';

const item = (key: string, scheduledAt: string | null, createdAt: string) =>
  ({
    key,
    kind: 'EVENT',
    id: key,
    visitRequestId: null,
    scheduleEventId: null,
    status: ScheduleEventStatus.DRAFT,
    workType: WfmWorkType.SUPPORT,
    scheduledAt,
    requestedWindowStartAt: null,
    address: null,
    origin: buildOrigin(null, null, null, new Map()),
    createdAt,
  }) as SubscriberUpcomingVisitItem;

describe('SubscriberUpcomingVisitsService (unidad)', () => {
  it('origen: ticket > oportunidad > contrato > ninguno; número solo si el ticket es del suscriptor', () => {
    const numbers = new Map([['t-1', 'TCK-1']]);
    expect(buildOrigin('t-1', 'e-1', 'c-1', numbers)).toEqual({
      type: 'TICKET',
      ticketId: 't-1',
      ticketNumber: 'TCK-1',
      expedienteId: 'e-1',
      contractId: 'c-1',
    });
    expect(buildOrigin('t-x', null, null, numbers).ticketNumber).toBeNull();
    expect(buildOrigin(null, 'e-1', 'c-1', numbers).type).toBe('OPPORTUNITY');
    expect(buildOrigin(null, null, 'c-1', numbers).type).toBe('CONTRACT');
    expect(buildOrigin('', null, null, numbers)).toMatchObject({ type: 'NONE', ticketId: null });
  });

  it('ordena por agendar primero (recientes antes) y luego por fecha ascendente', () => {
    const sorted = sortUpcomingVisits([
      item('b', '2099-01-02T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
      item('old', null, '2026-01-01T00:00:00.000Z'),
      item('a', '2099-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
      item('new', null, '2026-02-01T00:00:00.000Z'),
    ]);
    expect(sorted.map((entry) => entry.key)).toEqual(['new', 'old', 'a', 'b']);
  });

  // CA-15 y ADR-120 ola 8 (D-1): el servicio ya no decide por categoría; TECHNICIAN y CONTRACTOR
  // quedan fuera en la ruta porque su plantilla no trae `wfm.dispatch.read` (antes en la spec
  // PostgreSQL, que no necesitaba base para esto).
  it.each([UserRole.TECHNICIAN, UserRole.CONTRACTOR])(
    'CA-15: rechaza %s en la ruta por permiso, antes de consultar puertos o base',
    (role) => {
      expect(
        Reflect.getMetadata(
          PERMISSIONS_KEY,
          WfmSubscriberVisitsController.prototype.listUpcomingVisits,
        ),
      ).toEqual([AccessPermissionKey.WFM_DISPATCH_READ]);
      expect(categoryKeys(role).has(AccessPermissionKey.WFM_DISPATCH_READ)).toBe(false);
    },
  );
});
