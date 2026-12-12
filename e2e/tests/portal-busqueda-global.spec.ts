/**
 * E2E — Búsqueda global del portal (ADR-119, spec UX 2026-11-30 v1.1, CA de §14).
 *
 * Dos modos con los mismos escenarios (`registerScenarios`):
 *  - «API simulada»: sesión sintética y `POST /api/v1/portal/search` por `page.route`. No necesita
 *    credenciales ni backend; también es el único que provoca de forma determinista el 429 de las
 *    dos ventanas y el fallo parcial de un grupo.
 *  - «API real»: siembra por API en el tenant de desarrollo (`E2E_TENANT_SLUG`, `E2E_TENANT_ADMIN_*`,
 *    `E2E_TECH_*`, leídas de `process.env`; nunca se escriben ni se imprimen) y busca contra la API
 *    viva. Se omite si falta alguna variable. La sesión del navegador se siembra por cookie con el
 *    token de la API, así ninguna contraseña pasa por el formulario ni por las trazas.
 *
 * Datos ficticios: dominio `example.invalid`, documentos y teléfonos derivados del identificador de
 * corrida. Sin PII real.
 */
import { randomUUID } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  api,
  login,
  raw,
  TENANT_SLUG as LIVE_TENANT_SLUG,
  unwrap,
} from './helpers/cierre-venta-live';
import { CRM_SUBSCRIBER_KEYS } from './helpers/crm-subscriber-permissions';
import {
  mockEffectivePermissions,
  PORTAL_SEARCH_ADMIN_PERMISSIONS,
} from './helpers/effective-permissions';
import { seedPortalSession } from './helpers/portal-session';

// ── Sesión sintética (modo simulado) ─────────────────────────────────────────

const MOCK_TENANT_SLUG = 'isp-demo';

function buildAccessToken(role: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: 'user-uuid-admin-test',
      email: 'aabbccdd11223344',
      role,
      tenantId: 'tenant-uuid-test',
      schemaName: 'tenant_test_isp',
      jti: `jti-busqueda-${role.toLowerCase()}`,
      type: 'tenant',
      exp: Math.floor(Date.now() / 1000) + 900,
    }),
  ).toString('base64url');

  return `eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.${payload}.fakesig`;
}

// ── Contrato de la petición y la respuesta (ADR-119 v2) ──────────────────────

interface SearchBody {
  q: string;
  limit: number;
  groups?: string[];
}

interface SearchCall {
  method: string;
  url: string;
  body: SearchBody;
}

interface Reply {
  status: number;
  body: unknown;
}

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const EXACT_ID = uuid(1);
const HOMONYM_IDS = [uuid(11), uuid(12), uuid(13)];
const TICKET_ID = uuid(21);
const PHONE_ID = uuid(31);

function subscriber(overrides: Record<string, unknown>) {
  return {
    type: 'subscriber',
    id: EXACT_ID,
    title: 'Ana Gómez Sintética',
    privacy: 'none',
    status: 'ACTIVE',
    personType: 'NATURAL',
    municipality: 'Bogotá',
    maskedDocument: '•••0001',
    matchedBy: null,
    ...overrides,
  };
}

/** Fila por identificador exacto (contrato v3, P-7): solo id y nombre; sin estado, municipio ni documento. */
function identifierSubscriber(overrides: Record<string, unknown>) {
  return subscriber({ status: null, municipality: null, maskedDocument: null, ...overrides });
}

function ticket(overrides: Record<string, unknown> = {}) {
  return {
    type: 'ticket',
    id: TICKET_ID,
    title: 'TCK-000123',
    category: 'PQR',
    status: 'IN_PROGRESS',
    filedAt: '2026-11-21T15:00:00.000Z',
    matchedBy: 'ticket_number',
    ...overrides,
  };
}

const group = (type: string, items: unknown[], total = items.length) => ({
  type,
  status: 'ok',
  total,
  items,
});

const failedGroup = (type: string, status: 'error' | 'timeout' = 'error') => ({
  type,
  status,
  total: null,
  items: [],
});

function result(q: string, groups: unknown[], extra: Record<string, unknown> = {}): Reply {
  return {
    status: 200,
    body: { data: { q, queryKind: 'text', exactMatch: null, groups, ...extra } },
  };
}

const homonyms = () =>
  HOMONYM_IDS.map((id, index) =>
    subscriber({
      id,
      title: 'Carlos Pérez Sintético',
      status: index === 1 ? 'SUSPENDED' : 'ACTIVE',
      municipality: ['Bogotá', 'Medellín', 'Cali'][index],
      maskedDocument: `•••100${index + 1}`,
    }),
  );

function rateLimited(window: 'minute' | 'hour', retryAfterSeconds: number): Reply {
  return {
    status: 429,
    body: {
      code: 'PORTAL_SEARCH_RATE_LIMITED',
      message: 'Límite de búsquedas superado.',
      window,
      retryAfterSeconds,
    },
  };
}

// ── Servidor simulado de la búsqueda ─────────────────────────────────────────

/** Documento, teléfono y correo ficticios de la suscriptora exacta del modo simulado. */
const MOCK_DOCUMENT = '10000001';
const MOCK_PHONE = '3000000000';
const MOCK_EMAIL = 'ana.sintetica@example.invalid';

function defaultReply(body: SearchBody): Reply {
  const digits = body.q.replace(/\D/gu, '');

  if (digits === MOCK_DOCUMENT || digits.endsWith(MOCK_PHONE)) {
    const matchedBy = digits === MOCK_DOCUMENT ? 'document' : 'phone';
    const id = matchedBy === 'document' ? EXACT_ID : PHONE_ID;
    return result(body.q, [group('subscriber', [identifierSubscriber({ id, matchedBy })])], {
      queryKind: matchedBy,
      exactMatch: { type: 'subscriber', id, matchedBy },
    });
  }

  if (/^tck-000123$/iu.test(body.q)) {
    return result(body.q, [group('ticket', [ticket()])], {
      queryKind: 'ticket_number',
      exactMatch: { type: 'ticket', id: TICKET_ID, matchedBy: 'ticket_number' },
    });
  }

  if (/carlos/iu.test(body.q)) {
    return result(body.q, [group('subscriber', homonyms())]);
  }

  return result(body.q, []);
}

interface MockApi {
  calls: SearchCall[];
  respond: (body: SearchBody) => Reply;
  /** Retiene la respuesta hasta `release()`: prueba Enter antes de la respuesta. */
  hold: () => { release: () => void };
}

