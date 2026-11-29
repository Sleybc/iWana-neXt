import { createServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { createSelfSignedCertificate } from './self-signed-certificate';

/**
 * UISP falso para pruebas (spec 2026-11-15 «usuarios» §6): servidor https local en loopback
 * con certificado autofirmado generado en memoria. Nunca se llama a una instancia real.
 */
export interface FakeUispRoute {
  status: number;
  body?: unknown;
  /** Retraso antes de responder (para probar el tiempo de espera). */
  delayMs?: number;
}

export interface FakeUispRequest {
  method: string;
  path: string;
  /** Consulta sin `?` (p. ej. `limit=100&offset=0`); ausente si la petición no lleva. */
  query?: string;
  appKey: string | undefined;
}

export interface FakeUispServer {
  baseUrl: string;
  sha256: string;
  requests: FakeUispRequest[];
  /** Respuestas por ruta; una lista se consume en orden y repite la última. */
  routes: Map<string, FakeUispRoute | FakeUispRoute[]>;
  close(): Promise<void>;
}

export const FAKE_UISP_APP_KEY = 'clave-sintetica-de-prueba-0001';

export async function startFakeUisp(): Promise<FakeUispServer> {
  const certificate = createSelfSignedCertificate();
  const routes = new Map<string, FakeUispRoute | FakeUispRoute[]>();
  const requests: FakeUispRequest[] = [];
  const server: Server = createServer(
    { key: certificate.keyPem, cert: certificate.certPem },
    (req, res) => {
      const [path = '', search] = (req.url ?? '').split('?');
      const header = req.headers['x-auth-app-key'];
      requests.push({
        method: req.method ?? '',
        path,
        ...(search ? { query: search } : {}),
        appKey: Array.isArray(header) ? header[0] : header,
      });
      const configured = routes.get(path);
      let route: FakeUispRoute | undefined;
      if (Array.isArray(configured)) {
        route = configured.length > 1 ? configured.shift() : configured[0];
      } else {
        route = configured;
      }
      if (!route) {
        res.writeHead(404, { 'content-type': 'application/json' }).end('{"code":404}');
        return;
      }
      const respond = () => {
        if (res.destroyed) return;
        res
          .writeHead(route.status, { 'content-type': 'application/json' })
          .end(route.body === undefined ? '' : JSON.stringify(route.body));
      };
      if (route.delayMs) setTimeout(respond, route.delayMs);
      else respond();
    },
  );
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `https://127.0.0.1:${port}`,
    sha256: certificate.sha256,
    requests,
    routes,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

// ── Fixtures de la ola D (forma confirmada por la sonda V6/V7, anexo ola 0 §9) ──────────────

/**
 * Texto libre sembrado en cada campo de texto de UISP (título, descripción, dirección,
 * etiquetas, comentarios, nombre completo). Ningún resultado normalizado, intermedia, log ni
 * auditoría debe contenerlo: las pruebas lo buscan.
 */
export const FAKE_UISP_FREE_TEXT_MARKER = 'TEXTO-LIBRE-SEMBRADO-NO-DEBE-SALIR';

export const FAKE_UISP_JOB_PATH = (id: number | string): string =>
  `/crm/api/v1.0/scheduling/jobs/${id}`;
export const FAKE_UISP_TICKET_PATH = (id: number | string): string =>
  `/crm/api/v1.0/ticketing/tickets/${id}`;

/** Tarea de `scheduling/jobs/{id}`: cerrada (`status` 2), sin `ticketId` ni fecha de cierre. */
export function fakeUispJob(
  id: number,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    title: `${FAKE_UISP_FREE_TEXT_MARKER} título`,
    description: `${FAKE_UISP_FREE_TEXT_MARKER} descripción`,
    assignedUserId: 7,
    assignedUserFullName: `${FAKE_UISP_FREE_TEXT_MARKER} técnico`,
    clientId: 41,
    date: '2026-03-10T14:00:00-05:00',
    duration: 90,
    status: 2,
    address: `${FAKE_UISP_FREE_TEXT_MARKER} dirección`,
    gpsLat: 4.6097,
    gpsLon: -74.0817,
    attachments: [],
    tasks: [{ id: 1, jobId: id, label: `${FAKE_UISP_FREE_TEXT_MARKER} paso`, closed: true }],
    ...overrides,
  };
}

export type FakeUispActivityKind = 'comment' | 'status_change' | 'assignment' | 'assignment_job';

/** Entrada de `activity[]` con la forma de la sonda; los subobjetos no usados vienen nulos. */
export function fakeUispActivity(
  kind: FakeUispActivityKind,
  id: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  const base = {
    id,
    ticketId: 1,
    userId: 7,
    public: false,
    createdAt: '2026-03-10T15:00:00-05:00',
    type: kind,
    comment: null,
    statusChange: null,
    assignment: null,
    jobAssignment: null,
    clientAssignment: null,
    subjectChange: null,
    groupAssignment: null,
    tagAssignment: null,
  };
  const detail: Record<FakeUispActivityKind, Record<string, unknown>> = {
    comment: {
      comment: {
        body: `${FAKE_UISP_FREE_TEXT_MARKER} comentario`,
        attachments: [],
        emailFromAddress: `${FAKE_UISP_FREE_TEXT_MARKER}@example.invalid`,
        emailFromName: `${FAKE_UISP_FREE_TEXT_MARKER} remitente`,
        phoneFrom: null,
      },
    },
    status_change: { statusChange: { previousStatus: 0, status: 1 } },
    assignment: { assignment: { assignedUserId: 9, type: 'add' } },
    assignment_job: { jobAssignment: { assignedJobId: 501, type: 'add' } },
  };
  return { ...base, ...detail[kind], ...overrides };
}

/** Ticket de `ticketing/tickets/{id}` con su `activity[]` completa. */
export function fakeUispTicket(
  id: number,
  activity: unknown[] = [],
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    clientId: 41,
    status: 1,
    subject: `${FAKE_UISP_FREE_TEXT_MARKER} asunto`,
    assignedUserId: 7,
    assignedJobIds: [],
    activity,
    ...overrides,
  };
}
