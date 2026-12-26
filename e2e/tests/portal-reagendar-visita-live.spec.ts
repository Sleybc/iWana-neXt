/**
 * Reagendar visitas con API, worker y base reales (paquete C1, ola 6 de adopción de flujos).
 *
 * Las pruebas con red simulada no ven un desajuste de contrato (p. ej. `expectedUpdatedAt`): aquí el
 * diálogo real habla con el servidor real. Se prueba desde el detalle y desde «⋯» de la Lista:
 * día, hora y responsable de una visita con orden (visita, orden e historial), el choque 409 con la
 * hora correcta, la visita cambiada por otra persona (dos pestañas), la persona inactiva, la orden
 * en curso y CA-RG-28 y 29. Datos sintéticos: técnicos propios de cada prueba, que se dan de baja.
 */
import { randomUUID } from 'node:crypto';
import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { API_PREFIX, TENANT_SLUG, headers, login, raw, unwrap } from './helpers/cierre-venta-live';
import { seedPortalSession } from './helpers/portal-session';
import { chooseSelectOption } from './helpers/select-option';

const ADMIN_EMAIL = process.env.E2E_TENANT_ADMIN_EMAIL;
const ADMIN_PASSWORD = process.env.E2E_TENANT_ADMIN_PASSWORD;
const missingEnv = Object.entries({
  E2E_TENANT_SLUG: TENANT_SLUG,
  E2E_TENANT_ADMIN_EMAIL: ADMIN_EMAIL,
  E2E_TENANT_ADMIN_PASSWORD: ADMIN_PASSWORD,
})
  .filter(([, value]) => !value?.trim())
  .map(([name]) => name);

type Dict = Record<string, unknown>;
interface Technician {
  id: string;
  name: string;
  email: string;
  password: string;
}
interface Slot {
  day: string;
  start: string;
  end: string;
  /** Hora local de inicio, `HH:mm`. */
  startTime: string;
}
interface Visit {
  eventId: string;
  title: string;
  workOrderId: string | null;
  executionOrderId: string | null;
}

const REASON = 'El cliente pidió el cambio';

async function body<T>(response: Awaited<ReturnType<Page['request']['fetch']>>): Promise<T> {
  return unwrap<T>(await response.json().catch(() => ({})));
}

async function call<T>(
  page: Page,
  token: string,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  path: string,
  data?: unknown,
  extra: Record<string, string> = {},
): Promise<{ status: number; code: string | null; data: T }> {
  const response = await page.request.fetch(API_PREFIX + path, {
    method,
    headers: { ...headers(token), ...extra },
    ...(data !== undefined ? { data } : {}),
  });
  const parsed = await response.json().catch(() => ({}));
  const code = (parsed as { code?: unknown })?.code;
  return {
    status: response.status(),
    code: typeof code === 'string' ? code : null,
    data: unwrap<T>(parsed),
  };
}

async function ok<T>(
  page: Page,
  token: string,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  path: string,
  data?: unknown,
  extra: Record<string, string> = {},
): Promise<T> {
  const result = await call<T>(page, token, method, path, data, extra);
  expect(
    result.status >= 200 && result.status < 300,
    `API ${method} ${path}: HTTP ${result.status} code=${result.code ?? '-'}`,
  ).toBe(true);
  return result.data;
}

/** Técnico sintético con rol y perfil de técnico, agendable. */
async function createTechnician(page: Page, admin: string, label: string, tag: string) {
  const email = `reag-${label}-${tag}@example.invalid`.toLowerCase();
  const password = `Qv9!${randomUUID().replaceAll('-', '')}zA`;
  const created = await ok<{ id: string }>(
    page,
    admin,
    'POST',
    '/users',
    {
      email,
      role: 'TECHNICIAN',
      password,
      firstName: 'Reag',
      lastName: `${label.toUpperCase()}${tag.toUpperCase()}`,
      jobTitle: 'Fixture de reagendar',
      mfaRequired: false,
      isOperationalResource: true,
    },
    { 'Idempotency-Key': `reag-${label}-${tag}` },
  );
  // Una cuenta nueva queda pendiente de verificación; solo una activa es agendable.
  await ok(
    page,
    admin,
    'PATCH',
    `/users/${created.id}`,
    { status: 'ACTIVE' },
    { 'Idempotency-Key': `reag-act-${label}-${tag}` },
  );
  const profiles = await ok<Dict[]>(page, admin, 'GET', '/access-control/profiles');
  const profile = profiles.find((item) => item['name'] === 'Acceso estándar Técnico');
  expect(typeof profile?.['id'], 'perfil de técnico').toBe('string');
  await ok(page, admin, 'PUT', `/access-control/users/${created.id}/profiles`, {
    profileIds: [profile!['id']],
  });
  return {
    id: created.id,
    name: `Reag ${label.toUpperCase()}${tag.toUpperCase()}`,
    email,
    password,
  } satisfies Technician;
}

