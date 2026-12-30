/**
 * Mocks y datos sintéticos de Programación (WFM) para las pruebas E2E del portal con HTTP simulado:
 * la agenda, las visitas pendientes, la verificación de CRM, el alta de tarea y evento y «Reagendar visita»
 * (contrato `reschedule-visit.ts`). Los comparten `portal-wfm-scheduling.spec.ts`,
 * `portal-tarea-visita-paginas.spec.ts` y `portal-reagendar-visita.spec.ts`. Sin PII.
 */
import { createRequire } from 'node:module';
import { expect } from '@playwright/test';
import { WFM_ADMIN_PERMISSIONS, WFM_TECHNICIAN_PERMISSIONS } from './effective-permissions';
import { seedPortalSession as seedPortalSessionByCookie } from './portal-session';
import { companyDay, companyInstantAt } from './company-time';

// Esquema Zod congelado del contrato, leído de su fuente: `@iwana/shared` no se resuelve en runtime
// desde e2e/ (mismo recurso que portal-dashboard-empresa.spec.ts).
const requireContract = createRequire(import.meta.url);
const { RescheduleVisitRequestSchema } = requireContract(
  '../../../packages/shared/src/contracts/operations/reschedule-visit',
) as typeof import('../../../packages/shared/src/contracts/operations/reschedule-visit');

export const MOCK_TENANT_SLUG = 'tenant-wfm-demo';

/**
 * Aserción de cabecera de tenant, portada de
 * portal-settings-federated-shell.spec.ts:105-114: el cliente siempre
 * transporta el slug resuelto en X-Tenant-Slug.
 */
export async function assertTenantHeader(route: import('@playwright/test').Route) {
  const headers = await route.request().allHeaders();
  expect(headers['x-tenant-slug']).toBe(MOCK_TENANT_SLUG);
}
export const TECHNICIAN_ID = '11111111-1111-4111-8111-111111111111';
export const CRM_EXPEDIENTE_ID = 'fcda817a-6340-4b83-bdd3-8bb4caa6cae9';
export const CRM_INSTALLATION_TICKET_ID = 'ticket-install-001';
export const CRM_EXPEDIENTE_NAME = 'Empresa Demo SAS';
export const PENDING_VISIT_DISPLAY_NAME = 'Cliente GPON Norte';
export const PENDING_VISIT_TITLE = 'Instalación GPON barrio norte';
export const MOCK_EVENT_TITLE = 'Instalacion inicial de fibra';
// §3.41.2 (EventBlock): el nombre accesible del bloque es «HH:mm a HH:mm, título, técnico, estado, tipo».
export const MOCK_EVENT_BLOCK_NAME = new RegExp(
  `^\\d\\d:\\d\\d a \\d\\d:\\d\\d, ${MOCK_EVENT_TITLE},`,
);

// Las horas de los mocks son las de la EMPRESA (Bogotá), no las de la máquina ni las del navegador.
export function buildIsoAt(dayOffset: number, hour: number, minute = 0): string {
  return companyInstantAt(dayOffset, hour, minute);
}

export function buildDateInput(dayOffset: number): string {
  return companyDay(dayOffset);
}

export function buildPageListMeta(total: number, page = 1, limit = 100) {
  return {
    nextCursor: null,
    total,
    totalIsEstimate: false,
    page,
    limit,
    totalPages: limit > 0 ? Math.max(1, Math.ceil(total / limit)) : 0,
    hasMore: false,
    mode: 'page' as const,
    capabilities: { randomAccess: true, sortableFields: [] as string[] },
    sort: null,
  };
}

export function buildListResponse<T>(data: T[], page = 1, limit = 100) {
  return {
    data,
    meta: buildPageListMeta(data.length, page, limit),
  };
}

export function buildCrmInstallationExpediente() {
  return {
    id: CRM_EXPEDIENTE_ID,
    tenantId: 'tenant-wfm-001',
    status: 'LISTO_PARA_INSTALACION',
    previousStatus: 'EN_COTIZACION',
    assignedTo: 'admin-001',
    dataConsentRevoked: false,
    statusChangedAt: buildIsoAt(-1, 8),
    discardReason: null,
    fullName: CRM_EXPEDIENTE_NAME,
    documentType: 'NIT',
    documentNumberEncrypted: 'enc-documento-demo',
    personType: 'PERSONA_JURIDICA',
    firstName: null,
    lastName: null,
    primaryContactName: 'Laura Pérez',
    primaryContactRole: 'Administración',
    documentNumber: '900123456',
    phonePrimaryEncrypted: 'enc-telefono-demo',
    phoneSecondaryEncrypted: null,
    emailPrimaryEncrypted: null,
    acquisitionChannel: 'REFERRAL',
    sourceDetail: 'Aliado estratégico',
    source: 'Manual',
    address: 'Calle 10 # 20-30',
    municipality: 'Bogotá',
    department: 'Cundinamarca',
    interestedPlanId: 'plan-500',
    additionalProductIds: ['prod-router'],
    completenessCommercial: 90,
    completenessLegal: 80,
    completenessTechnical: 85,
    completenessOperational: 80,
    completenessOverall: 82,
    pipelineProgress: 82,
    latitude: '4.7110',
    longitude: '-74.0721',
    technicalObservations: 'Coordinar instalación en horario AM.',
    specialAccessNotes: 'Portería 24 horas.',
    createdAt: buildIsoAt(-10, 10),
    updatedAt: buildIsoAt(-1, 11),
  };
}

export function buildToken(
  role: 'ADMIN' | 'TECHNICIAN',
  sub: string,
  expiresAtSeconds = Math.floor(Date.now() / 1000) + 900,
): string {
  return (
    'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.' +
    btoa(
      JSON.stringify({
        sub,
        email: `hash-${role.toLowerCase()}`,
        role,
        tenantId: 'tenant-wfm-001',
        schemaName: 'tenant_wfm_001',
        jti: `jti-${role.toLowerCase()}`,
        type: 'tenant',
        exp: expiresAtSeconds,
      }),
    ) +
    '.fakesig'
  );
}

export type MockScheduleEvent = {
  id: string;
  tenantId: string;
  workOrderId: string | null;
  /** Orden de ejecución vinculada (MOD11); su estado sale de la opción `executionOrders`. */
  executionOrderId?: string | null;
  type: 'INSTALLATION' | 'TECHNICAL_VISIT';
  status:
    | 'DRAFT'
    | 'SCHEDULED'
    | 'EN_ROUTE'
    | 'IN_PROGRESS'
    | 'COMPLETED'
    | 'CANCELLED'
    | 'RESCHEDULED'
    | 'EXPIRED'
    | 'NO_SHOW';
  title: string;
  description: string | null;
  scheduledStartAt: string;
  scheduledEndAt: string;
  assignedUserId: string;
  assignedTeamId: string | null;
  address: string | null;
  municipality: string | null;
  latitude: string | null;
  longitude: string | null;
  expedienteId: string | null;
  subscriberId: string | null;
  ticketId: string | null;
  contractId: string | null;
  createdBy: string;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};

