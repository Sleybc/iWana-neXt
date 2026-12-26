import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';

const count: SchemaObject = { type: 'integer', minimum: 0 };
const nullableUuid: SchemaObject = { type: 'string', format: 'uuid', nullable: true };

/** Objeto en el que todas las propiedades son obligatorias. */
const object = (properties: Record<string, SchemaObject>, description?: string): SchemaObject => ({
  type: 'object',
  required: Object.keys(properties),
  properties,
  ...(description ? { description } : {}),
});

const counts = (...names: string[]): Record<string, SchemaObject> =>
  Object.fromEntries(names.map((name) => [name, count]));

/** `GET /wfm/dashboard/summary`, espejo de `WfmDashboardSummary`. */
export const WFM_DASHBOARD_SUMMARY_OPENAPI: SchemaObject = object({
  ...counts(
    'todayCount',
    'overdueCount',
    'upcomingCount',
    'activeCount',
    'enRouteCount',
    'atRiskCount',
  ),
  todayBreakdown: object(
    counts('notStarted', 'enRoute', 'inProgress'),
    'Reparto de todayCount (visitas activas cuya franja toca el día civil de la empresa, aunque empezaran antes); las tres partes lo suman. notStarted: DRAFT, SCHEDULED y RESCHEDULED.',
  ),
  overdueBreakdown: object(
    counts('today', 'previousDays'),
    'Reparto de overdueCount según si la franja terminó hoy (día civil de la empresa) o antes.',
  ),
  upcomingByDay: {
    type: 'array',
    minItems: 7,
    maxItems: 7,
    description:
      'Visitas activas por fecha de inicio, un día civil de la empresa por elemento, de mañana a hoy+7, con ceros. No equivale a upcomingCount.',
    items: object({ date: { type: 'string', format: 'date' }, ...counts('count') }),
  },
  pendingInbox: {
    ...object(
      counts(
        'totalOpen',
        'readyToScheduleCount',
        'needsContextCount',
        'overdueSlaCount',
        'highPriorityOpenCount',
      ),
      'null si la bandeja no se pudo consultar; no equivale a cero pendientes.',
    ),
    nullable: true,
  },
  alerts: {
    type: 'array',
    maxItems: 12,
    description:
      'Atrasadas, borradores próximos y saturación, en ese orden. Borradores tienen 4 cupos y saturación 3; las atrasadas usan el resto y los cupos sin usar pasan a los demás tipos.',
    items: object({
      id: { type: 'string' },
      type: {
        type: 'string',
        enum: ['OVERDUE_EVENT', 'DRAFT_STARTING_SOON', 'HIGH_TECHNICIAN_LOAD'],
      },
      severity: { type: 'string', enum: ['critical', 'warning', 'info'] },
      title: { type: 'string' },
      description: { type: 'string' },
      eventId: nullableUuid,
      assignedUserId: nullableUuid,
      scheduledStartAt: { type: 'string', format: 'date-time', nullable: true },
    }),
  },
  technicianLoad: {
    type: 'array',
    items: object({
      assignedUserId: { type: 'string', format: 'uuid' },
      ...counts('todayCount', 'overdueCount', 'totalScheduledMinutes', 'utilizationPercent'),
      riskLevel: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH'] },
    }),
  },
});