async function installMockApi(page: Page): Promise<MockApi> {
  let gate: Promise<void> | null = null;
  const mockApi: MockApi = {
    calls: [],
    respond: defaultReply,
    hold: () => {
      let release: () => void = () => undefined;
      gate = new Promise<void>((resolve) => {
        release = () => {
          gate = null;
          resolve();
        };
      });
      return { release };
    },
  };

  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const method = request.method();
    const pathname = new URL(request.url()).pathname;
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

    if (pathname.endsWith('/portal/search') && method === 'POST') {
      const body = request.postDataJSON() as SearchBody;
      mockApi.calls.push({ method, url: request.url(), body });
      await gate;
      const reply = mockApi.respond(body);
      await json(reply.body, reply.status);
      return;
    }

    if (pathname.endsWith('/tenants/public-branding') && method === 'GET') {
      await json({
        data: {
          displayName: 'ISP Prueba',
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
      });
      return;
    }

    if (pathname.endsWith('/auth/me') && method === 'GET') {
      await json({
        data: {
          sub: 'user-uuid-admin-test',
          email: 'aabbccdd11223344',
          role: 'ADMIN',
          tenantId: 'tenant-uuid-test',
          schemaName: 'tenant_test_isp',
          jti: 'jti-busqueda-admin',
          type: 'tenant',
        },
      });
      return;
    }

    if (pathname.match(/\/users\/[^/]+$/u) && method === 'GET') {
      await json({
        data: {
          id: 'user-uuid-admin-test',
          email: 'admin@test-isp.example.invalid',
          role: 'ADMIN',
          status: 'ACTIVE',
          firstName: 'Ana',
          lastName: 'Prueba',
          mfaEnabled: true,
          emailVerified: true,
        },
      });
      return;
    }

    if (pathname.endsWith('/tenants/me') && method === 'GET') {
      await json({
        data: {
          id: 'tenant-uuid-test',
          name: 'ISP Prueba',
          slug: MOCK_TENANT_SLUG,
          showTenantName: true,
        },
      });
      return;
    }

    if (pathname.endsWith('/audit-logs') && method === 'GET') {
      await json({ data: [] });
      return;
    }

    await json({ code: 'E2E_UNMOCKED', message: pathname }, 404);
  });

  return mockApi;
}

// ── Mundo de cada modo: lo que los escenarios teclean y esperan ──────────────

interface World {
  /** Texto que identifica a un solo suscriptor por documento (con puntos). */
  documentText: string;
  /** Teléfono del mismo suscriptor, con espacios. */
  phoneText: string;
  exactTitle: RegExp;
  exactId: string;
  /** Texto que coincide con varios homónimos. */
  homonymText: string;
  homonymTitle: RegExp;
  /** Valores que jamás deben verse en el DOM, el nombre accesible ni la URL. */
  forbidden: string[];
  /** Solo en modo simulado: retiene la respuesta de la búsqueda. */
  hold?: MockApi['hold'];
  searchCalls: () => SearchCall[];
}

const combobox = (page: Page) => page.getByRole('combobox', { name: 'Buscar en el portal' });
const listbox = (page: Page) => page.getByRole('listbox', { name: 'Resultados de búsqueda' });
const groupOf = (page: Page, name: RegExp | string) => page.getByRole('group', { name });
/** Raíz del buscador: la cabecera, que contiene el campo y su panel (§3.38: el panel es hermano del campo); deja fuera el tablero. */
const searchRoot = (page: Page) => page.getByRole('banner');
/**
 * Aviso de la lista (no la región en vivo, que repite el mensaje). §3.38: es un `Alert` sin `role` con
 * el título y la descripción en elementos distintos; el texto se busca tolerando el corte entre ambos.
 */