export type MockWorkOrder = {
  id: string;
  tenantId: string;
  code: string;
  type: 'INSTALLATION' | 'TECHNICAL_VISIT';
  status: 'OPEN' | 'ASSIGNED' | 'IN_PROGRESS' | 'DONE' | 'CANCELLED';
  priority: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
  assignedUserId: string;
  scheduledEventId: string | null;
  sourceContext: 'MANUAL' | 'CRM' | 'ASSURANCE' | 'PROVISIONING';
  sourceRef: string | null;
  summary: string;
  notes: string | null;
  createdBy: string;
  closedBy: string | null;
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};
export type MockVisitRequest = {
  id: string;
  tenantId: string;
  status:
    | 'PENDING'
    | 'NEEDS_CONTEXT'
    | 'READY_TO_SCHEDULE'
    | 'SCHEDULED'
    | 'CANCELLED'
    | 'REJECTED'
    | 'EXPIRED';
  originContext: 'MANUAL' | 'CRM' | 'ASSURANCE' | 'PROVISIONING';
  originRef: string | null;
  originLabel: string | null;
  workType: 'INSTALLATION' | 'TECHNICAL_VISIT' | 'SUPPORT';
  priority: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
  title: string;
  description: string | null;
  customerDisplayName?: string | null;
  requestedWindowStartAt: string | null;
  requestedWindowEndAt: string | null;
  slaDueAt: string | null;
  address: string | null;
  municipality: string | null;
  sector: string | null;
  latitude: number | null;
  longitude: number | null;
  expedienteId: string | null;
  subscriberId: string | null;
  ticketId: string | null;
  contractId: string | null;
  scheduleEventId: string | null;
  workOrderId: string | null;
  requestedByUserId: string;
  scheduledByUserId: string | null;
  scheduledAt: string | null;
  cancelledAt: string | null;
  cancelledByUserId: string | null;
  cancelReason: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};

export function buildTechnicianUser() {
  return {
    id: TECHNICIAN_ID,
    email: 'tecnico@wfm.local',
    role: 'TECHNICIAN',
    status: 'ACTIVE',
    tenantId: 'tenant-wfm-001',
    mfaEnabled: true,
    mfaRequired: false,
    emailVerified: true,
    passwordResetRequired: false,
    lastLoginAt: null,
    createdAt: '2026-05-01T00:00:00.000Z',
    updatedAt: '2026-05-01T00:00:00.000Z',
    deletedAt: null,
    firstName: 'Luisa',
    lastName: 'Campos',
    phone: null,
    jobTitle: 'Técnica de campo',
    documentType: null,
    documentNumber: null,
    avatarUrl: null,
  };
}

export function buildWorkOrder(eventId: string): MockWorkOrder {
  return {
    id: 'wo-001',
    tenantId: 'tenant-wfm-001',
    code: 'WO-20260506-001',
    type: 'INSTALLATION',
    status: 'OPEN',
    priority: 'NORMAL',
    assignedUserId: TECHNICIAN_ID,
    scheduledEventId: eventId,
    sourceContext: 'MANUAL',
    sourceRef: null,
    summary: 'Instalacion inicial de fibra',
    notes: 'Llevar equipo ONU.',
    createdBy: 'admin-001',
    closedBy: null,
    closedAt: null,
    createdAt: buildIsoAt(0, 12),
    updatedAt: buildIsoAt(0, 12),
    deletedAt: null,
  };
}

export function buildInitialEvent(): MockScheduleEvent {
  return {
    id: 'evt-001',
    tenantId: 'tenant-wfm-001',
    workOrderId: 'wo-001',
    type: 'INSTALLATION',
    status: 'SCHEDULED',
    title: 'Instalacion inicial de fibra',
    description: 'Cliente listo para visita.',
    scheduledStartAt: buildIsoAt(1, 8),
    scheduledEndAt: buildIsoAt(1, 10),
    assignedUserId: TECHNICIAN_ID,
    assignedTeamId: null,
    address: 'Cra 10 # 10 - 10',
    municipality: 'Bogotá',
    latitude: null,
    longitude: null,
    expedienteId: null,
    subscriberId: null,
    ticketId: 'TK-001',
    contractId: null,
    createdBy: 'admin-001',
    updatedBy: 'admin-001',
    createdAt: buildIsoAt(0, 12),
    updatedAt: buildIsoAt(0, 12),
    deletedAt: null,
  };
}

export function buildHighDensityEvent(index: number): MockScheduleEvent {
  const startHour = 6 + (index % 12);
  const routeNumber = index + 1;

  return {
    id: `evt-hd-${String(routeNumber).padStart(3, '0')}`,
    tenantId: 'tenant-wfm-001',
    workOrderId: null,
    type: 'INSTALLATION',
    status: 'SCHEDULED',
    title: `Instalación GPON ruta ${routeNumber}`,
    description: `Tarea adicional ${routeNumber} para validar lectura de alto volumen.`,
    scheduledStartAt: buildIsoAt(1, startHour),
    scheduledEndAt: buildIsoAt(1, startHour + 1),
    assignedUserId: TECHNICIAN_ID,
    assignedTeamId: null,
    address: `Cra ${routeNumber} # 10 - 10`,
    municipality: 'Bogotá',
    latitude: null,
    longitude: null,
    expedienteId: null,
    subscriberId: null,
    ticketId: `TK-HD-${String(routeNumber).padStart(3, '0')}`,
    contractId: null,
    createdBy: 'admin-001',
    updatedBy: 'admin-001',
    createdAt: buildIsoAt(0, 12),
    updatedAt: buildIsoAt(0, 12),
    deletedAt: null,
  };
}

export function buildPendingVisitRequest(): MockVisitRequest {
  return {
    id: 'vr-001',
    tenantId: 'tenant-wfm-001',
    status: 'READY_TO_SCHEDULE',
    originContext: 'CRM',
    originRef: CRM_EXPEDIENTE_ID,
    originLabel: 'Oportunidad EXP-CRM-001',
    workType: 'INSTALLATION',
    priority: 'HIGH',
    title: 'Instalación GPON barrio norte',
    description: 'Cliente listo para ventana PM.',
    customerDisplayName: 'Cliente GPON Norte',
    requestedWindowStartAt: buildIsoAt(1, 13),
    requestedWindowEndAt: buildIsoAt(1, 18),
    slaDueAt: buildIsoAt(2, 23, 59),
    address: 'Cra 10 # 10 - 10',
    municipality: 'Bogotá',
    sector: 'Chapinero',
    latitude: null,
    longitude: null,
    expedienteId: CRM_EXPEDIENTE_ID,
    subscriberId: null,
    ticketId: CRM_INSTALLATION_TICKET_ID,
    contractId: null,
    scheduleEventId: null,
    workOrderId: null,
    requestedByUserId: 'admin-001',
    scheduledByUserId: null,
    scheduledAt: null,
    cancelledAt: null,
    cancelledByUserId: null,
    cancelReason: null,
    createdAt: buildIsoAt(-1, 9),
    updatedAt: buildIsoAt(-1, 9),
    deletedAt: null,
  };
}

export async function seedPortalSession(
  page: import('@playwright/test').Page,
  role: 'ADMIN' | 'TECHNICIAN',
  sub: string,
  expiresAtSeconds?: number,
) {
  await seedPortalSessionByCookie(page, {
    token: buildToken(role, sub, expiresAtSeconds),
    tenantSlug: MOCK_TENANT_SLUG,
  });
}

/** Entrada del historial de reagendamientos (`GET /wfm/events/:id/reschedules`). */
export interface MockRescheduleLog {
  id: string;
  changedAt: string;
  changedBy: string;
  fromStartAt: string;
  fromEndAt: string;
  toStartAt: string;
  toEndAt: string;
  reason: string;
  fromAssignedUserId: string | null;
  toAssignedUserId: string | null;
}

