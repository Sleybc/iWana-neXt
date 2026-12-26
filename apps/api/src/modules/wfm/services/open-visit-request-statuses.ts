import { VisitRequestStatus } from '@iwana/shared';

/**
 * Solicitudes «por agendar»: la cifra `pendingInbox.totalOpen` del tablero y el listado
 * `scope=open` al que enlaza. Un solo predicado para que no se separen.
 */
export const OPEN_VISIT_REQUEST_STATUSES: readonly VisitRequestStatus[] = [
  VisitRequestStatus.PENDING,
  VisitRequestStatus.NEEDS_CONTEXT,
  VisitRequestStatus.READY_TO_SCHEDULE,
];