const notice = (page: Page, text: string | RegExp) =>
  searchRoot(page)
    .locator('div:has(> div > h3)')
    .filter({
      hasText:
        typeof text === 'string'
          ? new RegExp(
              text
                .split(/(?<=\.)\s+/u)
                .map((sentence) => sentence.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'))
                .join('\\s*'),
              'u',
            )
          : text,
    });

async function openDashboard(page: Page): Promise<Locator> {
  await page.goto('/dashboard');
  const input = combobox(page);
  await expect(input).toBeVisible();
  return input;
}

/** Texto visible de las opciones, sus nombres accesibles y sus destinos: todo lo que la lista expone. */
async function exposedByList(page: Page): Promise<string> {
  return listbox(page).evaluate((element) => {
    const parts = [element.textContent ?? ''];
    element.querySelectorAll('*').forEach((node) => {
      for (const attribute of ['aria-label', 'href', 'title', 'alt']) {
        const value = node.getAttribute(attribute);
        if (value) parts.push(value);
      }
    });
    return parts.join('\n');
  });
}

function expectNoTermInRequests(calls: SearchCall[], terms: string[]) {
  for (const call of calls) {
    expect(call.method).toBe('POST');
    expect(new URL(call.url).pathname).toMatch(/\/api\/v1\/portal\/search$/u);
    expect(new URL(call.url).search).toBe('');
    for (const term of terms) {
      expect(call.url).not.toContain(term);
    }
  }
}

// ── Escenarios comunes (API simulada y API real) ─────────────────────────────

function registerScenarios(
  mode: string,
  setup: (page: Page) => Promise<World>,
  options: { skip?: () => boolean } = {},
) {
  test.describe(`Búsqueda global — ${mode}`, () => {
    test.skip(() => options.skip?.() ?? false, 'Faltan variables E2E_* para sembrar la API real.');
    test.setTimeout(90_000);

    test('identificador exacto: Enter antes de la respuesta abre la ficha por id (CA-8, CA-16, CA-18, CA-26, CA-28)', async ({
      page,
    }) => {
      const world = await setup(page);
      const input = await openDashboard(page);
      const held = world.hold?.();

      await input.fill(world.documentText);
      await input.press('Enter');

      if (held) {
        await expect.poll(() => world.searchCalls().length).toBe(1);
        // Respuesta pendiente: Enter no navega a nada.
        await expect(page).toHaveURL(/\/dashboard$/u);
        held.release();
      }

      await expect(page).toHaveURL(
        new RegExp(`/dashboard/crm/subscribers/${world.exactId}$`, 'u'),
        {
          timeout: 60_000,
        },
      );
      const calls = world.searchCalls();
      expect(calls.length).toBeGreaterThanOrEqual(1);
      expect(calls[0]?.body).toMatchObject({ q: world.documentText });
      expectNoTermInRequests(calls, [world.documentText, encodeURIComponent(world.documentText)]);
      // CA-9 y CA-26: la URL final no lleva el término ni PII.
      for (const value of world.forbidden) {
        expect(page.url()).not.toContain(value);
      }
    });

    test('identificador exacto: «Mejor coincidencia» queda activa y su fila no repite documento, teléfono ni correo (CA-1, CA-17, CA-18, CA-19, CA-29, CA-45)', async ({
      page,
    }) => {
      const world = await setup(page);
      const input = await openDashboard(page);

      await input.fill(world.phoneText);

      const best = groupOf(page, /^Mejor coincidencia/u);
      await expect(best).toBeVisible();
      const option = best.getByRole('option', { name: world.exactTitle });
      await expect(option).toHaveAttribute('aria-selected', 'true');
      await expect(input).toHaveAttribute(
        'aria-activedescendant',
        (await option.getAttribute('id')) ?? '',
      );
      await expect(option).toHaveAccessibleName(/Coincide el teléfono/u);
      // v3 (P-7, CA-25): la fila por identificador solo trae id y nombre; ni documento ni «Sin ubicación».
      await expect(option).not.toContainText(/Doc\. /u);
      await expect(option).not.toContainText(/Sin ubicación|Doc\. no disponible/u);
      // El suscriptor de «Mejor coincidencia» no se repite en el grupo Suscriptores.
      await expect(page.getByRole('option', { name: world.exactTitle })).toHaveCount(1);
      await expect(input).toBeFocused();

      const exposed = await exposedByList(page);
      for (const value of world.forbidden) {
        expect(exposed).not.toContain(value);
      }
      expect(page.url()).not.toContain(world.phoneText.replace(/\D/gu, ''));
      expectNoTermInRequests(world.searchCalls(), [
        world.phoneText,
        encodeURIComponent(world.phoneText),
        world.phoneText.replace(/\D/gu, ''),
      ]);
    });

    test('homónimos: ninguno activo, Enter no navega y las flechas abren el elegido con el foco en el campo (CA-7, CA-13, CA-21)', async ({
      page,
    }) => {
      const world = await setup(page);
      const input = await openDashboard(page);

      await input.fill(world.homonymText);
      const suscriptores = groupOf(page, /^Suscriptores/u);
      const options = suscriptores.getByRole('option', { name: world.homonymTitle });
      await expect(options).toHaveCount(3);
      await expect(groupOf(page, /^Mejor coincidencia/u)).toHaveCount(0);
      // Texto libre (`matchedBy` null): la fila conserva el documento enmascarado (CA-17, CA-45).
      for (let index = 0; index < 3; index += 1) {
        await expect(options.nth(index)).toContainText(/Doc\. ···\d{4}/u);
      }
      // Las flechas recorren todas las opciones en orden de lectura, no solo los homónimos: con la API
      // real el suscriptor «Exacta» comparte el apellido y el servidor lo ordena antes (por nombre).
      const reading = listbox(page).getByRole('option');
      expect(await reading.count()).toBeGreaterThanOrEqual(3);

      // Un solo listbox, apuntado por aria-controls, y ninguna opción activa.
      await expect(listbox(page)).toHaveCount(1);
      await expect(input).toHaveAttribute('aria-expanded', 'true');
      const listboxId = await listbox(page).getAttribute('id');
      await expect(input).toHaveAttribute('aria-controls', listboxId ?? '');
      await expect(input).not.toHaveAttribute('aria-activedescendant', /.+/u);
      await expect(page.locator('[role="option"][aria-selected="true"]')).toHaveCount(0);
      await expect(page.locator('[role="option"] button, [role="option"] a')).toHaveCount(0);

      // Enter sin opción activa no navega.
      const urlBefore = page.url();
      await input.press('Enter');
      await expect(
        page.getByRole('status').filter({ hasText: 'Elige un resultado con las flechas' }),
      ).toHaveCount(1);
      expect(page.url()).toBe(urlBefore);

      // ↓ ↓ activa la segunda; ↑ la primera; ↑ ninguna. El foco DOM nunca sale del campo.
      await input.press('ArrowDown');
      await expect(reading.nth(0)).toHaveAttribute('aria-selected', 'true');
      await input.press('ArrowDown');
      await expect(reading.nth(1)).toHaveAttribute('aria-selected', 'true');
      await expect(input).toHaveAttribute(
        'aria-activedescendant',
        (await reading.nth(1).getAttribute('id')) ?? '',
      );
      await expect(page.locator('[role="option"][aria-selected="true"]')).toHaveCount(1);
      await input.press('ArrowUp');
      await expect(reading.nth(0)).toHaveAttribute('aria-selected', 'true');
      await input.press('ArrowUp');
      await expect(input).not.toHaveAttribute('aria-activedescendant', /.+/u);
      await expect(input).toBeFocused();

      // La opción activa siempre es visible (CA-13).
      await input.press('ArrowDown');
      await expect(reading.nth(0)).toBeInViewport();

      // ↓ Enter abre la elegida por id, sin texto ni PII en la URL.
      await input.press('ArrowDown');
      const chosen = reading.nth(1);
      await expect(chosen).toHaveAttribute('aria-selected', 'true');
      const href = await chosen.getAttribute('href');
      expect(href).toMatch(/^\/dashboard\/crm\/subscribers\/[0-9a-f-]{36}$/u);
      await input.press('Enter');
      await expect(page).toHaveURL(new RegExp(`${href}$`, 'u'), { timeout: 60_000 });
      expect(page.url()).not.toContain(encodeURIComponent(world.homonymText));
    });

    test('Esc cierra la lista y conserva el texto; con la lista cerrada lo borra; ↓ la reabre (spec §8)', async ({
      page,
    }) => {
      const world = await setup(page);
      const input = await openDashboard(page);

      await input.fill(world.homonymText);
      await expect(listbox(page)).toBeVisible();

      await input.press('Escape');
      await expect(listbox(page)).toHaveCount(0);
      await expect(input).toHaveAttribute('aria-expanded', 'false');
      await expect(input).toHaveValue(world.homonymText);
      await expect(input).toBeFocused();

      await input.press('ArrowDown');
      await expect(input).toHaveAttribute('aria-expanded', 'true');
      await expect(listbox(page)).toBeVisible();

      await input.press('Escape');
      await input.press('Escape');
      await expect(input).toHaveValue('');
      await expect(input).toBeFocused();
    });

    test.describe('con puntero táctil', () => {
      // §3.38: «Borrar búsqueda» mide 32 px con puntero fino y 44 con `pointer-coarse`; el objetivo táctil se mide con puntero grueso.
      test.use({ hasTouch: true });

      test('hoja móvil bajo 1024 px: diálogo modal, foco en el campo, Esc devuelve el foco, cierre a 1024 px y objetivos de 44 px (CA-10, CA-12)', async ({
        page,
      }) => {
        const world = await setup(page);
        await page.setViewportSize({ width: 375, height: 812 });
        await page.goto('/dashboard');

        const trigger = page.getByRole('button', { name: 'Buscar', exact: true });
        await expect(trigger).toBeVisible();
        await trigger.click();

        const dialog = page.getByRole('dialog', { name: 'Buscar' });
        await expect(dialog).toBeVisible();
        await expect(dialog).toHaveAttribute('aria-modal', 'true');
        const input = dialog.getByRole('combobox', { name: 'Buscar en el portal' });
        await expect(input).toBeFocused();
        // Una sola instancia: el campo del encabezado de escritorio no existe bajo 1024 px.
        await expect(combobox(page)).toHaveCount(1);

        await input.fill(world.homonymText);
        const options = dialog.getByRole('option');
        await expect(options.first()).toBeVisible();
        for (const box of await Promise.all(
          (await options.all()).map((option) => option.boundingBox()),
        )) {
          expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
        }
        const clear = dialog.getByRole('button', { name: 'Borrar búsqueda' });
        const clearBox = await clear.boundingBox();
        expect(clearBox?.width ?? 0).toBeGreaterThanOrEqual(44);
        expect(clearBox?.height ?? 0).toBeGreaterThanOrEqual(44);

        // Esc cierra y el foco vuelve al botón «Buscar» del encabezado.
        await input.focus();
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
        await expect(trigger).toBeFocused();

        // Al cruzar a 1024 px la hoja abierta se cierra.
        await trigger.click();
        await expect(dialog).toBeVisible();
        await page.setViewportSize({ width: 1100, height: 800 });
        await expect(dialog).toHaveCount(0);
      });
    });

    test('hoja móvil con resultados: Tab y Shift+Tab no salen de la hoja (CA-10)', async ({
      page,
    }) => {
      const world = await setup(page);
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto('/dashboard');
      await page.getByRole('button', { name: 'Buscar', exact: true }).click();

      const dialog = page.getByRole('dialog', { name: 'Buscar' });
      const input = dialog.getByRole('combobox', { name: 'Buscar en el portal' });
      await input.fill(world.homonymText);
      await expect(dialog.getByRole('option').first()).toBeVisible();

      const focusInside = () =>
        dialog.evaluate((element) => ({
          inside: element.contains(document.activeElement),
          active: document.activeElement
            ? `${document.activeElement.tagName.toLowerCase()}[${document.activeElement.getAttribute('aria-label') ?? ''}]`
            : 'ninguno',
        }));
      for (const key of ['Tab', 'Shift+Tab']) {
        for (let step = 0; step < 6; step += 1) {
          await page.keyboard.press(key);
          expect(await focusInside(), `${key} #${step + 1}`).toMatchObject({ inside: true });
        }
      }
    });

    test('hoja móvil: tocar una fila abre el registro por id y cierra la hoja (CA-9, CA-26)', async ({
      page,
    }) => {
      const world = await setup(page);
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto('/dashboard');
      await page.getByRole('button', { name: 'Buscar', exact: true }).click();

      const dialog = page.getByRole('dialog', { name: 'Buscar' });
      const input = dialog.getByRole('combobox', { name: 'Buscar en el portal' });
      await input.fill(world.homonymText);
      const first = dialog.getByRole('option', { name: world.homonymTitle }).first();
      const href = await first.getAttribute('href');
      expect(href).toMatch(/^\/dashboard\/crm\/subscribers\/[0-9a-f-]{36}$/u);
      await first.click();

      await expect(page).toHaveURL(new RegExp(`${href}$`, 'u'), { timeout: 60_000 });
      await expect(dialog).toHaveCount(0);
      expect(page.url()).not.toContain(encodeURIComponent(world.homonymText));
    });

    test('accesibilidad del listbox abierto: sin violaciones WCAG 2.2 AA de axe en el campo ni en la lista', async ({
      page,
    }) => {
      const world = await setup(page);
      const input = await openDashboard(page);
      await input.fill(world.homonymText);
      await expect(groupOf(page, /^Suscriptores/u)).toBeVisible();
      await input.press('ArrowDown');

      const axe = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .include('[role="combobox"]')
        .include('[role="listbox"]')
        .analyze();

      expect(
        axe.violations.map((violation) => ({ id: violation.id, nodes: violation.nodes.length })),
      ).toEqual([]);
    });
  });
}

// ── Modo simulado ────────────────────────────────────────────────────────────

async function setupMock(page: Page): Promise<World & { api: MockApi }> {
  await seedPortalSession(page, { token: buildAccessToken('ADMIN'), tenantSlug: MOCK_TENANT_SLUG });
  const mockApi = await installMockApi(page);
  // ADR-120 ola 8 (D-8): la caja de búsqueda sale de `portal.search.use` y cada grupo, de sus claves,
  // no del rol ADMIN.
  await mockEffectivePermissions(page, {
    userId: 'user-uuid-admin-test',
    role: 'ADMIN',
    effectivePermissions: [...PORTAL_SEARCH_ADMIN_PERMISSIONS, ...CRM_SUBSCRIBER_KEYS.ADMIN],
  });

  return {
    documentText: '10.000.001',
    phoneText: '+57 300 000 0000',
    exactTitle: /Ana Gómez Sintética/u,
    exactId: EXACT_ID,
    homonymText: 'Carlos Pérez',
    homonymTitle: /Carlos Pérez Sintético/u,
    forbidden: [MOCK_DOCUMENT, '10.000.001', MOCK_PHONE, '+57', MOCK_EMAIL],
    hold: mockApi.hold,
    searchCalls: () => mockApi.calls,
    api: mockApi,
  };
}

registerScenarios('API simulada', setupMock);

test.describe('Búsqueda global — API simulada: estados que el servidor real no provoca de forma determinista', () => {
  test.setTimeout(90_000);

  test('texto de 2 caracteres no consulta; con 3 sí, y el campo conserva su contrato (CA-44)', async ({
    page,
  }) => {
    const world = await setupMock(page);
    const input = await openDashboard(page);

    await input.fill('ca');
    await expect(page.getByText('Escribe al menos 3 caracteres.')).toBeVisible();
    // Sin petición: la vista «Ir a» ya está pintada para el texto actual.
    await expect(groupOf(page, /^Ir a|Ventas y atención/u).first()).toBeVisible();
    expect(world.api.calls).toHaveLength(0);

    await input.fill('car');
    await expect.poll(() => world.api.calls.length).toBe(1);
    expect(world.api.calls[0]?.body).toEqual({ q: 'car', limit: 5 });
    expectNoTermInRequests(world.api.calls, ['car=', 'q=']);
    await expect(page.getByText('Escribe al menos 3 caracteres.')).toHaveCount(0);
  });

  test('un fallo parcial solo marca su grupo y «Reintentar» reintenta solo ese grupo (CA-5, CA-24)', async ({
    page,
  }) => {
    const world = await setupMock(page);
    world.api.respond = (body) =>
      body.groups?.[0] === 'ticket'
        ? result(body.q, [group('ticket', [ticket()])])
        : result(body.q, [
            group('subscriber', homonyms().slice(0, 2)),
            failedGroup('ticket'),
            group('opportunity', [
              {
                type: 'opportunity',
                id: uuid(41),
                title: 'Carlos Pérez Oportunidad',
                privacy: 'none',
                status: 'EN_COTIZACION',
                channel: 'WHATSAPP',
                municipality: 'Medellín',
                createdAt: '2026-11-20T15:00:00.000Z',
                matchedBy: null,
              },
            ]),
          ]);
    const input = await openDashboard(page);

    await input.fill('Carlos Pérez');
    // §3.36: el grupo de `ticket` se rotula «Casos» (antes «Tickets»).
    const tickets = groupOf(page, /^Casos/u);
    await expect(
      tickets.getByRole('option', { name: /No pudimos buscar en Casos\..*Reintentar/u }),
    ).toBeVisible();
    await expect(groupOf(page, /^Suscriptores/u).getByRole('option')).toHaveCount(2);
    await expect(groupOf(page, /^Oportunidades/u).getByRole('option')).toHaveCount(1);
    // Un fallo no se disfraza de «sin resultados» ni de error total.
    await expect(page.getByText(/No encontramos resultados/u)).toHaveCount(0);
    await expect(
      page.getByRole('alert').filter({ hasText: 'No pudimos completar la búsqueda' }),
    ).toHaveCount(0);
    expect(world.api.calls).toHaveLength(1);

    // Teclado: ↓ ×3 llega a la fila de error; Enter reintenta solo Casos.
    for (let step = 0; step < 3; step += 1) {
      await input.press('ArrowDown');
    }
    const retry = tickets.getByRole('option');
    await expect(retry).toHaveAttribute('aria-selected', 'true');
    await input.press('Enter');

    await expect.poll(() => world.api.calls.length).toBe(2);
    expect(world.api.calls[1]?.body).toEqual({ q: 'Carlos Pérez', limit: 5, groups: ['ticket'] });
    await expect(tickets.getByRole('option', { name: /TCK-000123/u })).toBeVisible();
    await expect(page.getByText(/No pudimos buscar en Casos/u)).toHaveCount(0);
    // Los demás grupos siguen intactos tras el reintento.
    await expect(groupOf(page, /^Suscriptores/u).getByRole('option')).toHaveCount(2);
    await expect(groupOf(page, /^Oportunidades/u).getByRole('option')).toHaveCount(1);
  });

  test('si fallan todos los grupos se ve el error total con «Reintentar», nunca «sin resultados» (CA-5)', async ({
    page,
  }) => {
    const world = await setupMock(page);
    world.api.respond = (body) =>
      result(body.q, [failedGroup('subscriber'), failedGroup('ticket', 'timeout')]);
    const input = await openDashboard(page);

    await input.fill('Carlos Pérez');
    // §3.38: dentro del panel el `Alert` va sin `role` (la región viva ya lo anuncia); se localiza por su título.
    await expect(
      notice(page, 'No pudimos completar la búsqueda. Revisa tu conexión e inténtalo de nuevo.'),
    ).toBeVisible();
    await expect(searchRoot(page).getByRole('alert')).toHaveCount(0);
    await expect(page.getByText(/No encontramos resultados/u)).toHaveCount(0);
    // §3.38: «Reintentar» del error total es un `Button` del aviso, fuera del listbox (el de un grupo sí es opción).
    await expect(searchRoot(page).getByRole('button', { name: 'Reintentar' })).toHaveCount(1);
  });

  test('el 403 del buscador no pinta aviso ni grupo vacío; «Ir a» sigue disponible (CA-4, CA-23)', async ({
    page,
  }) => {
    const world = await setupMock(page);
    world.api.respond = () => ({
      status: 403,
      body: { code: 'FORBIDDEN', message: 'Sin acceso.' },
    });
    const input = await openDashboard(page);

    await input.fill('suscri');
    await expect(
      groupOf(page, /^Ir a/u).getByRole('option', { name: /Suscriptores/u }),
    ).toBeVisible();
    await expect.poll(() => world.api.calls.length).toBe(1);
    await expect(
      searchRoot(page).getByText(/No pudimos|No encontramos|permiso|acceso/iu),
    ).toHaveCount(0);
    await expect(searchRoot(page).getByRole('alert')).toHaveCount(0);
  });

  test('límite por minuto: frena toda consulta, conserva lo previo, anuncia el mensaje y «Ir a» sigue disponible (CA-46)', async ({
    page,
  }) => {
    const world = await setupMock(page);
    const input = await openDashboard(page);

    await input.fill('Carlos Pérez');
    await expect(groupOf(page, /^Suscriptores/u).getByRole('option')).toHaveCount(3);

    world.api.respond = () => rateLimited('minute', 30);
    await input.fill('Carlos Pérez Sintético');
    const message = 'Hiciste muchas búsquedas seguidas. Podrás volver a buscar en 30 segundos.';
    await expect(notice(page, message)).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: message })).toHaveCount(1);

    // Se conservan los resultados previos, pero ninguno es operable con teclado ni queda activo.
    await expect(groupOf(page, /^Suscriptores/u).getByRole('option')).toHaveCount(3);
    await input.press('ArrowDown');
    await expect(input).not.toHaveAttribute('aria-activedescendant', /.+/u);
    await input.press('Enter');
    await expect(page).toHaveURL(/\/dashboard$/u);

    // Sin reintento automático: ningún texto nuevo (libre o identificador) llega al servidor.
    const callsAtLimit = world.api.calls.length;
    expect(callsAtLimit).toBe(2);
    await input.fill('suscri');
    await expect(
      groupOf(page, /^Ir a/u).getByRole('option', { name: /Suscriptores/u }),
    ).toBeVisible();
    await expect(notice(page, /Podrás volver a buscar en \d+ segundos\./u)).toBeVisible();
    await input.fill('10.000.001');
    await expect(notice(page, /Podrás volver a buscar en \d+ segundos\./u)).toBeVisible();
    expect(world.api.calls).toHaveLength(callsAtLimit);
  });

  test('límite por hora: frena solo identificadores personales y el texto libre sigue buscando (CA-46)', async ({
    page,
  }) => {
    const world = await setupMock(page);
    const input = await openDashboard(page);

    // Como el servidor: solo documento, teléfono y correo cuentan contra la ventana por hora.
    const isPersonalIdentifier = (q: string) =>
      /^[+\d\s().-]{5,}$/u.test(q) || /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(q);
    world.api.respond = (body) =>
      isPersonalIdentifier(body.q) ? rateLimited('hour', 1800) : defaultReply(body);

    await input.fill('10.000.001');
    const message =
      'Llegaste al límite de búsquedas por documento, teléfono o correo. Podrás volver a buscar en 30 minutos. Mientras tanto, «Ir a» sigue disponible.';
    await expect(notice(page, message)).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'Llegaste al límite' })).toHaveCount(1);
    expect(world.api.calls).toHaveLength(1);

    // El texto libre no cuenta contra la ventana por hora: se consulta y trae resultados.
    await input.fill('Carlos Pérez');
    await expect(groupOf(page, /^Suscriptores/u).getByRole('option')).toHaveCount(3);
    await expect(searchRoot(page).getByText(/Llegaste al límite/u)).toHaveCount(0);
    expect(world.api.calls).toHaveLength(2);

    // Otro identificador personal sigue frenado, sin nueva petición ni reintento automático.
    await input.fill('+57 300 000 0000');
    await expect(
      notice(page, /Llegaste al límite de búsquedas por documento, teléfono o correo\./u),
    ).toBeVisible();
    expect(world.api.calls).toHaveLength(2);

    // Un identificador que no es personal (ticket) tampoco queda frenado.
    await input.fill('TCK-000123');
    await expect(
      groupOf(page, /^Mejor coincidencia/u).getByRole('option', { name: /TCK-000123/u }),
    ).toBeVisible();
    expect(world.api.calls).toHaveLength(3);
  });
});