/** Los primeros `count` días laborables con ventana abierta de al menos 4 h, desde mañana. */
async function openSlots(page: Page, admin: string, technicianId: string, count: number) {
  const slots: Slot[] = [];
  for (let offset = 1; offset <= 40 && slots.length < count; offset += 1) {
    const day = new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    const window = await ok<Dict>(page, admin, 'POST', '/wfm/operating-window/resolve', {
      dateLocal: day,
      technicianId,
    });
    const match = (value: unknown) => /^(\d{2}):(\d{2})/u.exec(String(value));
    const from = match(window['startTime']);
    const to = match(window['endTime']);
    if (window['status'] !== 'OPEN' || !from || !to) continue;
    // Mañana a las 09:00 o, si la ventana abre más tarde, a su apertura.
    const startMin = Math.max(Number(from[1]) * 60 + Number(from[2]), 9 * 60);
    const endMin = Number(to[1]) * 60 + Number(to[2]);
    if (endMin - startMin < 240) continue;
    const at = (minutes: number) =>
      `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
    slots.push({
      day,
      startTime: at(startMin),
      start: `${day}T${at(startMin)}:00-05:00`,
      end: `${day}T${at(startMin + 60)}:00-05:00`,
    });
  }
  expect(slots, `días con ventana abierta (se necesitan ${count})`).toHaveLength(count);
  return slots;
}

/** Misma visita en otra hora del mismo día. */
const shifted = (slot: Slot, hours: number): Slot => {
  const [h, m] = slot.startTime.split(':').map(Number) as [number, number];
  const at = (minutes: number) =>
    `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  const startMin = h * 60 + m + hours * 60;
  return {
    day: slot.day,
    startTime: at(startMin),
    start: `${slot.day}T${at(startMin)}:00-05:00`,
    end: `${slot.day}T${at(startMin + 60)}:00-05:00`,
  };
};

async function createVisit(
  page: Page,
  admin: string,
  tech: Technician,
  slot: Slot,
  title: string,
  withOrder: boolean,
): Promise<Visit> {
  const request = await ok<{ id: string }>(page, admin, 'POST', '/wfm/visit-requests', {
    originContext: 'MANUAL',
    originLabel: title,
    workType: 'INSTALLATION',
    title,
    description: 'Trabajo sintético de reagendar.',
    address: 'Calle sintética 1',
    municipality: 'Bogotá',
    sector: 'Sector de prueba',
    latitude: 4.711,
    longitude: -74.072,
  });
  const scheduled = await ok<Dict>(
    page,
    admin,
    'POST',
    `/wfm/visit-requests/${request.id}/schedule`,
    {
      scheduledStartAt: slot.start,
      scheduledEndAt: slot.end,
      assignedUserId: tech.id,
      createWorkOrder: withOrder,
      ...(withOrder ? { workOrderSummary: `Orden ${title}` } : {}),
    },
  );
  const eventId = scheduled['scheduleEventId'];
  expect(typeof eventId, 'la agenda dejó la visita').toBe('string');
  if (withOrder) {
    expect(typeof scheduled['executionOrderId'], 'la agenda dejó la orden').toBe('string');
  }
  return {
    eventId: eventId as string,
    title,
    workOrderId: typeof scheduled['workOrderId'] === 'string' ? scheduled['workOrderId'] : null,
    executionOrderId:
      typeof scheduled['executionOrderId'] === 'string' ? scheduled['executionOrderId'] : null,
  };
}

const readEvent = (page: Page, admin: string, id: string) =>
  ok<
    Dict & {
      scheduledStartAt: string;
      scheduledEndAt: string;
      assignedUserId: string;
      status: string;
      updatedAt: string;
    }
  >(page, admin, 'GET', `/wfm/events/${id}`);
const readOrder = (page: Page, admin: string, id: string) =>
  ok<{
    assignee?: { id: string };
    status: string;
    schedule: { window: { startAt: string } | null };
  }>(page, admin, 'GET', `/tasks/execution-orders/${id}`);
const readHistory = (page: Page, admin: string, id: string) =>
  ok<Dict[]>(page, admin, 'GET', `/wfm/events/${id}/reschedules`);

const instant = (value: unknown) => new Date(String(value)).getTime();

// ---------------------------------------------------------------------------------------------
// Diálogo real
// ---------------------------------------------------------------------------------------------

const dialogOf = (page: Page) => page.getByRole('dialog', { name: 'Reagendar visita' });
const dateButton = (dialog: Locator) => dialog.getByRole('button', { name: 'Fecha de visita' });
const timeField = (dialog: Locator) => dialog.getByRole('combobox', { name: 'Hora de llegada' });
const assigneeField = (dialog: Locator) =>
  dialog.getByRole('combobox', { name: 'Responsable de agenda' });
const submitButton = (dialog: Locator) =>
  dialog.getByRole('button', { name: 'Reagendar', exact: true });
const blockOf = (page: Page, title: string, from?: string) =>
  page.getByRole('button', {
    name: new RegExp(`^${from ?? String.raw`\d\d:\d\d`} a \\d\\d:\\d\\d, ${title},`),
  });

async function pickTime(page: Page, dialog: Locator, value: string) {
  await timeField(dialog).click();
  await page.getByRole('listbox').getByRole('option', { name: value, exact: true }).click();
  await expect(timeField(dialog)).toContainText(value);
}

async function pickDate(page: Page, dialog: Locator, dayKey: string) {
  const trigger = dateButton(dialog);
  await trigger.click();
  const popover = page.locator(`[id="${await trigger.getAttribute('aria-controls')}"]`);
  const cell = popover.locator(`[data-day="${dayKey}"] button`);
  for (let step = 0; step < 3 && (await cell.count()) === 0; step += 1) {
    await popover
      .getByRole('button', { name: /siguiente/i })
      .first()
      .click();
  }
  await cell.click();
  await expect(trigger).toContainText(
    `${dayKey.slice(8, 10)}/${dayKey.slice(5, 7)}/${dayKey.slice(0, 4)}`,
  );
}

async function pickReason(page: Page, dialog: Locator) {
  await chooseSelectOption(page, dialog, 'Motivo', REASON);
  await expect(dialog.getByRole('combobox', { name: 'Motivo' })).toContainText(REASON);
}

async function openAgenda(page: Page, day: string, view: 'day' | 'list' = 'day') {
  await page.goto(`/dashboard/scheduling/agenda?view=day&fromDate=${day}`);
  await expect(page.getByRole('grid')).toBeVisible({ timeout: 60_000 });
  if (view === 'list') {
    await page.getByRole('radio', { name: 'Lista', exact: true }).click();
    await expect(page.getByRole('table')).toBeVisible();
  }
}

type Entry = 'detalle' | 'lista';

/** Abre el diálogo desde el detalle (bloque) o desde «⋯» de la Lista. */
async function openDialog(page: Page, entry: Entry, title: string): Promise<Locator> {
  if (entry === 'detalle') {
    await blockOf(page, title).click();
    const drawer = page.getByRole('dialog', { name: title });
    await expect(drawer).toBeVisible();
    await drawer.getByRole('button', { name: 'Reagendar', exact: true }).click();
  } else {
    await page.getByRole('radio', { name: 'Lista', exact: true }).click();
    await expect(page.getByRole('table')).toBeVisible();
    await page.getByRole('button', { name: `Más acciones de ${title}`, exact: true }).click();
    await page.getByRole('menuitem', { name: 'Reagendar', exact: true }).click();
  }
  const dialog = dialogOf(page);
  await expect(dialog).toBeVisible();
  return dialog;
}

const rescheduleRequest = (page: Page) =>
  page.waitForRequest(
    (request) =>
      request.method() === 'POST' && /\/wfm\/events\/[^/]+\/reschedule$/u.test(request.url()),
  );

async function signIn(page: Page, email: string, password: string) {
  const session = await login(page, email, password);
  await seedPortalSession(page, { token: session.token, tenantSlug: TENANT_SLUG! });
  return session;
}

// ---------------------------------------------------------------------------------------------

test.describe('Reagendar visitas con servidor real (live)', () => {
  test.skip(missingEnv.length > 0, `Entorno E2E real omitido; faltan: ${missingEnv.join(', ')}.`);
  test.describe.configure({ mode: 'serial' });

  let tag = '';
  const created: Technician[] = [];
  let admin = '';

  test.beforeEach(async ({ page }) => {
    tag = randomUUID().replaceAll('-', '').slice(0, 8);
    const session = await signIn(page, ADMIN_EMAIL!, ADMIN_PASSWORD!);
    admin = session.token;
  });

  test.afterEach(async ({ page }) => {
    // Baja de los técnicos de la prueba; los ya dados de baja responden 404 y no importan.
    for (const tech of created.splice(0).reverse()) {
      await page.request.delete(`${API_PREFIX}/users/${tech.id}`, { headers: headers(admin) });
    }
  });

  async function pair(page: Page) {
    const a = await createTechnician(page, admin, 'a', tag);
    created.push(a);
    const b = await createTechnician(page, admin, 'b', tag);
    created.push(b);
    return { a, b };
  }

  for (const entry of ['detalle', 'lista'] as const) {
    test(`día, hora y responsable de una visita con orden, desde ${entry === 'detalle' ? 'el detalle' : '«⋯» de la Lista'}: visita, orden e historial (CA-RG-11, 13, 14, 27, 28, 29)`, async ({
      page,
    }) => {
      const { a, b } = await pair(page);
      const [first, second] = await openSlots(page, admin, a.id, 2);
      const title = `E2E reagendar ${tag} ${entry}`;
      const visit = await createVisit(page, admin, a, first!, title, true);
      const before = await readEvent(page, admin, visit.eventId);
      expect(before.status).toBe('SCHEDULED');
      expect((await readOrder(page, admin, visit.executionOrderId!)).assignee?.id).toBe(a.id);

      // CA-RG-28 (control): el hueco de B en el día nuevo se ofrece antes de reagendar.
      const target = shifted(second!, 1);
      const offered = async () =>
        (
          await ok<Dict[]>(page, admin, 'POST', '/wfm/schedule-recommendations', {
            workType: 'INSTALLATION',
            durationMinutes: 60,
            windowStartAt: target.start,
            windowEndAt: target.end,
            candidateUserIds: [b.id],
            maxResults: 20,
          })
        ).filter(
          (item) =>
            item['technicianId'] === b.id &&
            instant(item['scheduledStartAt']) === instant(target.start),
        );
      expect(await offered(), 'el hueco se ofrece antes de reagendar').toHaveLength(1);

      await openAgenda(page, first!.day);
      const dialog = await openDialog(page, entry, title);
      await expect(dialog).toContainText('Ahora:');
      await pickDate(page, dialog, second!.day);
      await pickTime(page, dialog, target.startTime);
      await chooseSelectOption(page, dialog, 'Responsable de agenda', b.name);
      await pickReason(page, dialog);
      const sent = rescheduleRequest(page);
      await submitButton(dialog).click();
      const request = await sent;
      const response = await request.response();
      expect(response?.status(), 'respuesta del servidor').toBeLessThan(300);

      // Contrato: el cuerpo lleva la versión leída y el responsable solo porque cambió.
      const payload = request.postDataJSON() as Dict;
      expect(Object.keys(payload).sort()).toEqual(
        [
          'assignedUserId',
          'expectedUpdatedAt',
          'reason',
          'scheduledEndAt',
          'scheduledStartAt',
        ].sort(),
      );
      expect(instant(payload['expectedUpdatedAt'])).toBe(instant(before.updatedAt));
      expect(instant(payload['scheduledStartAt'])).toBe(instant(target.start));
      expect(instant(payload['scheduledEndAt'])).toBe(instant(target.end));
      expect(payload['assignedUserId']).toBe(b.id);
      expect(payload['reason']).toBe(REASON);

      await expect(dialog).toHaveCount(0);
      await expect(page.getByText('Visita reagendada', { exact: true })).toHaveCount(1);

      // Visita, orden e historial quedan juntos (CA-RG-27, 29).
      const after = await readEvent(page, admin, visit.eventId);
      expect(instant(after.scheduledStartAt)).toBe(instant(target.start));
      expect(instant(after.scheduledEndAt)).toBe(instant(target.end));
      expect(after.assignedUserId).toBe(b.id);
      expect(after.status, 'CA-RG-28: conserva su estado').toBe('SCHEDULED');
      expect(instant(after.updatedAt)).toBeGreaterThan(instant(before.updatedAt));
      const order = await readOrder(page, admin, visit.executionOrderId!);
      expect(order.assignee?.id, 'CA-RG-29: la orden cambia con la visita').toBe(b.id);
      const history = await readHistory(page, admin, visit.eventId);
      expect(history).toHaveLength(1);
      expect(history[0]).toMatchObject({
        reason: REASON,
        fromAssignedUserId: a.id,
        toAssignedUserId: b.id,
      });
      expect(instant(history[0]!['fromStartAt'])).toBe(instant(first!.start));
      expect(instant(history[0]!['toStartAt'])).toBe(instant(target.start));

      // CA-RG-28: la pantalla muestra la visita en su sitio nuevo, a nombre de B y Programada.
      await openAgenda(page, second!.day);
      await expect(blockOf(page, title, target.startTime)).toHaveAccessibleName(
        new RegExp(`${b.name}, Programada`),
      );

      // CA-RG-28: B queda bloqueado en ese hueco: no se ofrece, y no se puede crear otra visita encima.
      expect(await offered(), 'el hueco ya no se ofrece').toHaveLength(0);
      // Crear otra visita encima: el servidor la rechaza (400 sin código, como siempre).
      const other = await ok<{ id: string }>(page, admin, 'POST', '/wfm/visit-requests', {
        originContext: 'MANUAL',
        originLabel: `E2E encima ${tag}`,
        workType: 'INSTALLATION',
        title: `E2E encima ${tag}`,
        address: 'Calle sintética 2',
        municipality: 'Bogotá',
        sector: 'Sector de prueba',
      });
      const create = await call<Dict>(
        page,
        admin,
        'POST',
        `/wfm/visit-requests/${other.id}/schedule`,
        {
          scheduledStartAt: target.start,
          scheduledEndAt: target.end,
          assignedUserId: b.id,
        },
      );
      expect(create.status, 'crear otra visita encima de la reagendada').toBe(400);
      // Reagendar otra visita de B encima: 409 con la franja ocupada.
      const elsewhere = shifted(second!, 3);
      const neighbour = await createVisit(page, admin, b, elsewhere, `E2E vecina ${tag}`, false);
      const move = await call<Dict>(
        page,
        admin,
        'POST',
        `/wfm/events/${neighbour.eventId}/reschedule`,
        {
          scheduledStartAt: target.start,
          scheduledEndAt: target.end,
          reason: REASON,
          expectedUpdatedAt: (await readEvent(page, admin, neighbour.eventId)).updatedAt,
        },
      );
      expect(move.status).toBe(409);
      expect(move.code).toBe('SCHEDULE_EVENT_CONFLICT');
    });
  }

  test('choque 409 del servidor: dice la franja de la otra visita en la hora de la empresa y se corrige (CA-RG-15, 21)', async ({
    page,
  }) => {
    const { a } = await pair(page);
    const [first] = await openSlots(page, admin, a.id, 1);
    const title = `E2E choque ${tag}`;
    const visit = await createVisit(page, admin, a, first!, title, false);
    await openAgenda(page, first!.day);
    const dialog = await openDialog(page, 'detalle', title);
    const clashing = shifted(first!, 2);
    await pickTime(page, dialog, clashing.startTime);
    await pickReason(page, dialog);

    // Otra persona agenda esa franja mientras el diálogo está abierto: el cliente aún no la conoce.
    await createVisit(page, admin, a, clashing, `E2E otra ${tag}`, false);
    const sent = rescheduleRequest(page);
    await submitButton(dialog).click();
    const response = await (await sent).response();
    expect(response?.status()).toBe(409);
    expect(((await response!.json()) as Dict)['code']).toBe('SCHEDULE_EVENT_CONFLICT');

    const alert = dialog.getByRole('alert');
    await expect(alert).toHaveText(
      `Choca con otra visita de ${a.name}, de ${clashing.startTime} a ${shifted(clashing, 1).startTime}. Elige otra hora u otro responsable.`,
    );
    await expect(timeField(dialog)).toBeFocused();
    expect(instant((await readEvent(page, admin, visit.eventId)).scheduledStartAt)).toBe(
      instant(first!.start),
    );

    const free = shifted(first!, 3);
    await pickTime(page, dialog, free.startTime);
    await expect(alert).toHaveCount(0);
    await submitButton(dialog).click();
    await expect(dialog).toHaveCount(0);
    expect(instant((await readEvent(page, admin, visit.eventId)).scheduledStartAt)).toBe(
      instant(free.start),
    );
  });

  test('visita cambiada por otra persona (dos pestañas): «Actualizar visita» y el segundo envío lleva la versión nueva (CA-RG-16)', async ({
    page,
    context,
  }) => {
    const { a } = await pair(page);
    const [first] = await openSlots(page, admin, a.id, 1);
    const title = `E2E dos pestañas ${tag}`;
    const visit = await createVisit(page, admin, a, first!, title, true);
    const stale = await readEvent(page, admin, visit.eventId);

    // Pestaña 1: abre el diálogo y elige una hora.
    await openAgenda(page, first!.day);
    const dialog = await openDialog(page, 'detalle', title);
    const mine = shifted(first!, 3);
    await pickTime(page, dialog, mine.startTime);
    await pickReason(page, dialog);

    // Pestaña 2 (otra persona): reagenda la misma visita a otra hora desde su pantalla.
    const second = await (context as BrowserContext).newPage();
    await openAgenda(second, first!.day);
    const dialog2 = await openDialog(second, 'detalle', title);
    const theirs = shifted(first!, 2);
    await pickTime(second, dialog2, theirs.startTime);
    await pickReason(second, dialog2);
    await submitButton(dialog2).click();
    await expect(dialog2).toHaveCount(0);
    await second.close();
    const changed = await readEvent(page, admin, visit.eventId);
    expect(instant(changed.updatedAt)).toBeGreaterThan(instant(stale.updatedAt));

    // Pestaña 1 envía con la versión vieja.
    const firstTry = rescheduleRequest(page);
    await submitButton(dialog).click();
    const attempt = await firstTry;
    expect(instant((attempt.postDataJSON() as Dict)['expectedUpdatedAt'])).toBe(
      instant(stale.updatedAt),
    );
    const response = await attempt.response();
    expect(response?.status()).toBe(409);
    expect(((await response!.json()) as Dict)['code']).toBe('SCHEDULE_EVENT_CHANGED');

    await expect(dialog.getByRole('alert')).toContainText(
      `Otra persona cambió esta visita mientras la revisabas. Ahora está el`,
    );
    await expect(dialog.getByRole('alert')).toContainText(
      `de ${theirs.startTime} a ${shifted(theirs, 1).startTime} con ${a.name}.`,
    );
    const refresh = dialog.getByRole('button', { name: 'Actualizar visita' });
    await expect(refresh).toBeFocused();
    await refresh.click();
    await expect(dialog).toContainText(`${theirs.startTime} a ${shifted(theirs, 1).startTime}`);
    await expect(timeField(dialog)).toContainText(mine.startTime);

    const secondTry = rescheduleRequest(page);
    await submitButton(dialog).click();
    const retry = await secondTry;
    expect(instant((retry.postDataJSON() as Dict)['expectedUpdatedAt'])).toBe(
      instant(changed.updatedAt),
    );
    expect((await retry.response())?.status()).toBeLessThan(300);
    await expect(dialog).toHaveCount(0);

    expect(instant((await readEvent(page, admin, visit.eventId)).scheduledStartAt)).toBe(
      instant(mine.start),
    );
    expect(await readHistory(page, admin, visit.eventId)).toHaveLength(2);
  });

  test('persona inactiva: el servidor la rechaza, el texto nombra a la persona y se guarda con otra (CA-RG-14)', async ({
    page,
  }) => {
    const { a, b } = await pair(page);
    const [first] = await openSlots(page, admin, a.id, 1);
    const title = `E2E inactiva ${tag}`;
    const visit = await createVisit(page, admin, a, first!, title, true);
    await openAgenda(page, first!.day);
    const dialog = await openDialog(page, 'detalle', title);
    const target = shifted(first!, 1);
    await pickTime(page, dialog, target.startTime);
    await chooseSelectOption(page, dialog, 'Responsable de agenda', b.name);
    await pickReason(page, dialog);

    // B se da de baja con el diálogo abierto.
    const removal = await page.request.delete(`${API_PREFIX}/users/${b.id}`, {
      headers: headers(admin),
    });
    expect(removal.status()).toBe(204);

    const sent = rescheduleRequest(page);
    await submitButton(dialog).click();
    const response = await (await sent).response();
    expect(response?.status()).toBe(400);
    expect(((await response!.json()) as Dict)['code']).toBe('SCHEDULE_ASSIGNEE_NOT_ELIGIBLE');
    await expect(
      dialog.getByText(`${b.name} no puede recibir visitas. Elige otro responsable.`),
    ).toBeVisible();
    await expect(assigneeField(dialog)).toBeFocused();
    const unchanged = await readEvent(page, admin, visit.eventId);
    expect(unchanged.assignedUserId).toBe(a.id);
    expect((await readOrder(page, admin, visit.executionOrderId!)).assignee?.id).toBe(a.id);

    // Con A de vuelta se guarda, y la orden sigue con A.
    await chooseSelectOption(page, dialog, 'Responsable de agenda', a.name);
    const retry = rescheduleRequest(page);
    await submitButton(dialog).click();
    expect(Object.keys((await retry).postDataJSON() as Dict)).not.toContain('assignedUserId');
    await expect(dialog).toHaveCount(0);
    expect(instant((await readEvent(page, admin, visit.eventId)).scheduledStartAt)).toBe(
      instant(target.start),
    );
  });

  test('orden en curso: la pantalla no ofrece «Reagendar» y el servidor tampoco la reagenda (CA-RG-29)', async ({
    page,
    browser,
  }) => {
    const { a } = await pair(page);
    const [first] = await openSlots(page, admin, a.id, 1);
    const title = `E2E en curso ${tag}`;
    const visit = await createVisit(page, admin, a, first!, title, true);
    // Contexto aparte: el inicio de sesión del técnico reemplazaría las cookies de la persona que usa la pantalla.
    const techContext = await browser.newContext();
    const techPage = await techContext.newPage();
    const technician = await login(techPage, a.email, a.password);
    await techContext.close();
    const orderNow = await ok<{ version: number }>(
      page,
      technician.token,
      'GET',
      `/tasks/execution-orders/${visit.executionOrderId}`,
    );
    const started = await call<Dict>(
      page,
      technician.token,
      'POST',
      `/tasks/execution-orders/${visit.executionOrderId}/start`,
      {},
      { 'Idempotency-Key': `reag-start-${tag}`, 'If-Match': String(orderNow.version) },
    );
    expect(started.status, `iniciar la orden (código ${started.code ?? '-'})`).toBeLessThan(300);
    expect((await readOrder(page, admin, visit.executionOrderId!)).status).toBe('IN_PROGRESS');

    await openAgenda(page, first!.day);
    await blockOf(page, title).click();
    const drawer = page.getByRole('dialog', { name: title });
    // La visita pasa a «en curso» después que la orden (lo hace el worker): valen los dos motivos.
    await expect(drawer).toContainText(
      /No se puede reagendar(: la orden vinculada ya está en curso| mientras la visita está en progreso)\./u,
    );
    await expect(drawer.getByRole('button', { name: 'Reagendar', exact: true })).toHaveCount(0);

    // Ese cambio mueve `updatedAt`: se espera antes de leer la versión para que no cambie en medio.
    await expect
      .poll(async () => (await readEvent(page, admin, visit.eventId)).status)
      .toBe('IN_PROGRESS');
    const current = await readEvent(page, admin, visit.eventId);
    const rejected = await call<Dict>(
      page,
      admin,
      'POST',
      `/wfm/events/${visit.eventId}/reschedule`,
      {
        scheduledStartAt: shifted(first!, 1).start,
        scheduledEndAt: shifted(first!, 2).start,
        reason: REASON,
        expectedUpdatedAt: current.updatedAt,
      },
    );
    expect(rejected.status).toBe(409);
    expect(rejected.code).toBe('SCHEDULE_EVENT_NOT_RESCHEDULABLE');
    expect(instant((await readEvent(page, admin, visit.eventId)).scheduledStartAt)).toBe(
      instant(first!.start),
    );
  });
});