/** Lo que el servidor simulado recibió en `POST /wfm/events/:id/reschedule`. */
export interface MockRescheduleRequest {
  eventId: string;
  body: Record<string, unknown>;
}

/** Respuesta forzada de `POST /wfm/events/:id/reschedule`; sin ella se guarda y responde la visita. */
export type MockRescheduleOutcome =
  | {
      reject: {
        status: number;
        code: string;
        message?: string;
        details?: Record<string, unknown>;
      };
    }
  /** Aplica el cambio y corta la conexión sin responder: el cliente no sabe si se guardó. */
  | { dropConnection: true };

export interface MockExecutionOrder {
  status: string;
  annulled?: boolean;
}

export async function setupSchedulingMocks(
  page: import('@playwright/test').Page,
  role: 'ADMIN' | 'TECHNICIAN',
  options?: {
    enableCrmInstallationFlow?: boolean;
    extraScheduledEvents?: number;
    pendingVisitWithoutRequestedWindow?: boolean;
    /** Zona de la empresa que devuelve `GET /wfm/agenda-settings` (por defecto, Bogotá). */
    agendaTimeZone?: string;
    /** Cantidad de lecturas iniciales de la zona que responden 503 antes de responder bien. */
    agendaSettingsFailures?: number;
    /** Instantes (ISO) del evento inicial, para fijarlo a una hora de la empresa. */
    initialEventWindow?: { startAt: string; endAt: string };
    /** Ventana operativa por fecha local (B6b); sin ella, abierta de 08:00 a 18:00 todos los días. */
    operatingWindowByDate?: (dateLocal: string) => {
      status: 'OPEN' | 'CLOSED';
      source: 'SITE_HOURS' | 'COMPANY_HOURS' | 'HOLIDAY_BLACKOUT';
      startTime: string | null;
      endTime: string | null;
      reason: string | null;
    };
    /** Claves efectivas del ADMIN; sin `wfm.planning.read` la ventana operativa responde 403 (B6b). */
    effectivePermissions?: readonly string[];
    /** Avisa de cada lectura de la ventana operativa (fecha local y estado HTTP respondido). */
    onOperatingWindowRequest?: (dateLocal: string, status: number) => void;
    /** Cierres y festivos de la empresa (fecha → nombre) que sirve `GET /wfm/calendar-closures`, recortados al rango pedido. */
    calendarClosures?: Readonly<Record<string, string>>;
    /** Estado HTTP con el que responde la lectura de cierres, para simular su fallo; sin él, 200 (403 sin `wfm.schedule.read`). */
    calendarClosuresStatus?: number;
    /** Avisa de cada lectura de cierres: rango, sede pedida y estado HTTP respondido. */
    onCalendarClosuresRequest?: (
      query: { from: string; to: string; organizationSiteId: string | null },
      status: number,
    ) => void;
    /** Solicitudes de visita además de la inicial. */
    extraVisitRequests?: readonly MockVisitRequest[];
    /** Eventos extra ya construidos (B6b: estados, duraciones y horas a elegir). */
    extraEvents?: readonly MockScheduleEvent[];
    /** Técnicos adicionales además de Luisa Campos (B6b: Agenda con varios carriles). */
    extraTechnicians?: ReadonlyArray<{ id: string; firstName: string; lastName: string }>;
    /** Reagendar: respuesta forzada por intento (1 es el primero de esa visita); `undefined` guarda. */
    rescheduleOutcome?: (call: {
      eventId: string;
      attempt: number;
      body: Record<string, unknown>;
    }) => MockRescheduleOutcome | undefined;
    /** Reagendar: historial inicial por visita, de la entrada más reciente a la más antigua. */
    rescheduleHistory?: Readonly<Record<string, readonly MockRescheduleLog[]>>;
    /** Cuántas lecturas del historial responden 500 antes de responder bien. */
    rescheduleHistoryFailures?: number;
    /** Órdenes de ejecución que sirve `GET /tasks/execution-orders/:id`, por id. */
    executionOrders?: Readonly<Record<string, MockExecutionOrder>>;
    /** Retraso (ms) de la lectura de la ventana operativa: deja ver «Revisando el horario…». */
    operatingWindowDelayMs?: number;
    /** Estado HTTP forzado de la lectura de la ventana operativa, para simular su fallo. */
    operatingWindowStatus?: number;
    /** «Ahora» de la empresa (ISO) para las marcas que escribe el servidor simulado. */
    serverNow?: string;
  },
) {
  const rescheduleRequests: MockRescheduleRequest[] = [];
  /** `METHOD /ruta` de cada petición que no es una lectura: prueba que no salió nada más (p. ej. avisos). */
  const writes: string[] = [];
  const rescheduleLogs: Record<string, MockRescheduleLog[]> = Object.fromEntries(
    Object.entries(options?.rescheduleHistory ?? {}).map(([id, items]) => [id, [...items]]),
  );
  let remainingHistoryFailures = options?.rescheduleHistoryFailures ?? 0;
  let versionCounter = 0;
  const technician = buildTechnicianUser();
  const technicians = [
    technician,
    ...(options?.extraTechnicians ?? []).map((extra) => ({ ...technician, ...extra })),
  ];
  let remainingAgendaSettingsFailures = options?.agendaSettingsFailures ?? 0;
  const initialEvent = buildInitialEvent();
  if (options?.initialEventWindow) {
    initialEvent.scheduledStartAt = options.initialEventWindow.startAt;
    initialEvent.scheduledEndAt = options.initialEventWindow.endAt;
  }
  const events: MockScheduleEvent[] = [
    initialEvent,
    ...Array.from({ length: options?.extraScheduledEvents ?? 0 }, (_, index) =>
      buildHighDensityEvent(index),
    ),
    ...(options?.extraEvents ?? []),
  ];
  const workOrders: MockWorkOrder[] = [buildWorkOrder('evt-001')];
  const pendingVisit = buildPendingVisitRequest();
  if (options?.pendingVisitWithoutRequestedWindow) {
    pendingVisit.requestedWindowStartAt = null;
    pendingVisit.requestedWindowEndAt = null;
  }
  const visitRequests: MockVisitRequest[] = [pendingVisit, ...(options?.extraVisitRequests ?? [])];
  /** Mismo predicado que `pendingInbox.totalOpen` y `scope=open` en la API. */
  const isOpenRequest = (item: MockVisitRequest) =>
    ['PENDING', 'NEEDS_CONTEXT', 'READY_TO_SCHEDULE'].includes(item.status);
  const crmExpediente = buildCrmInstallationExpediente();
  const availability = [
    {
      id: 'availability-001',
      tenantId: 'tenant-wfm-001',
      userId: TECHNICIAN_ID,
      type: 'AVAILABLE',
      startsAt: buildIsoAt(1, 8),
      endsAt: buildIsoAt(1, 18),
      reason: 'Turno de campo',
      createdBy: 'admin-001',
      createdAt: buildIsoAt(0, 0),
      updatedAt: buildIsoAt(0, 0),
    },
  ];

  const buildSummary = () => ({
    todayCount: events.filter((event) =>
      ['DRAFT', 'SCHEDULED', 'EN_ROUTE', 'IN_PROGRESS'].includes(event.status),
    ).length,
    overdueCount: 0,
    upcomingCount: events.length,
    todayBreakdown: {
      notStarted: events.filter((event) => ['DRAFT', 'SCHEDULED'].includes(event.status)).length,
      enRoute: events.filter((event) => event.status === 'EN_ROUTE').length,
      inProgress: events.filter((event) => event.status === 'IN_PROGRESS').length,
    },
    overdueBreakdown: { today: 0, previousDays: 0 },
    upcomingByDay: Array.from({ length: 7 }, (_, index) => ({
      date: buildIsoAt(index + 1, 12).slice(0, 10),
      count: index === 0 ? events.length : 0,
    })),
    activeCount: events.filter((event) =>
      ['DRAFT', 'SCHEDULED', 'EN_ROUTE', 'IN_PROGRESS'].includes(event.status),
    ).length,
    enRouteCount: events.filter((event) => event.status === 'EN_ROUTE').length,
    atRiskCount: 0,
    pendingInbox: {
      totalOpen: visitRequests.filter(isOpenRequest).length,
      readyToScheduleCount: visitRequests.filter((item) => item.status === 'READY_TO_SCHEDULE')
        .length,
      needsContextCount: visitRequests.filter((item) => item.status === 'NEEDS_CONTEXT').length,
      overdueSlaCount: 0,
      highPriorityOpenCount: visitRequests.filter(
        (item) => isOpenRequest(item) && ['HIGH', 'URGENT'].includes(item.priority),
      ).length,
    },
    alerts: [],
    technicianLoad: [
      {
        assignedUserId: TECHNICIAN_ID,
        todayCount: events.length,
        overdueCount: 0,
        totalScheduledMinutes: events.length * 120,
        utilizationPercent: Math.min(100, Math.round((events.length * 120 * 100) / 480)),
        riskLevel: events.length >= 4 ? 'HIGH' : 'LOW',
      },
    ],
  });

  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const pathname = url.pathname;
    const method = request.method();
    // La ventana operativa se lee con POST, pero no escribe nada.
    if (method !== 'GET' && !pathname.endsWith('/wfm/operating-window/resolve')) {
      writes.push(`${method} ${pathname.replace(/^\/api\/v1/, '')}`);
    }

    // BZ2 (riesgo 39): la Agenda y los datos de visitas leen la zona de la empresa.
    if (pathname.endsWith('/wfm/agenda-settings') && method === 'GET') {
      if (remainingAgendaSettingsFailures > 0) {
        remainingAgendaSettingsFailures -= 1;
        await route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ code: 'SERVICE_UNAVAILABLE', message: 'Sin servicio' }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ timezone: options?.agendaTimeZone ?? 'America/Bogota' }),
      });
      return;
    }

    if (pathname.endsWith('/auth/me') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            sub: role === 'ADMIN' ? 'admin-001' : TECHNICIAN_ID,
            email: `hash-${role.toLowerCase()}`,
            role,
            tenantId: 'tenant-wfm-001',
            schemaName: 'tenant_wfm_001',
            jti: `jti-${role.toLowerCase()}`,
            type: 'tenant',
          },
        }),
      });
      return;
    }

    if (pathname.endsWith('/access-control/me/effective-permissions') && method === 'GET') {
      await assertTenantHeader(route);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            userId: role === 'ADMIN' ? 'admin-001' : TECHNICIAN_ID,
            role,
            // ADR-120 ola 8: Programación decide por las claves de WFM de la plantilla, no por el rol.
            effectivePermissions:
              role === 'ADMIN'
                ? [...(options?.effectivePermissions ?? WFM_ADMIN_PERMISSIONS)]
                : [...WFM_TECHNICIAN_PERMISSIONS],
            recoveryPermissions: [],
            profileSources: [],
          },
        }),
      });
      return;
    }

    if (pathname.endsWith('/tenants/me') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            id: 'tenant-wfm-001',
            name: 'Tenant WFM Demo',
            slug: MOCK_TENANT_SLUG,
            status: 'ACTIVE',
            contactEmail: 'tenant@wfm.local',
            legalName: 'Tenant WFM Demo SAS',
            nit: null,
            nitDv: null,
            city: 'Bogota',
            department: 'Cundinamarca',
            countryCode: 'CO',
            phone: null,
            website: null,
            createdAt: buildIsoAt(-30, 9),
            logoLightUrl: null,
            logoLightAssetId: null,
            logoDarkUrl: null,
            logoDarkAssetId: null,
            sealLightUrl: null,
            sealLightAssetId: null,
            sealDarkUrl: null,
            sealDarkAssetId: null,
            faviconLightUrl: null,
            faviconLightAssetId: null,
            faviconDarkUrl: null,
            faviconDarkAssetId: null,
            loginBackgroundLightUrl: null,
            loginBackgroundLightAssetId: null,
            loginBackgroundDarkUrl: null,
            loginBackgroundDarkAssetId: null,
            showTenantName: true,
            brandingProductName: 'iWana Empresa',
            brandingSurfaceName: 'Portal empresarial',
            brandingMetadataTitle: 'iWana Empresa',
            brandingMetadataDescription: 'Portal empresarial tenant-aware',
          },
        }),
      });
      return;
    }

    if (pathname.endsWith('/tenants/public-branding') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            displayName: 'Tenant WFM Demo',
            productName: 'iWana Empresa',
            surfaceName: 'Portal empresarial',
            metadataTitle: 'iWana Empresa',
            metadataDescription: 'Portal empresarial tenant-aware',
            showTenantName: true,
            logoLightUrl: null,
            logoDarkUrl: null,
            sealLightUrl: null,
            sealDarkUrl: null,
            faviconLightUrl: null,
            faviconDarkUrl: null,
            loginBackgroundLightUrl: null,
            loginBackgroundDarkUrl: null,
          },
        }),
      });
      return;
    }

    if (pathname.endsWith('/audit-logs') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [] }),
      });
      return;
    }

    // B6b (antes de `/users/:id`, que también casaría): el «Responsable» de la tarea se busca con el typeahead de personas.
    if (pathname.endsWith('/users/search') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: technicians.map((user) => ({
            id: user.id,
            label: `${user.firstName} ${user.lastName}`,
            sublabel: user.email,
          })),
          total: technicians.length,
        }),
      });
      return;
    }

    if (/\/api\/v1\/users\/[^/]+$/.test(pathname) && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            id: role === 'ADMIN' ? 'admin-001' : TECHNICIAN_ID,
            email: role === 'ADMIN' ? 'admin@wfm.local' : 'tecnico@wfm.local',
            role,
            status: 'ACTIVE',
            firstName: role === 'ADMIN' ? 'Andrea' : 'Luisa',
            lastName: role === 'ADMIN' ? 'Operaciones' : 'Campos',
            phone: null,
            jobTitle: role === 'ADMIN' ? 'Administrador' : 'Técnica de campo',
            avatarUrl: null,
            mfaEnabled: true,
            emailVerified: true,
            createdAt: '2026-05-01T00:00:00.000Z',
          },
        }),
      });
      return;
    }

    if (pathname.endsWith('/users') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            data: technicians,
            meta: { nextCursor: null, total: technicians.length },
          },
        }),
      });
      return;
    }

    if (pathname.endsWith('/wfm/eligible-assignees') && method === 'GET') {
      await assertTenantHeader(route);
      expect(method).toBe('GET');
      expect(route.request().url()).toContain('/wfm/eligible-assignees');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(technicians),
      });
      return;
    }

    if (pathname.endsWith('/wfm/dashboard/summary') && method === 'GET') {
      await route.fulfill({
        status: role === 'ADMIN' ? 200 : 403,
        contentType: 'application/json',
        body:
          role === 'ADMIN'
            ? JSON.stringify(buildSummary())
            : JSON.stringify({ code: 'FORBIDDEN', message: 'No autorizado' }),
      });
      return;
    }

    if (pathname.endsWith('/wfm/operating-window/resolve') && method === 'POST') {
      const { dateLocal } = request.postDataJSON() as { dateLocal: string };
      const allowed =
        role === 'ADMIN' &&
        (options?.effectivePermissions ?? WFM_ADMIN_PERMISSIONS).includes('wfm.planning.read');
      const forced = options?.operatingWindowStatus;
      options?.onOperatingWindowRequest?.(dateLocal, forced ?? (allowed ? 200 : 403));
      if (options?.operatingWindowDelayMs) {
        await new Promise((resolve) => setTimeout(resolve, options.operatingWindowDelayMs));
      }
      if (forced) {
        await route.fulfill({
          status: forced,
          contentType: 'application/json',
          body: JSON.stringify({ code: 'E2E_WINDOW', message: 'Lectura no disponible' }),
        });
        return;
      }
      await route.fulfill({
        status: allowed ? 200 : 403,
        contentType: 'application/json',
        body: allowed
          ? JSON.stringify(
              options?.operatingWindowByDate?.(dateLocal) ?? {
                status: 'OPEN',
                source: 'SITE_HOURS',
                startTime: '08:00',
                endTime: '18:00',
                reason: null,
              },
            )
          : JSON.stringify({ code: 'FORBIDDEN', message: 'No autorizado' }),
      });
      return;
    }

    // Festivos y cierres del rango visible: una lectura por rango, con `wfm.schedule.read`.
    if (pathname.endsWith('/wfm/calendar-closures') && method === 'GET') {
      const from = url.searchParams.get('from') ?? '';
      const to = url.searchParams.get('to') ?? '';
      const allowed =
        role === 'ADMIN' &&
        (options?.effectivePermissions ?? WFM_ADMIN_PERMISSIONS).includes('wfm.schedule.read');
      const status = options?.calendarClosuresStatus ?? (allowed ? 200 : 403);
      options?.onCalendarClosuresRequest?.(
        { from, to, organizationSiteId: url.searchParams.get('organizationSiteId') },
        status,
      );
      await route.fulfill({
        status,
        contentType: 'application/json',
        body:
          status === 200
            ? JSON.stringify({
                data: Object.entries(options?.calendarClosures ?? {})
                  .filter(([date]) => date >= from && date <= to)
                  .sort(([a], [b]) => a.localeCompare(b))
                  .map(([date, name]) => ({ date, name })),
              })
            : JSON.stringify({ code: 'E2E_CLOSURES', message: 'Lectura no disponible' }),
      });
      return;
    }

    // B6b: crear tarea con agenda desde una celda de la Agenda (tarea, evento y vínculo).
    if (pathname.endsWith('/tasks') && method === 'POST') {
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ id: 'task-e2e-001', code: 'TSK-0001', status: 'OPEN' }),
      });
      return;
    }
    // «Nueva visita» vincula la orden de trabajo a la tarea tras crear el evento.
    if (/\/tasks\/[^/]+\/link-work-order$/.test(pathname) && method === 'POST') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ id: 'task-e2e-001', code: 'TSK-0001', status: 'OPEN' }),
      });
      return;
    }
    if (pathname.endsWith('/link-schedule-event') && method === 'POST') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ id: 'task-e2e-001', code: 'TSK-0001', status: 'OPEN' }),
      });
      return;
    }

    if (pathname.endsWith('/wfm/visit-requests') && method === 'POST') {
      await assertTenantHeader(route);
      expect(method).toBe('POST');
      expect(route.request().url()).toContain('/wfm/visit-requests');
      const payload = request.postDataJSON() as {
        originContext: string;
        originRef: string;
        originLabel?: string;
        workType: string;
        title: string;
        description: string;
        address: string;
        municipality: string;
        sector: string;
        expedienteId: string;
        ticketId: string;
      };
      expect(payload).toHaveProperty('title');
      expect(payload).toHaveProperty('workType');

      const createdVisitRequest = {
        id: `vr-${String(visitRequests.length + 1).padStart(3, '0')}`,
        tenantId: 'tenant-wfm-001',
        status: payload.address && payload.municipality ? 'READY_TO_SCHEDULE' : 'NEEDS_CONTEXT',
        originContext: payload.originContext,
        originRef: payload.originRef,
        originLabel: payload.originLabel ?? `Cliente ${CRM_EXPEDIENTE_NAME}`,
        workType: payload.workType,
        priority: 'NORMAL',
        title: payload.title,
        description: payload.description,
        requestedWindowStartAt: null,
        requestedWindowEndAt: null,
        slaDueAt: null,
        address: payload.address,
        municipality: payload.municipality,
        sector: payload.sector,
        latitude: null,
        longitude: null,
        expedienteId: payload.expedienteId,
        subscriberId: null,
        ticketId: payload.ticketId,
        contractId: null,
        scheduleEventId: null,
        workOrderId: null,
        requestedByUserId: 'admin-001',
        scheduledByUserId: null,
        scheduledAt: null,
        cancelledAt: null,
        cancelledByUserId: null,
        cancelReason: null,
        organizationSiteId: null,
        createdAt: buildIsoAt(0, 12),
        updatedAt: buildIsoAt(0, 12),
        deletedAt: null,
      };
      visitRequests.push(createdVisitRequest);

      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify(createdVisitRequest),
      });
      return;
    }

    if (pathname.endsWith('/wfm/visit-requests') && method === 'GET') {
      const status = url.searchParams.get('status');
      const openOnly = url.searchParams.get('scope') === 'open';
      // Como la API: `scope=open` y `status` se suman (queda la intersección).
      const items = visitRequests.filter(
        (item) => (!status || item.status === status) && (!openOnly || isOpenRequest(item)),
      );
      await route.fulfill({
        status: role === 'ADMIN' ? 200 : 403,
        contentType: 'application/json',
        body:
          role === 'ADMIN'
            ? JSON.stringify({
                items,
                meta: {
                  total: items.length,
                  page: 1,
                  limit: 20,
                  totalPages: 1,
                },
              })
            : JSON.stringify({ code: 'FORBIDDEN', message: 'No autorizado' }),
      });
      return;
    }

    if (pathname.endsWith('/wfm/visit-requests/filter-options') && method === 'GET') {
      await route.fulfill({
        status: role === 'ADMIN' ? 200 : 403,
        contentType: 'application/json',
        body:
          role === 'ADMIN'
            ? JSON.stringify({
                municipalities: [{ value: 'Bogotá', label: 'Bogotá', count: 1 }],
                sectors: [
                  {
                    value: 'Chapinero',
                    label: 'Chapinero',
                    municipality: 'Bogotá',
                    count: 1,
                  },
                ],
              })
            : JSON.stringify({ code: 'FORBIDDEN', message: 'No autorizado' }),
      });
      return;
    }

    if (/\/api\/v1\/wfm\/visit-requests\/[^/]+\/context$/.test(pathname) && method === 'PATCH') {
      const visitRequestId = pathname.split('/').at(-2);
      const visitRequest = visitRequests.find((item) => item.id === visitRequestId);

      if (!visitRequest) {
        await route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({ code: 'NOT_FOUND', message: 'Solicitud no encontrada' }),
        });
        return;
      }

      const payload = request.postDataJSON() as {
        description?: string;
        address?: string;
        municipality?: string;
        sector?: string;
        requestedWindowStartAt?: string;
        requestedWindowEndAt?: string;
      };

      visitRequest.description = payload.description ?? visitRequest.description;
      visitRequest.address = payload.address ?? visitRequest.address;
      visitRequest.municipality = payload.municipality ?? visitRequest.municipality;
      visitRequest.sector = payload.sector ?? visitRequest.sector;
      visitRequest.requestedWindowStartAt =
        payload.requestedWindowStartAt ?? visitRequest.requestedWindowStartAt;
      visitRequest.requestedWindowEndAt =
        payload.requestedWindowEndAt ?? visitRequest.requestedWindowEndAt;

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(visitRequest),
      });
      return;
    }

    if (
      /\/api\/v1\/wfm\/visit-requests\/[^/]+\/schedule-recommendations$/.test(pathname) &&
      method === 'POST'
    ) {
      await route.fulfill({
        status: role === 'ADMIN' ? 200 : 403,
        contentType: 'application/json',
        body:
          role === 'ADMIN'
            ? JSON.stringify([
                {
                  technicianId: TECHNICIAN_ID,
                  scheduledStartAt: buildIsoAt(1, 14),
                  scheduledEndAt: buildIsoAt(1, 16),
                  score: 91,
                  labels: ['Recomendado'],
                  scoreBreakdown: {
                    distance: 30,
                    municipality: 25,
                    sector: 20,
                    routeContinuity: 10,
                    load: 4,
                    earliest: 2,
                  },
                  distanceKm: 1.1,
                  nearestEventId: null,
                  totalScheduledMinutes: 120,
                  eventCount: 1,
                },
              ])
            : JSON.stringify({ code: 'FORBIDDEN', message: 'No autorizado' }),
      });
      return;
    }

    if (/\/api\/v1\/wfm\/visit-requests\/[^/]+\/schedule$/.test(pathname) && method === 'POST') {
      const visitRequestId = pathname.split('/').at(-2);
      const visitRequest = visitRequests.find((item) => item.id === visitRequestId);

      if (!visitRequest) {
        await route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({ code: 'NOT_FOUND', message: 'Solicitud no encontrada' }),
        });
        return;
      }

      const payload = request.postDataJSON() as {
        assignedUserId: string;
        scheduledStartAt: string;
        scheduledEndAt: string;
        createWorkOrder?: boolean;
        workOrderNotes?: string | null;
      };
      const nextEventId = `evt-visit-${events.length + 1}`;
      const nextWorkOrderId =
        payload.createWorkOrder === false ? null : `wo-visit-${workOrders.length + 1}`;

      events.push({
        id: nextEventId,
        tenantId: visitRequest.tenantId,
        workOrderId: nextWorkOrderId,
        type: 'INSTALLATION',
        status: 'SCHEDULED',
        title: visitRequest.title,
        description: visitRequest.description,
        scheduledStartAt: payload.scheduledStartAt,
        scheduledEndAt: payload.scheduledEndAt,
        assignedUserId: payload.assignedUserId,
        assignedTeamId: null,
        address: visitRequest.address,
        municipality: visitRequest.municipality,
        latitude: null,
        longitude: null,
        expedienteId: visitRequest.expedienteId,
        subscriberId: visitRequest.subscriberId,
        ticketId: visitRequest.ticketId,
        contractId: null,
        createdBy: 'admin-001',
        updatedBy: 'admin-001',
        createdAt: buildIsoAt(0, 12),
        updatedAt: buildIsoAt(0, 12),
        deletedAt: null,
      });

      if (nextWorkOrderId) {
        workOrders.push({
          id: nextWorkOrderId,
          tenantId: visitRequest.tenantId,
          code: `WO-PV-${String(workOrders.length + 1).padStart(3, '0')}`,
          type: 'INSTALLATION',
          status: 'OPEN',
          priority: visitRequest.priority,
          assignedUserId: payload.assignedUserId,
          scheduledEventId: nextEventId,
          sourceContext: visitRequest.originContext,
          sourceRef: visitRequest.originRef,
          summary: visitRequest.title,
          notes: payload.workOrderNotes ?? visitRequest.description,
          createdBy: 'admin-001',
          closedBy: null,
          closedAt: null,
          createdAt: buildIsoAt(0, 12),
          updatedAt: buildIsoAt(0, 12),
          deletedAt: null,
        });
      }

      visitRequest.status = 'SCHEDULED';
      visitRequest.scheduleEventId = nextEventId;
      visitRequest.workOrderId = nextWorkOrderId;
      visitRequest.scheduledByUserId = 'admin-001';
      visitRequest.scheduledAt = buildIsoAt(0, 12);
      visitRequest.updatedAt = buildIsoAt(0, 12);

      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify(visitRequest),
      });
      return;
    }

    if (pathname.endsWith('/wfm/technicians/availability') && method === 'GET') {
      await route.fulfill({
        status: role === 'ADMIN' ? 200 : 403,
        contentType: 'application/json',
        body:
          role === 'ADMIN'
            ? JSON.stringify(availability)
            : JSON.stringify({ code: 'FORBIDDEN', message: 'No autorizado' }),
      });
      return;
    }

    if (pathname.endsWith('/wfm/work-orders') && method === 'GET') {
      const visibleWorkOrders =
        role === 'TECHNICIAN'
          ? workOrders.filter((workOrder) => workOrder.assignedUserId === TECHNICIAN_ID)
          : workOrders;
      const page = Number(url.searchParams.get('page') ?? 1);
      const limit = Number(url.searchParams.get('limit') ?? 100);

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(buildListResponse(visibleWorkOrders, page, limit)),
      });
      return;
    }

    if (/\/api\/v1\/wfm\/work-orders\/[^/]+\/status$/.test(pathname) && method === 'PATCH') {
      const workOrderId = pathname.split('/').at(-2);
      const payload = request.postDataJSON() as { status: MockWorkOrder['status'] };
      const workOrder = workOrders.find((item) => item.id === workOrderId);

      if (!workOrder) {
        await route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({ code: 'NOT_FOUND', message: 'OT no encontrada' }),
        });
        return;
      }

      workOrder.status = payload.status;
      workOrder.updatedAt = '2026-05-07T16:00:00.000Z';
      if (payload.status === 'DONE') {
        workOrder.closedBy = role === 'ADMIN' ? 'admin-001' : TECHNICIAN_ID;
        workOrder.closedAt = '2026-05-07T16:00:00.000Z';
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(workOrder),
      });
      return;
    }

    if (/\/api\/v1\/wfm\/work-orders\/[^/]+$/.test(pathname) && method === 'GET') {
      const workOrderId = pathname.split('/').at(-1);
      const workOrder = workOrders.find((item) => item.id === workOrderId);

      await route.fulfill({
        status: workOrder ? 200 : 404,
        contentType: 'application/json',
        body: JSON.stringify(workOrder ?? { code: 'NOT_FOUND', message: 'OT no encontrada' }),
      });
      return;
    }

    if (/\/api\/v1\/wfm\/events\/[^/]+\/status$/.test(pathname) && method === 'PATCH') {
      const eventId = pathname.split('/').at(-2);
      const payload = request.postDataJSON() as { status: MockScheduleEvent['status'] };
      const event = events.find((item) => item.id === eventId);

      if (!event) {
        await route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({ code: 'NOT_FOUND', message: 'Evento no encontrado' }),
        });
        return;
      }

      event.status = payload.status;
      event.updatedBy = role === 'ADMIN' ? 'admin-001' : TECHNICIAN_ID;
      event.updatedAt = '2026-05-07T16:00:00.000Z';

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(event),
      });
      return;
    }

    // «Reagendar visita» (contrato `reschedule-visit.ts`): conserva el estado (la heredada pasa a
    // Programada), cambia el responsable solo si viene y anota el historial; repetir lo ya guardado
    // responde igual sin otro registro (N8).
    if (/\/api\/v1\/wfm\/events\/[^/]+\/reschedule$/.test(pathname) && method === 'POST') {
      const eventId = pathname.split('/').at(-2) as string;
      const body = request.postDataJSON() as Record<string, unknown>;
      rescheduleRequests.push({ eventId, body });
      const attempt = rescheduleRequests.filter((item) => item.eventId === eventId).length;
      const event = events.find((item) => item.id === eventId);

      // Como el servidor: un cuerpo fuera del contrato no llega a ninguna regla (400).
      if (!RescheduleVisitRequestSchema.safeParse(body).success) {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ code: 'VALIDATION_ERROR', message: 'Cuerpo inválido' }),
        });
        return;
      }

      if (!event) {
        await route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({ code: 'NOT_FOUND', message: 'Evento no encontrado' }),
        });
        return;
      }

      const outcome = options?.rescheduleOutcome?.({ eventId, attempt, body });
      if (outcome && 'reject' in outcome) {
        await route.fulfill({
          status: outcome.reject.status,
          contentType: 'application/json',
          body: JSON.stringify({
            code: outcome.reject.code,
            message: outcome.reject.message ?? 'Mensaje interno del servidor',
            ...(outcome.reject.details ? { details: outcome.reject.details } : {}),
          }),
        });
        return;
      }

      const startAt = String(body['scheduledStartAt']);
      const endAt = String(body['scheduledEndAt']);
      const nextAssignee = (body['assignedUserId'] as string | undefined) ?? event.assignedUserId;
      const logs = (rescheduleLogs[eventId] ??= []);
      const sameTime = (left: string, right: string) => Date.parse(left) === Date.parse(right);
      const repeated =
        logs[0] !== undefined &&
        sameTime(event.scheduledStartAt, startAt) &&
        sameTime(event.scheduledEndAt, endAt) &&
        nextAssignee === event.assignedUserId &&
        logs[0].reason === body['reason'];

      // La repetición se atiende antes que la versión, igual que el servidor (N8).
      if (
        !repeated &&
        Date.parse(String(body['expectedUpdatedAt'])) !== Date.parse(event.updatedAt)
      ) {
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            code: 'SCHEDULE_EVENT_CHANGED',
            message: 'Mensaje interno del servidor',
            details: {
              scheduledStartAt: event.scheduledStartAt,
              scheduledEndAt: event.scheduledEndAt,
              assignedUserId: event.assignedUserId,
              status: event.status,
              updatedAt: event.updatedAt,
            },
          }),
        });
        return;
      }

      if (!repeated) {
        logs.unshift({
          id: `log-${eventId}-${logs.length + 1}`,
          changedAt: options?.serverNow ?? new Date().toISOString(),
          changedBy: 'admin-001',
          fromStartAt: event.scheduledStartAt,
          fromEndAt: event.scheduledEndAt,
          toStartAt: startAt,
          toEndAt: endAt,
          reason: String(body['reason']),
          fromAssignedUserId: event.assignedUserId,
          toAssignedUserId: nextAssignee,
        });
        event.scheduledStartAt = startAt;
        event.scheduledEndAt = endAt;
        event.assignedUserId = nextAssignee;
        if (event.status === 'RESCHEDULED') event.status = 'SCHEDULED';
        event.updatedBy = 'admin-001';
        versionCounter += 1;
        event.updatedAt = new Date(
          Date.parse(options?.serverNow ?? new Date().toISOString()) + versionCounter * 1000,
        ).toISOString();
        const linked = workOrders.find((item) => item.scheduledEventId === eventId);
        if (linked) linked.assignedUserId = nextAssignee;
      }

      if (outcome && 'dropConnection' in outcome) {
        await route.abort('connectionreset');
        return;
      }
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify(event),
      });
      return;
    }

    if (/\/api\/v1\/wfm\/events\/[^/]+\/reschedules$/.test(pathname) && method === 'GET') {
      const eventId = pathname.split('/').at(-2) as string;
      if (remainingHistoryFailures > 0) {
        remainingHistoryFailures -= 1;
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ code: 'INTERNAL', message: 'Error interno' }),
        });
        return;
      }
      const exists = events.some((item) => item.id === eventId);
      await route.fulfill({
        status: exists ? 200 : 404,
        contentType: 'application/json',
        body: JSON.stringify(
          exists
            ? (rescheduleLogs[eventId] ?? [])
            : { code: 'NOT_FOUND', message: 'Evento no encontrado' },
        ),
      });
      return;
    }

    // Detalle de la orden de ejecución vinculada: solo estado y anulación importan a la Agenda.
    if (/\/api\/v1\/tasks\/execution-orders\/[^/]+$/.test(pathname) && method === 'GET') {
      const orderId = pathname.split('/').at(-1) as string;
      const order = options?.executionOrders?.[orderId];
      const linkedEvent = events.find((item) => item.executionOrderId === orderId);
      await route.fulfill({
        status: order ? 200 : 404,
        contentType: 'application/json',
        body: JSON.stringify(
          order
            ? {
                id: orderId,
                number: 'OT-E2E-001',
                version: 1,
                status: order.status,
                annulled: order.annulled ?? false,
                workType: 'INSTALLATION',
                template: null,
                schedule: {
                  eventId: linkedEvent?.id ?? null,
                  window: linkedEvent
                    ? { startAt: linkedEvent.scheduledStartAt, endAt: linkedEvent.scheduledEndAt }
                    : null,
                },
                assignee: null,
                site: { id: 'site-001', label: 'Sitio de prueba' },
                completion: { progress: 0 },
                syncState: 'IN_SYNC',
                inventoryReconciliation: 'NOT_REQUIRED',
                allowedActions: [],
                createdAt: buildIsoAt(0, 12),
                updatedAt: buildIsoAt(0, 12),
              }
            : { code: 'NOT_FOUND', message: 'Orden no encontrada' },
        ),
      });
      return;
    }

    if (
      options?.enableCrmInstallationFlow &&
      pathname.endsWith(`/crm/expedientes/${CRM_EXPEDIENTE_ID}`) &&
      method === 'GET'
    ) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: crmExpediente,
          completeness: {
            // Avance bajo a propósito: solo los requisitos del paso deciden (spec 2026-12-29).
            overall: 55,
            installationReadiness: {
              canTransition: true,
              blockingRequirements: [],
            },
          },
          sectionCompleteness: [],
          installationReadiness: {
            canTransition: true,
            blockingRequirements: [],
          },
          missingRequirements: [],
          pipelineRecommendation: null,
        }),
      });
      return;
    }

    if (
      options?.enableCrmInstallationFlow &&
      pathname.endsWith('/assurance/tickets/find-or-create-installation') &&
      method === 'POST'
    ) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ticket: {
            id: CRM_INSTALLATION_TICKET_ID,
            code: 'TK-CRM-001',
          },
          created: false,
        }),
      });
      return;
    }

    if (
      options?.enableCrmInstallationFlow &&
      pathname.endsWith(`/assurance/tickets/${CRM_INSTALLATION_TICKET_ID}/link-work-order`) &&
      method === 'POST'
    ) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ id: CRM_INSTALLATION_TICKET_ID }),
      });
      return;
    }

    if (
      options?.enableCrmInstallationFlow &&
      pathname.endsWith(`/crm/expedientes/${CRM_EXPEDIENTE_ID}/installation-operational-refs`) &&
      method === 'PATCH'
    ) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: crmExpediente }),
      });
      return;
    }

    if (
      options?.enableCrmInstallationFlow &&
      pathname.endsWith(`/crm/expedientes/${CRM_EXPEDIENTE_ID}/status`) &&
      method === 'PATCH'
    ) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            ...crmExpediente,
            status: 'INSTALACION_AGENDADA',
          },
          completeness: { overall: 55 },
          sectionCompleteness: [],
          installationReadiness: { canTransition: true, blockingRequirements: [] },
          missingRequirements: [],
          pipelineRecommendation: null,
          transitionWarning: null,
        }),
      });
      return;
    }

    if (/\/api\/v1\/wfm\/events\/[^/]+$/.test(pathname) && method === 'GET') {
      const eventId = pathname.split('/').at(-1);
      const event = events.find((item) => item.id === eventId);

      await route.fulfill({
        status: event ? 200 : 404,
        contentType: 'application/json',
        body: JSON.stringify(event ?? { code: 'NOT_FOUND', message: 'Evento no encontrado' }),
      });
      return;
    }

    if (pathname.endsWith('/wfm/events') && method === 'GET') {
      const assignedUserId = url.searchParams.get('assignedUserId');
      const status = url.searchParams.get('status');
      const type = url.searchParams.get('type');
      const expedienteId = url.searchParams.get('expedienteId');
      const from = url.searchParams.get('from');
      const to = url.searchParams.get('to');
      const page = Number(url.searchParams.get('page') ?? 1);
      const limit = Number(url.searchParams.get('limit') ?? 100);
      // Como la API: activas con la franja terminada, de la más antigua a la más reciente.
      const overdue = url.searchParams.get('overdue') === 'true';

      const visibleEvents = events.filter((event) => {
        if (
          overdue &&
          !(
            ['DRAFT', 'SCHEDULED', 'RESCHEDULED', 'EN_ROUTE', 'IN_PROGRESS'].includes(
              event.status,
            ) && new Date(event.scheduledEndAt) < new Date()
          )
        ) {
          return false;
        }
        if (role === 'TECHNICIAN' && event.assignedUserId !== TECHNICIAN_ID) {
          return false;
        }
        if (assignedUserId && event.assignedUserId !== assignedUserId) {
          return false;
        }
        if (status && event.status !== status) {
          return false;
        }
        if (type && event.type !== type) {
          return false;
        }
        if (expedienteId && event.expedienteId !== expedienteId) {
          return false;
        }
        if (from && new Date(event.scheduledStartAt) < new Date(from)) {
          return false;
        }
        if (to && new Date(event.scheduledEndAt) > new Date(to)) {
          return false;
        }
        return true;
      });
      if (overdue) {
        visibleEvents.sort((a, b) => a.scheduledStartAt.localeCompare(b.scheduledStartAt));
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(buildListResponse(visibleEvents, page, limit)),
      });
      return;
    }

    if (/\/api\/v1\/wfm\/visit-requests\/[^/]+$/.test(pathname) && method === 'GET') {
      const visitRequestId = pathname.split('/').at(-1);
      const visitRequest = visitRequests.find((item) => item.id === visitRequestId);

      await route.fulfill({
        status: visitRequest ? 200 : 404,
        contentType: 'application/json',
        body: JSON.stringify(
          visitRequest ?? { code: 'NOT_FOUND', message: 'Solicitud no encontrada' },
        ),
      });
      return;
    }

    if (pathname.endsWith('/wfm/events') && method === 'POST') {
      const payload = request.postDataJSON() as {
        type: MockScheduleEvent['type'];
        title: string;
        description?: string;
        scheduledStartAt: string;
        scheduledEndAt: string;
        assignedUserId: string;
        address?: string;
        municipality?: string;
        workOrder?: {
          summary: string;
          priority?: MockWorkOrder['priority'];
          type?: MockWorkOrder['type'];
          sourceContext?: MockWorkOrder['sourceContext'];
          sourceRef?: string;
          notes?: string;
        };
      };

      // La agenda solo abre por enlace un `eventId` con forma de UUID (`isAgendaEventId`), como los de la API real.
      const nextEventId = `a0000000-0000-4000-8000-${String(events.length + 1).padStart(12, '0')}`;
      const createdEvent: MockScheduleEvent = {
        id: nextEventId,
        tenantId: 'tenant-wfm-001',
        workOrderId: payload.workOrder ? `wo-00${workOrders.length + 1}` : null,
        type: payload.type,
        status: 'DRAFT',
        title: payload.title,
        description: payload.description ?? null,
        scheduledStartAt: payload.scheduledStartAt,
        scheduledEndAt: payload.scheduledEndAt,
        assignedUserId: payload.assignedUserId,
        assignedTeamId: null,
        address: payload.address ?? null,
        municipality: payload.municipality ?? null,
        latitude: null,
        longitude: null,
        expedienteId: payload.expedienteId ?? null,
        subscriberId: null,
        ticketId: payload.ticketId ?? null,
        contractId: null,
        createdBy: 'admin-001',
        updatedBy: 'admin-001',
        createdAt: '2026-05-07T14:00:00.000Z',
        updatedAt: '2026-05-07T14:00:00.000Z',
        deletedAt: null,
      };
      events.push(createdEvent);

      if (payload.workOrder && createdEvent.workOrderId) {
        workOrders.push({
          id: createdEvent.workOrderId,
          tenantId: 'tenant-wfm-001',
          code: `WO-20260507-00${workOrders.length + 1}`,
          type: payload.workOrder.type ?? payload.type,
          status: 'OPEN',
          priority: payload.workOrder.priority ?? 'NORMAL',
          assignedUserId: payload.assignedUserId,
          scheduledEventId: createdEvent.id,
          sourceContext: payload.workOrder.sourceContext ?? 'MANUAL',
          sourceRef: payload.workOrder.sourceRef ?? null,
          summary: payload.workOrder.summary,
          notes: payload.workOrder.notes ?? null,
          createdBy: 'admin-001',
          closedBy: null,
          closedAt: null,
          createdAt: '2026-05-07T14:00:00.000Z',
          updatedAt: '2026-05-07T14:00:00.000Z',
          deletedAt: null,
        });
      }

      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify(createdEvent),
      });
      return;
    }

    await route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'E2E_UNMOCKED', message: route.request().url() }),
    });
  });

  return { events, workOrders, rescheduleRequests, rescheduleLogs, writes };
}