// ── Grupo «Usuarios» (ADR-119 D5, spec §4.4, B11) ────────────────────────────

const USER_ID = uuid(41);
const USER_EMAIL = 'marta.sintetica@example.invalid';
const USER_TERM = 'Marta Operadora';

const userItem = () => ({
  type: 'user',
  id: USER_ID,
  title: 'Marta Operadora Sintética',
  role: 'ADMIN',
  status: 'ACTIVE',
  matchedBy: null,
});

/** Rutas que solo necesita la pantalla de usuarios; se registran después de `setupMock`, que quedan primero. */
async function installUsersScreenMocks(page: Page): Promise<void> {
  await page.route('**/api/v1/**', async (route) => {
    const { pathname } = new URL(route.request().url());
    const method = route.request().method();
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

    if (method === 'GET' && pathname.endsWith(`/users/${USER_ID}`)) {
      await json({
        data: {
          id: USER_ID,
          email: USER_EMAIL,
          role: 'ADMIN',
          status: 'ACTIVE',
          firstName: 'Marta',
          lastName: 'Operadora Sintética',
          mfaEnabled: false,
          mfaRequired: false,
          emailVerified: true,
          lastLoginAt: null,
          createdAt: '2026-01-15T10:00:00Z',
        },
      });
      return;
    }
    if (
      method === 'GET' &&
      pathname.endsWith(`/access-control/users/${USER_ID}/effective-permissions`)
    ) {
      await json({
        data: {
          userId: USER_ID,
          role: 'ADMIN',
          effectivePermissions: [],
          recoveryPermissions: [],
          profileSources: [],
        },
      });
      return;
    }
    if (method === 'GET' && pathname.endsWith('/users')) {
      await json({
        data: {
          data: [],
          meta: {
            nextCursor: null,
            total: 0,
            totalIsEstimate: false,
            page: null,
            limit: 20,
            totalPages: null,
            hasMore: false,
            mode: 'cursor',
            capabilities: { randomAccess: false, sortableFields: [] },
            sort: null,
          },
        },
      });
      return;
    }
    if (method === 'GET' && /\/access-control\/(permissions|profiles)$/u.test(pathname)) {
      await json({
        data: pathname.endsWith('/profiles')
          ? []
          : { version: 'MOD00_ACCESS_V1', permissions: [], compatibilityMatrix: {} },
      });
      return;
    }
    await route.fallback();
  });
}

test.describe('Búsqueda global — API simulada: grupo Usuarios (B11)', () => {
  test.setTimeout(90_000);

  test('un administrador busca un usuario interno, lo elige con flechas y Enter y se abre su ficha sin PII en la URL', async ({
    page,
  }) => {
    const world = await setupMock(page);
    await installUsersScreenMocks(page);
    // ADR-120 ola 7 (D-8, D-9): el grupo «Usuarios» y la ficha salen de las claves, no del rol ADMIN.
    await mockEffectivePermissions(page, {
      userId: 'user-uuid-admin-test',
      role: 'ADMIN',
      effectivePermissions: [
        'portal.search.use',
        'users.read',
        'users.export',
        'users.security.read',
        'users.data.manage',
        'users.manage',
        ...CRM_SUBSCRIBER_KEYS.ADMIN,
      ],
    });
    world.api.respond = (body) => result(body.q, [group('user', [userItem()])]);
    const input = await openDashboard(page);

    await input.fill(USER_TERM);

    const usuarios = groupOf(page, /^Usuarios/u);
    await expect(usuarios).toBeVisible();
    const option = usuarios.getByRole('option', { name: /Marta Operadora Sintética/u });
    await expect(option).toHaveCount(1);
    await expect(option).toContainText('Administrador');
    await expect(option).toContainText('Activo');

    // La fila no expone correo ni valores crudos del enum, ni en el texto ni en atributos.
    const exposed = await exposedByList(page);
    expect(exposed).not.toContain(USER_EMAIL);
    expect(exposed).not.toContain('@');
    expect(exposed).not.toMatch(/\bADMIN\b/u);
    expect(exposed).not.toMatch(/\bACTIVE\b/u);

    // Teclado: con un homónimo de «Ir a» antes o después, se avanza hasta la opción de usuario.
    await expect(input).toBeFocused();
    const total = await listbox(page).getByRole('option').count();
    for (let step = 0; step < total; step += 1) {
      await input.press('ArrowDown');
      if ((await option.getAttribute('aria-selected')) === 'true') break;
    }
    await expect(option).toHaveAttribute('aria-selected', 'true');
    await expect(input).toHaveAttribute(
      'aria-activedescendant',
      (await option.getAttribute('id')) ?? '',
    );
    await expect(input).toBeFocused();
    await input.press('Enter');

    // Se abre la ficha de ese usuario y `?abrir=` no queda en la URL.
    const dialog = page.getByRole('dialog', { name: 'Editar usuario' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(USER_EMAIL)).toBeVisible();
    await expect(page).toHaveURL(/\/dashboard\/users$/u);
    for (const value of [USER_EMAIL, 'Marta', encodeURIComponent(USER_TERM), 'abrir', USER_ID]) {
      expect(page.url()).not.toContain(value);
    }
    expectNoTermInRequests(world.api.calls, [USER_TERM, encodeURIComponent(USER_TERM), USER_EMAIL]);
  });

  // Qué busca cada rol con los permisos de su plantilla: sus claves y su menú. Desde la ola 7 de
  // ADR-120 ya no hay techo de rol (`PORTAL_SEARCH_REQUIRED_ROLES_BY_GROUP` quedó vacío) y Usuarios
  // sale de `users.read`; SUPPORT, HR y AUDITOR dejaron de llevarla en su plantilla (D7.2), así que
  // ninguno ve Usuarios en el menú ni lo busca. Suscriptores sale de `crm.subscribers.list`.
  // Auditoría tiene la ficha (`read`) pero no el listado, y talento humano no recibe ninguna clave de
  // Suscriptores (P-1): sin Suscriptores tampoco.
  const rolesWithUsersModule = [
    {
      role: 'SUPPORT',
      permissions: ['portal.search.use', ...CRM_SUBSCRIBER_KEYS.SUPPORT],
      subscribersInMenu: true,
      // Con `crm.contracts.read` y `crm.expedientes.list` de su plantilla (ADR-120 ola 5): los contratos viajan
      // con los suscriptores y la ayuda no los nombra aparte (`buildHelpText`).
      help: /^Busca suscriptores y oportunidades, o ve directo a un módulo\.$/u,
    },
    {
      // Auditoría busca contratos (`crm.contracts.read`) y oportunidades (`crm.expedientes.list`), no suscriptores.
      role: 'AUDITOR',
      permissions: ['portal.search.use', ...CRM_SUBSCRIBER_KEYS.AUDITOR],
      subscribersInMenu: false,
      help: /^Busca contratos y oportunidades, o ve directo a un módulo\.$/u,
    },
  ] as const;

  for (const { role, permissions, subscribersInMenu, help: expectedHelp } of rolesWithUsersModule) {
    test(`${role}: sin el módulo Usuarios en «Ir a» ni el grupo «Usuarios» en la búsqueda`, async ({
      page,
    }) => {
      const world = await setupMock(page);
      await seedPortalSession(page, {
        token: buildAccessToken(role),
        tenantSlug: MOCK_TENANT_SLUG,
      });
      await page.route('**/api/v1/auth/me', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              sub: 'user-uuid-admin-test',
              email: 'aabbccdd11223344',
              role,
              tenantId: 'tenant-uuid-test',
              schemaName: 'tenant_test_isp',
              jti: `jti-busqueda-${role.toLowerCase()}`,
              type: 'tenant',
            },
          }),
        });
      });
      await mockEffectivePermissions(page, {
        userId: 'user-uuid-admin-test',
        role,
        effectivePermissions: [...permissions],
      });
      const input = await openDashboard(page);

      // Sin `users.read` el menú no le ofrece el módulo Usuarios.
      await input.fill('usu');
      await expect(listbox(page).getByRole('option', { name: /^Usuarios/u })).toHaveCount(0);

      await input.fill('suscri');
      await expect(
        groupOf(page, /^Ir a/u).getByRole('option', { name: /^Suscriptores/u }),
      ).toHaveCount(subscribersInMenu ? 1 : 0);

      await input.fill('Carlos Pérez');
      // El servidor real omite el grupo a quien no tiene `users.read`; la lista tampoco lo pinta.
      await expect.poll(() => world.api.calls.length).toBeGreaterThanOrEqual(1);
      await expect(groupOf(page, /^Usuarios/u)).toHaveCount(0);
      expect((await exposedByList(page)).toLowerCase()).not.toContain('/dashboard/users?abrir=');

      // La ayuda (campo vacío) nombra solo lo que el rol puede buscar, nunca «usuarios».
      await input.fill('');
      await expect(searchRoot(page).locator('p', { hasText: /^(Busca|Ve directo)/u })).toHaveText(
        expectedHelp,
      );
    });
  }

  // Talento humano no recibe `portal.search.use` en su plantilla (ADR-120 ola 8, D-8): el
  // encabezado no le ofrece la caja ni el botón móvil, y no sale ninguna consulta.
  test('HR: sin `portal.search.use` el encabezado no ofrece la búsqueda', async ({ page }) => {
    const world = await setupMock(page);
    await seedPortalSession(page, { token: buildAccessToken('HR'), tenantSlug: MOCK_TENANT_SLUG });
    await page.route('**/api/v1/auth/me', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            sub: 'user-uuid-admin-test',
            email: 'aabbccdd11223344',
            role: 'HR',
            tenantId: 'tenant-uuid-test',
            schemaName: 'tenant_test_isp',
            jti: 'jti-busqueda-hr',
            type: 'tenant',
          },
        }),
      });
    });
    // Plantilla de HR tras la ola 7: el conjunto no queda vacío (evita el filtrado estático).
    await mockEffectivePermissions(page, {
      userId: 'user-uuid-admin-test',
      role: 'HR',
      effectivePermissions: ['settings.read', 'privacy.reference.read', 'organization.sites.read'],
    });
    await page.goto('/dashboard');

    // El grupo «Administración» del menú solo aparece con los permisos ya resueltos: antes, la
    // ausencia de la caja no se distingue de «cargando».
    await expect(page.getByText('Administración', { exact: true })).toBeVisible();
    await expect(combobox(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Buscar', exact: true })).toHaveCount(0);
    expect(world.api.calls).toHaveLength(0);
  });
});

// ── Modo real ────────────────────────────────────────────────────────────────

const LIVE_ENV = {
  E2E_TENANT_SLUG: process.env.E2E_TENANT_SLUG,
  E2E_TENANT_ADMIN_EMAIL: process.env.E2E_TENANT_ADMIN_EMAIL,
  E2E_TENANT_ADMIN_PASSWORD: process.env.E2E_TENANT_ADMIN_PASSWORD,
  E2E_TECH_EMAIL: process.env.E2E_TECH_EMAIL,
  E2E_TECH_PASSWORD: process.env.E2E_TECH_PASSWORD,
};
const liveMissing = Object.entries(LIVE_ENV)
  .filter(([, value]) => !value?.trim())
  .map(([name]) => name);

interface LiveWorld extends World {
  adminToken: string;
  techToken: string;
}

/** Siembra una sola vez por proceso de worker, con la primera página que la pida. */
let liveWorldPromise: Promise<LiveWorld> | null = null;

function trackLiveSearch(page: Page): SearchCall[] {
  const calls: SearchCall[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.endsWith('/portal/search')) {
      calls.push({
        method: request.method(),
        url: request.url(),
        body: request.postDataJSON() as SearchBody,
      });
    }
  });
  return calls;
}

/**
 * Texto de autorización vigente del tenant operativo. Un tenant recién creado (R4.1) no trae
 * ninguno y el alta de suscriptores lo exige: si la consulta responde 404 con
 * PRIVACY_LEGAL_TEXT_NOT_PUBLISHED se publica uno sintético (publicar lo deja vigente); si existe, se
 * reutiliza. No depende de que otra spec lo haya sembrado antes.
 */
async function ensureAuthorizationText(page: Page, token: string): Promise<{ id: string }> {
  const path = '/privacy/legal-texts/current?type=AUTORIZACION';
  const current = await raw(page, token, 'GET', path);
  const body: unknown = await current.json().catch(() => ({}));
  if (current.ok()) return unwrap<{ id: string }>(body);
  const code = (body as { code?: unknown }).code;
  expect(
    current.status() === 404 && code === 'PRIVACY_LEGAL_TEXT_NOT_PUBLISHED',
    `API GET ${path}: HTTP ${current.status()} code=${typeof code === 'string' ? code : '-'}`,
  ).toBe(true);
  return api<{ id: string }>(page, token, 'POST', '/privacy/legal-texts', {
    type: 'AUTORIZACION',
    version: `qa-busq-${randomUUID().replace(/-/gu, '').slice(0, 12)}`,
    content: 'Texto de autorización sintético para la prueba E2E de búsqueda global.',
  });
}

async function seedLiveWorld(page: Page): Promise<LiveWorld> {
  const admin = await login(
    page,
    LIVE_ENV.E2E_TENANT_ADMIN_EMAIL!,
    LIVE_ENV.E2E_TENANT_ADMIN_PASSWORD!,
  );
  const tech = await login(page, LIVE_ENV.E2E_TECH_EMAIL!, LIVE_ENV.E2E_TECH_PASSWORD!);
  const legal = await ensureAuthorizationText(page, admin.token);

  // Identificadores ficticios derivados de la corrida: documento de 8 dígitos y teléfono móvil de 10.
  const tag = randomUUID().replace(/-/gu, '').slice(0, 6);
  const seed = Number.parseInt(tag, 16);
  const documentDigits = String(70_000_000 + (seed % 9_000_000));
  const phoneDigits = `300${String(seed % 10_000_000).padStart(7, '0')}`;
  const email = `qa-busqueda-${tag}@example.invalid`;
  const surname = `Qa${tag}`;

  // `POST /crm/subscribers` deja al suscriptor en LEAD sin servicio y la búsqueda solo lista a quien
  // ya tuvo uno (LISTED_SUBSCRIBER_SCOPE_SQL): cada alta recibe un contrato activo por HTTP, como
  // en portal-network-provisioning-live (plan del catálogo, ciclo activo y `/activate`).
  const plan = await api<{ id: string; name: string }>(
    page,
    admin.token,
    'POST',
    '/commercial/catalog/plans',
    {
      name: `Plan QA búsqueda ${tag}`,
      vatConcept: 'INTERNET_ACCESS',
      technology: 'FTTH',
      downloadSpeedMbps: 300,
      uploadSpeedMbps: 100,
      installationRule: 'ON_DEMAND',
    },
  );
  // El alta exige la tarifa vigente del segmento (`expectedMonthlyPrice`): el plan necesita una.
  await api(page, admin.token, 'POST', `/commercial/catalog/${plan.id}/prices`, {
    customerSegment: 'RESIDENTIAL',
    basePrice: '55000.00',
    installationFee: '0',
  });
  const cycles = await api<Array<{ active?: unknown; cycleDay?: unknown }>>(
    page,
    admin.token,
    'GET',
    '/crm/billing-cycles',
  );
  const billingCycleDay = cycles.find(
    (cycle) => cycle.active === true && Number.isInteger(cycle.cycleDay),
  )?.cycleDay;
  if (typeof billingCycleDay !== 'number') {
    throw new Error('El catálogo no contiene un ciclo de facturación activo para el fixture.');
  }

  const create = async (data: Record<string, unknown>) => {
    const subscriber = await api<{ id: string }>(page, admin.token, 'POST', '/crm/subscribers', {
      personType: 'NATURAL',
      customerSegment: 'RESIDENTIAL',
      documentType: 'CC',
      stratum: 4,
      address: `Dirección sintética ${tag}`,
      vatResponsibility: 'NO_RESPONSABLE',
      rutResponsibilities: [],
      authorizationChannel: 'PRESENCIAL',
      authorizations: [
        { purpose: 'TRATAMIENTO_CONTRACTUAL', granted: true, legalTextId: legal.id },
      ],
      ...data,
    });
    const contract = await api<{ id: string }>(
      page,
      admin.token,
      'POST',
      `/crm/subscribers/${subscriber.id}/contracts`,
      {
        subscriberId: subscriber.id,
        planId: plan.id,
        expectedMonthlyPrice: 55000,
        alias: `Servicio QA búsqueda ${tag}`,
        serviceUsage: 'RESIDENTIAL',
        installationStratum: 3,
        installationAddress: `Dirección sintética ${tag}`,
        installationCity: 'Bogotá',
        installationDepartment: 'Cundinamarca',
        installationPostalCode: '110111',
      },
    );
    const active = await api<{ status: string }>(
      page,
      admin.token,
      'POST',
      `/crm/contracts/${contract.id}/activate`,
      { billingCycleDay },
    );
    expect(active.status).toBe('ACTIVE');
    return subscriber;
  };

  const exact = await create({
    firstName: 'Exacta',
    lastName: `Sintética ${surname}`,
    documentNumber: documentDigits,
    phone: phoneDigits,
    email,
    city: 'Bogotá',
    department: 'Cundinamarca',
  });
  const cities: Array<[string, string]> = [
    ['Bogotá', 'Cundinamarca'],
    ['Medellín', 'Antioquia'],
    ['Cali', 'Valle del Cauca'],
  ];
  for (const [index, [city, department]] of cities.entries()) {
    await create({
      firstName: 'Homónimo',
      lastName: surname,
      documentNumber: String(60_000_000 + ((seed + index + 1) % 9_000_000)),
      email: `qa-homonimo-${index}-${tag}@example.invalid`,
      city,
      department,
    });
  }

  const dotted = `${documentDigits.slice(0, 2)}.${documentDigits.slice(2, 5)}.${documentDigits.slice(5)}`;
  return {
    adminToken: admin.token,
    techToken: tech.token,
    documentText: dotted,
    phoneText: `${phoneDigits.slice(0, 3)} ${phoneDigits.slice(3, 6)} ${phoneDigits.slice(6)}`,
    exactTitle: new RegExp(`Exacta Sintética ${surname}`, 'u'),
    exactId: exact.id,
    homonymText: surname,
    homonymTitle: new RegExp(`Homónimo ${surname}`, 'u'),
    forbidden: [documentDigits, dotted, phoneDigits, email],
    searchCalls: () => [],
  };
}

function getLiveWorld(page: Page): Promise<LiveWorld> {
  liveWorldPromise ??= seedLiveWorld(page);
  return liveWorldPromise;
}

async function setupLive(page: Page): Promise<World> {
  const world = await getLiveWorld(page);
  await seedPortalSession(page, { token: world.adminToken, tenantSlug: LIVE_TENANT_SLUG! });
  const calls = trackLiveSearch(page);
  return { ...world, searchCalls: () => calls };
}

registerScenarios('API real', setupLive, { skip: () => liveMissing.length > 0 });

test.describe('Búsqueda global — API real: permisos', () => {
  test.skip(liveMissing.length > 0, `Faltan variables E2E_*: ${liveMissing.join(', ')}.`);
  test.setTimeout(90_000);

  test('un técnico no ve Suscriptores aunque busque su nombre, y la red no muestra 403 (CA-4, CA-23)', async ({
    page,
  }) => {
    const world = await getLiveWorld(page);
    await seedPortalSession(page, { token: world.techToken, tenantSlug: LIVE_TENANT_SLUG! });
    const input = await openDashboard(page);

    const [response] = await Promise.all([
      page.waitForResponse((candidate) =>
        new URL(candidate.url()).pathname.endsWith('/portal/search'),
      ),
      input.fill(world.homonymText),
    ]);
    // El servidor omite los grupos sin permiso: ni 403, ni grupo vacío, ni error, ni pista.
    expect(response.status()).toBe(200);
    await expect(page.getByRole('status')).toContainText(/Sin resultados|resultado/u);
    await expect(groupOf(page, /^Suscriptores/u)).toHaveCount(0);
    await expect(groupOf(page, /^Contratos/u)).toHaveCount(0);
    await expect(page.getByText(/No pudimos buscar/u)).toHaveCount(0);
    const exposed = await exposedByList(page);
    for (const value of world.forbidden) {
      expect(exposed).not.toContain(value);
    }
  });
});
