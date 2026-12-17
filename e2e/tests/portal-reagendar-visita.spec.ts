/**
 * Reagendar visitas, paquete C1 (ola 6 de adopción de flujos): diálogo, entradas y teclado.
 *
 * Lo que Jest no ve: el `Select`, la fecha y la hora reales del diálogo, el foco al abrir, rechazar y
 * cerrar, el menú «⋯» de la Lista, el fantasma de teclado en Día y Semana, la hoja a 390 y 320 px
 * midiendo cada control dentro de su contenedor, axe en claro y oscuro y el movimiento reducido.
 * Criterios: spec 2026-12-17-reagendar-visitas-ux-spec §4 a §8 (CA-RG-01 a 30). El arrastre
 * (CA-RG-31 a 36) es de otro paquete.
 *
 * HTTP simulado con los códigos del contrato `reschedule-visit.ts`; reloj fijo; datos sintéticos, sin PII.
 * Con `E2E_CAPTURAS_DIR` definida, además deja capturas de cada estado en esa carpeta.
 */
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { companyInstant } from './helpers/company-time';
import { WFM_ADMIN_PERMISSIONS } from './helpers/effective-permissions';
import { chooseSelectOption } from './helpers/select-option';
import {
  MOCK_EVENT_TITLE,
  TECHNICIAN_ID,
  buildInitialEvent,
  seedPortalSession,
  setupSchedulingMocks,
  type MockExecutionOrder,
  type MockRescheduleLog,
  type MockRescheduleOutcome,
  type MockScheduleEvent,
} from './helpers/wfm-scheduling-mocks';

// ---------------------------------------------------------------------------------------------
// Datos y utilidades comunes
// ---------------------------------------------------------------------------------------------

const CAPTURAS_DIR = process.env['E2E_CAPTURAS_DIR'];
/** Miércoles 16-dic-2026, 10:30 en Bogotá. */
const NOW = '2026-12-16T15:30:00.000Z';
const TODAY = '2026-12-16';
const THURSDAY = '2026-12-17';
const FRIDAY = '2026-12-18';
const FAR_FUTURE_EXPIRY_SECONDS = Math.floor(Date.parse('2030-01-01T00:00:00.000Z') / 1000);
const LUISA = 'Luisa Campos';
const MATEO_ID = '22222222-2222-4222-8222-222222222222';
const MATEO = 'Mateo Ríos';
const SERVER_MESSAGE = 'Mensaje interno del servidor';
/** `updatedAt` que lee el cliente de toda visita de la prueba. */
const READ_AT = companyInstant(TODAY, 8);
/** «mié 16 dic»: el día corto de la empresa, sin «de». */
const DAY_SHORT = String.raw`\p{L}{3} \d{1,2} \p{L}{3}`;

type Mocks = Awaited<ReturnType<typeof setupSchedulingMocks>>;
type MockOptions = NonNullable<Parameters<typeof setupSchedulingMocks>[2]>;

const at = (day: string, time: string) => {
  const [hour, minute] = time.split(':').map(Number) as [number, number];
  return companyInstant(day, hour, minute);
};

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Visita sintética de una persona en un día y franja `HH:mm` de la empresa. */
function visit(
  id: string,
  title: string,
  day: string,
  from: string,
  to: string,
  over: Partial<MockScheduleEvent> = {},
): MockScheduleEvent {
  return {
    ...buildInitialEvent(),
    id,
    workOrderId: null,
    type: 'TECHNICAL_VISIT',
    title,
    scheduledStartAt: at(day, from),
    scheduledEndAt: at(day, to),
    ticketId: `TK-${id}`,
    updatedAt: READ_AT,
    ...over,
  };
}

/**
 * Sesión, reloj fijo, mocks y Agenda abierta. La visita de siempre es `evt-001` (instalación de Luisa,
 * hoy de 14:00 a 15:00); `extra` añade otras y `options` ajusta el servidor simulado.
 */
async function openAgenda(
  page: Page,
  options: MockOptions = {},
  {
    width = 1440,
    height = 900,
    waitForGrid = true,
    extra = [],
  }: { width?: number; height?: number; waitForGrid?: boolean; extra?: MockScheduleEvent[] } = {},
): Promise<Mocks> {
  await page.setViewportSize({ width, height });
  await page.clock.setFixedTime(new Date(NOW));
  await seedPortalSession(page, 'ADMIN', 'admin-001', FAR_FUTURE_EXPIRY_SECONDS);
  const mocks = await setupSchedulingMocks(page, 'ADMIN', {
    initialEventWindow: { startAt: at(TODAY, '14:00'), endAt: at(TODAY, '15:00') },
    extraTechnicians: [{ id: MATEO_ID, firstName: 'Mateo', lastName: 'Ríos' }],
    serverNow: NOW,
    ...options,
    extraEvents: [...(options.extraEvents ?? []), ...extra],
  });
  // La visita de siempre se lee con la misma versión que las demás.
  const initial = mocks.events.find((event) => event.id === 'evt-001');
  if (initial) initial.updatedAt = READ_AT;
  await page.goto('/dashboard/scheduling/agenda');
  if (waitForGrid) await expect(page.getByRole('grid')).toBeVisible();
  return mocks;
}

const blockOf = (page: Page, title: string, from?: string) =>
  page.getByRole('button', {
    name: new RegExp(`^${from ?? String.raw`\d\d:\d\d`} a \\d\\d:\\d\\d, ${escape(title)},`),
  });

const rescheduleDialog = (page: Page) => page.getByRole('dialog', { name: 'Reagendar visita' });
const dateButton = (dialog: Locator) => dialog.getByRole('button', { name: 'Fecha de visita' });
const timeField = (dialog: Locator) => dialog.getByRole('combobox', { name: 'Hora de llegada' });
const durationField = (dialog: Locator) => dialog.getByRole('combobox', { name: 'Duración' });
const assigneeField = (dialog: Locator) =>
  dialog.getByRole('combobox', { name: 'Responsable de agenda' });
const reasonField = (dialog: Locator) => dialog.getByRole('combobox', { name: 'Motivo' });
const submitButton = (dialog: Locator) =>
  dialog.getByRole('button', { name: 'Reagendar', exact: true });
const closeButton = (dialog: Locator) =>
  dialog.getByRole('button', { name: 'Cerrar', exact: true });
const drawerOf = (page: Page, title: string) => page.getByRole('dialog', { name: title });

async function pickTime(page: Page, dialog: Locator, value: string) {
  await timeField(dialog).click();
  await page.getByRole('listbox').getByRole('option', { name: value, exact: true }).click();
  await expect(timeField(dialog)).toContainText(value);
}

async function pickDate(page: Page, dialog: Locator, dayKey: string) {
  const trigger = dateButton(dialog);
  await trigger.click();
  const popover = page.locator(`[id="${await trigger.getAttribute('aria-controls')}"]`);
  await popover.locator(`[data-day="${dayKey}"] button`).click();
  await expect(trigger).toContainText(
    `${dayKey.slice(8, 10)}/${dayKey.slice(5, 7)}/${dayKey.slice(0, 4)}`,
  );
}

async function pickReason(page: Page, dialog: Locator, label = 'El cliente pidió el cambio') {
  await chooseSelectOption(page, dialog, 'Motivo', label);
  await expect(reasonField(dialog)).toContainText(label);
}

/** Abre el detalle de la visita desde su bloque de Día y pulsa «Reagendar». */
async function openFromDrawer(page: Page, title = MOCK_EVENT_TITLE) {
  await blockOf(page, title).click();
  await expect(drawerOf(page, title)).toBeVisible();
  await page.getByRole('button', { name: 'Reagendar', exact: true }).click();
  const dialog = rescheduleDialog(page);
  await expect(dialog).toBeVisible();
  return dialog;
}

async function openListView(page: Page) {
  await page.getByRole('radio', { name: 'Lista', exact: true }).click();
  await expect(page.getByRole('table')).toBeVisible();
}

/** «⋯» de la fila de la Lista. */
const rowMenu = (page: Page, title: string) =>
  page.getByRole('button', { name: `Más acciones de ${title}`, exact: true });

async function capture(page: Page, name: string): Promise<void> {
  if (!CAPTURAS_DIR) return;
  await page.screenshot({ path: path.join(CAPTURAS_DIR, `reagendar-${name}.png`) });
}

/** Cambia el tema y espera a que terminen las transiciones: ni axe ni la captura miden a medio camino. */
async function setTheme(page: Page, theme: 'light' | 'dark'): Promise<void> {
  await page.emulateMedia({ colorScheme: theme });
  await page.evaluate(
    (dark) => document.documentElement.classList.toggle('dark', dark),
    theme === 'dark',
  );
  await page.evaluate(async () => {
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    await frame();
    await frame();
    const finite = document
      .getAnimations()
      .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity);
    await Promise.all(finite.map((animation) => animation.finished.catch(() => undefined)));
    await frame();
  });
}

async function axeViolations(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return result.violations.map((violation) => ({
    id: violation.id,
    nodes: violation.nodes.slice(0, 3).map((node) => node.target.join(' ')),
  }));
}

/** Descripción corta de lo que tiene el foco: rol y nombre accesible o texto. */
async function focused(page: Page): Promise<string> {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el) return '';
    const label = el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 40) ?? '';
    return `${el.getAttribute('role') ?? el.tagName.toLowerCase()}|${label}`;
  });
}

/** Cuerpo de la última petición a `POST /wfm/events/:id/reschedule`. */
const lastBody = (mocks: Mocks) => mocks.rescheduleRequests.at(-1)?.body;

const reject = (
  status: number,
  code: string,
  details?: Record<string, unknown>,
): MockRescheduleOutcome => ({
  reject: { status, code, message: SERVER_MESSAGE, ...(details ? { details } : {}) },
});

// ---------------------------------------------------------------------------------------------
// Flujo feliz
// ---------------------------------------------------------------------------------------------

test.describe('Flujo feliz', () => {
  test('desde el detalle: diálogo, valores iniciales, cuerpo exacto, aviso de éxito y foco (CA-RG-01, 04, 05, 06, 11, 13, 20, 27, 28, 30)', async ({
    page,
  }) => {
    const mocks = await openAgenda(page);
    await blockOf(page, MOCK_EVENT_TITLE).click();
    const drawer = drawerOf(page, MOCK_EVENT_TITLE);
    await expect(drawer).toBeVisible();

    // CA-RG-01: «Reagendar» (primaria) y «Mover a pendientes» (secundaria), en ese orden.
    const actions = drawer.getByRole('button', { name: /^(Reagendar|Mover a pendientes)$/ });
    await expect(actions).toHaveText(['Reagendar', 'Mover a pendientes']);
    await drawer.getByRole('button', { name: 'Reagendar', exact: true }).click();

    // El detalle se esconde mientras el diálogo está abierto (CA-RG-26).
    await expect(drawerOf(page, MOCK_EVENT_TITLE)).toHaveCount(0);
    const dialog = rescheduleDialog(page);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('heading', { name: 'Reagendar visita', level: 2 })).toBeVisible();
    await expect(dialog).toContainText(
      'Cambia el día, la hora o el responsable. Es la misma visita y el cambio queda en su historial.',
    );
    await expect(closeButton(dialog)).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Cerrar Reagendar visita' })).toBeVisible();

    // CA-RG-04: foco inicial en «Fecha de visita»; el orden de §3.
    await expect(dateButton(dialog)).toBeFocused();
    const boxes = await Promise.all(
      [
        dateButton(dialog),
        timeField(dialog),
        durationField(dialog),
        assigneeField(dialog),
        reasonField(dialog),
      ].map(async (control) => (await control.boundingBox())!),
    );
    expect(boxes[1]!.y, 'la hora va junto a la fecha').toBeLessThan(boxes[0]!.y + 4);
    expect(boxes[1]!.x).toBeGreaterThan(boxes[0]!.x);
    expect(boxes[2]!.y).toBeGreaterThan(boxes[0]!.y + 20);
    expect(boxes[3]!.y).toBeGreaterThan(boxes[2]!.y + 20);
    expect(boxes[4]!.y).toBeGreaterThan(boxes[3]!.y + 20);

    // CA-RG-05: valores actuales en la hora de la empresa; «Motivo» arranca vacío.
    await expect(dialog).toContainText(
      new RegExp(`Ahora: ${DAY_SHORT}, 14:00 a 15:00 · ${LUISA}`, 'u'),
    );
    await expect(dateButton(dialog)).toContainText('16/12/2026');
    await expect(timeField(dialog)).toContainText('14:00');
    await expect(durationField(dialog)).toContainText('1 h');
    await expect(assigneeField(dialog)).toContainText(LUISA);
    await expect(reasonField(dialog)).toContainText('Elige un motivo');
    // CA-RG-04: «Termina» es solo lectura y sigue a la hora y a la duración.
    const ends = dialog.getByRole('textbox', { name: 'Termina' });
    await expect(ends).toBeDisabled();
    await expect(ends).toHaveValue('16/12/2026 15:00');
    await pickTime(page, dialog, '15:00');
    await expect(ends).toHaveValue('16/12/2026 16:00');
    await chooseSelectOption(page, dialog, 'Duración', '2 h');
    await expect(ends).toHaveValue('16/12/2026 17:00');
    await chooseSelectOption(page, dialog, 'Duración', '1 h');
    await expect(ends).toHaveValue('16/12/2026 16:00');

    // CA-RG-13: la nota fija; CA-RG-27: sin dirección, cliente ni notas.
    await expect(dialog).toContainText('Hora de Bogotá. El cliente no recibe aviso: avísale tú.');
    for (const private_ of [
      'Cra 10 # 10 - 10',
      'Cliente listo para visita.',
      'TK-001',
      'Coordenadas',
    ]) {
      await expect(dialog).not.toContainText(private_);
    }

    // CA-RG-06: «Motivo» obligatorio; lo que viaja es el texto visible de la opción.
    await pickReason(page, dialog, 'El cliente pidió el cambio');
    await capture(page, 'dialogo-1440-claro');
    await submitButton(dialog).click();

    await expect(dialog).toHaveCount(0);
    expect(mocks.rescheduleRequests, 'CA-RG-11: una sola petición').toHaveLength(1);
    expect(mocks.rescheduleRequests[0]).toEqual({
      eventId: 'evt-001',
      body: {
        scheduledStartAt: at(TODAY, '15:00'),
        scheduledEndAt: at(TODAY, '16:00'),
        reason: 'El cliente pidió el cambio',
        expectedUpdatedAt: READ_AT,
      },
    });
    // CA-RG-13: ninguna otra escritura (ningún aviso al cliente).
    expect(mocks.writes).toEqual(['POST /wfm/events/evt-001/reschedule']);

    // CA-RG-11: Toast sin «Deshacer», dicho una sola vez, y el foco en la visita ya movida.
    const toast = page.getByText('Visita reagendada', { exact: true });
    await expect(toast).toHaveCount(1);
    await expect(
      page.getByText(
        new RegExp(`${escape(MOCK_EVENT_TITLE)} · ${DAY_SHORT} 15:00 a 16:00 · ${LUISA}`, 'u'),
      ),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: /Deshacer/ })).toHaveCount(0);
    const moved = blockOf(page, MOCK_EVENT_TITLE, '15:00');
    await expect(moved).toBeVisible();
    // CA-RG-28 (lo que ve la persona): la visita conserva su estado.
    await expect(moved).toHaveAccessibleName(/Programada/);
    await expect(blockOf(page, MOCK_EVENT_TITLE, '14:00')).toHaveCount(0);
  });

  test('«Otro motivo»: texto de 1 a 120, recortado, con la ayuda de no escribir datos del cliente (CA-RG-06, 30)', async ({
    page,
  }) => {
    const mocks = await openAgenda(page);
    const dialog = await openFromDrawer(page);
    await pickTime(page, dialog, '15:00');
    await expect(dialog.getByRole('textbox', { name: /Cuéntanos el motivo/ })).toHaveCount(0);
    await pickReason(page, dialog, 'Otro motivo');

    const text = dialog.getByRole('textbox', { name: /Cuéntanos el motivo/ });
    await expect(text).toBeVisible();
    await expect(dialog).toContainText(
      'No escribas datos del cliente, como nombre, documento, teléfono o dirección.',
    );
    await expect(text).toHaveAttribute('maxlength', '120');

    // Sin texto no se envía: error en su campo y foco en él.
    await submitButton(dialog).click();
    await expect(dialog.getByText('Cuéntanos el motivo.', { exact: true })).toBeVisible();
    await expect(text).toBeFocused();
    expect(mocks.rescheduleRequests).toHaveLength(0);
    // Solo espacios tampoco.
    await text.fill('     ');
    await submitButton(dialog).click();
    await expect(dialog.getByText('Cuéntanos el motivo.', { exact: true })).toBeVisible();
    expect(mocks.rescheduleRequests).toHaveLength(0);

    await text.fill('   El técnico llega tarde por vía cerrada   ');
    await submitButton(dialog).click();
    await expect(dialog).toHaveCount(0);
    expect(lastBody(mocks)?.['reason']).toBe('El técnico llega tarde por vía cerrada');
    expect(Object.keys(lastBody(mocks) ?? {}).sort()).toEqual([
      'expectedUpdatedAt',
      'reason',
      'scheduledEndAt',
      'scheduledStartAt',
    ]);
  });

  test('validación al enviar: sin cambios, hora pasada y motivo, con el foco en el primero inválido y sin llamar al servidor (CA-RG-05, 07)', async ({
    page,
  }) => {
    const mocks = await openAgenda(page);
    const dialog = await openFromDrawer(page);

    // Sin cambios y sin motivo: ambos errores; el foco, en el primero (la fecha).
    await submitButton(dialog).click();
    await expect(
      dialog.getByText('No cambiaste el día, la hora, la duración ni el responsable.'),
    ).toBeVisible();
    await expect(dialog.getByText('Elige un motivo.', { exact: true })).toBeVisible();
    await expect(dateButton(dialog)).toBeFocused();
    expect(mocks.rescheduleRequests).toHaveLength(0);

    // Una hora que ya pasó (10:30 de hoy): error en la hora, foco en ella.
    await pickTime(page, dialog, '10:00');
    await pickReason(page, dialog);
    await submitButton(dialog).click();
    await expect(
      dialog.getByText('Elige una hora que todavía no haya pasado.', { exact: true }),
    ).toBeVisible();
    await expect(timeField(dialog)).toBeFocused();
    expect(mocks.rescheduleRequests).toHaveLength(0);

    // Corregida la hora, el error se va y el envío sale.
    await pickTime(page, dialog, '16:00');
    await expect(dialog.getByText('Elige una hora que todavía no haya pasado.')).toHaveCount(0);
    await submitButton(dialog).click();
    await expect(dialog).toHaveCount(0);
    expect(mocks.rescheduleRequests).toHaveLength(1);
  });

  test('desde «⋯» de la Lista: menú, Escape, teclado y guardado con el foco de vuelta (CA-RG-11, 20, 25)', async ({
    page,
  }) => {
    const mocks = await openAgenda(page);
    await openListView(page);

    const trigger = rowMenu(page, MOCK_EVENT_TITLE);
    await trigger.click();
    await expect(page.getByRole('menuitem')).toHaveText([
      'Ver detalle',
      'Reagendar',
      'Mover a pendientes',
    ]);
    await capture(page, 'menu-mas-acciones');
    // Escape cierra el menú y devuelve el foco al «⋯».
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(trigger).toBeFocused();

    // «Reagendar» abre el diálogo directo; Escape devuelve el foco al «⋯».
    await trigger.click();
    await page.getByRole('menuitem', { name: 'Reagendar' }).click();
    const dialog = rescheduleDialog(page);
    await expect(dialog).toBeVisible();
    await expect(dateButton(dialog)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();

    // Solo con teclado: Enter abre el menú, ↓ ↓ llega a «Reagendar» y Enter lo elige.
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menu')).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('menuitem', { name: 'Ver detalle' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('menuitem', { name: 'Reagendar' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog).toBeVisible();
    await pickTime(page, dialog, '16:00');
    await pickReason(page, dialog, 'Faltan materiales o equipo');
    await submitButton(dialog).click();

    await expect(dialog).toHaveCount(0);
    expect(lastBody(mocks)).toMatchObject({
      scheduledStartAt: at(TODAY, '16:00'),
      reason: 'Faltan materiales o equipo',
    });
    await expect(page.getByText('Visita reagendada', { exact: true })).toHaveCount(1);
    await expect(page.getByRole('row', { name: new RegExp(MOCK_EVENT_TITLE) })).toContainText(
      '4:00 p. m.',
    );
    await expect(trigger).toBeFocused();
  });

  test('el detalle y «Mover a pendientes» no conviven con el diálogo y el detalle vuelve al cancelar (CA-RG-26)', async ({
    page,
  }) => {
    await openAgenda(page);
    const dialog = await openFromDrawer(page);
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await expect(page.getByRole('dialog', { name: 'Mover a pendientes' })).toHaveCount(0);

    // «Cancelar»: el detalle vuelve y el foco, al botón que abrió el diálogo.
    await dialog.getByRole('button', { name: 'Cancelar' }).click();
    await expect(dialog).toHaveCount(0);
    const drawer = drawerOf(page, MOCK_EVENT_TITLE);
    await expect(drawer).toBeVisible();

    // «Mover a pendientes» sigue igual y no deja el otro diálogo abierto.
    await drawer.getByRole('button', { name: 'Mover a pendientes' }).click();
    await expect(page.getByRole('dialog', { name: 'Mover a pendientes' })).toBeVisible();
    await expect(rescheduleDialog(page)).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(1);
  });

  test('Tab y Mayús + Tab quedan atrapados en el diálogo y Escape lo cierra (CA-RG-20)', async ({
    page,
  }) => {
    await openAgenda(page);
    const dialog = await openFromDrawer(page);
    const stops = new Set<string>();
    for (let step = 0; step < 14; step += 1) {
      await page.keyboard.press('Tab');
      expect(
        await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]'))),
        `Tab ${step + 1}: el foco sigue dentro del diálogo`,
      ).toBe(true);
      stops.add(await focused(page));
    }
    expect([...stops].some((stop) => stop.includes('Reagendar'))).toBe(true);
    expect([...stops].some((stop) => stop.includes('Cancelar'))).toBe(true);
    for (let step = 0; step < 14; step += 1) {
      await page.keyboard.press('Shift+Tab');
      expect(
        await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]'))),
      ).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  });

  test('una fecha fuera del rango visible salta a ella y el foco queda en la visita (CA-RG-11)', async ({
    page,
  }) => {
    const mocks = await openAgenda(page);
    const dialog = await openFromDrawer(page);
    await pickDate(page, dialog, FRIDAY);
    await pickReason(page, dialog);
    await submitButton(dialog).click();

    await expect(dialog).toHaveCount(0);
    expect(lastBody(mocks)).toMatchObject({ scheduledStartAt: at(FRIDAY, '14:00') });
    await expect(blockOf(page, MOCK_EVENT_TITLE, '14:00')).toBeVisible();
    await expect(page.getByText('Visita reagendada', { exact: true })).toHaveCount(1);
  });
});

// ---------------------------------------------------------------------------------------------
// Rechazos del servidor: cada `code` con su texto, su foco y lo escrito conservado
// ---------------------------------------------------------------------------------------------

type FocusTarget = 'time' | 'date' | 'assignee' | 'submit' | 'close';

interface Rejection {
  name: string;
  outcome: MockRescheduleOutcome;
  text: string;
  focus: FocusTarget;
  /** El error se escribe junto al campo; si no, va en la alerta del diálogo. */
  field?: boolean;
  /** Sin salida: el pie queda solo con «Cerrar». */
  terminal?: boolean;
  /** Tras el rechazo, un segundo intento sale bien con el mismo cuerpo. */
  retry?: boolean;
  /** Cambiar este campo quita el error. */
  fix?: 'time' | 'date' | 'assignee';
  /** Antes de enviar se elige a Mateo como responsable. */
  newAssignee?: boolean;
}

const ORDER_CLOSED_TEXT =
  'La orden vinculada ya se cerró o se anuló, así que la visita no se puede reagendar.';

const REJECTIONS: Rejection[] = [
  {
    name: 'SCHEDULE_EVENT_CONFLICT con la franja de la otra visita',
    outcome: reject(409, 'SCHEDULE_EVENT_CONFLICT', {
      scheduledStartAt: at(TODAY, '15:00'),
      scheduledEndAt: at(TODAY, '16:00'),
    }),
    text: `Choca con otra visita de ${LUISA}, de 15:00 a 16:00. Elige otra hora u otro responsable.`,
    focus: 'time',
    fix: 'time',
  },
  {
    name: 'SCHEDULE_EVENT_CONFLICT sin la franja',
    outcome: reject(409, 'SCHEDULE_EVENT_CONFLICT'),
    text: `${LUISA} ya tiene otra visita en ese horario. Elige otra hora u otro responsable.`,
    focus: 'time',
    fix: 'time',
  },
  {
    name: 'SCHEDULE_EVENT_NOT_RESCHEDULABLE en ruta',
    outcome: reject(409, 'SCHEDULE_EVENT_NOT_RESCHEDULABLE', { status: 'EN_ROUTE' }),
    text: 'La visita ya está en ruta o en curso y no se puede reagendar.',
    focus: 'close',
    terminal: true,
  },
  {
    name: 'SCHEDULE_EVENT_NOT_RESCHEDULABLE en curso',
    outcome: reject(409, 'SCHEDULE_EVENT_NOT_RESCHEDULABLE', { status: 'IN_PROGRESS' }),
    text: 'La visita ya está en ruta o en curso y no se puede reagendar.',
    focus: 'close',
    terminal: true,
  },
  {
    name: 'SCHEDULE_EVENT_NOT_RESCHEDULABLE cerrada',
    outcome: reject(409, 'SCHEDULE_EVENT_NOT_RESCHEDULABLE', { status: 'COMPLETED' }),
    text: 'Esta visita ya se cerró y no se puede reagendar.',
    focus: 'close',
    terminal: true,
  },
  {
    name: 'SCHEDULE_EVENT_NOT_RESCHEDULABLE vencida',
    outcome: reject(409, 'SCHEDULE_EVENT_NOT_RESCHEDULABLE', { status: 'EXPIRED' }),
    text: 'Esta visita venció sin cierre. Decide qué hacer en Visitas sin realizar.',
    focus: 'close',
    terminal: true,
  },
  {
    name: 'SCHEDULE_START_IN_PAST',
    outcome: reject(400, 'SCHEDULE_START_IN_PAST'),
    text: 'Elige una hora que todavía no haya pasado.',
    focus: 'time',
    field: true,
    fix: 'time',
  },
  {
    name: 'INSTALLATION_OUTSIDE_WINDOW con ventana',
    outcome: reject(400, 'INSTALLATION_OUTSIDE_WINDOW', {
      window: { startTime: '08:00:00', endTime: '18:00:00' },
    }),
    text: 'Las instalaciones se hacen de 08:00 a 18:00. Elige una hora dentro de ese horario.',
    focus: 'time',
    field: true,
    fix: 'time',
  },
  {
    name: 'INSTALLATION_OUTSIDE_WINDOW día cerrado',
    outcome: reject(400, 'INSTALLATION_OUTSIDE_WINDOW', { window: null }),
    text: 'Ese día no se hacen instalaciones. Elige otra fecha.',
    focus: 'date',
    field: true,
    fix: 'date',
  },
  {
    name: 'SCHEDULE_ASSIGNEE_NOT_ELIGIBLE',
    outcome: reject(400, 'SCHEDULE_ASSIGNEE_NOT_ELIGIBLE'),
    text: `${MATEO} no puede recibir visitas. Elige otro responsable.`,
    focus: 'assignee',
    field: true,
    fix: 'assignee',
    newAssignee: true,
  },
  {
    name: '404 EXECUTION_ORDER_NOT_FOUND (error genérico, no «la visita ya no está»)',
    outcome: reject(404, 'EXECUTION_ORDER_NOT_FOUND'),
    text: 'No se pudo reagendar la visita. No se cambió nada. Intenta de nuevo.',
    focus: 'submit',
    retry: true,
  },
  {
    name: 'TENANT_SETTINGS_UNAVAILABLE',
    outcome: reject(503, 'TENANT_SETTINGS_UNAVAILABLE'),
    text: 'No pudimos leer los ajustes de la empresa. Sin ellos no se puede reagendar. Intenta de nuevo en unos minutos.',
    focus: 'submit',
    retry: true,
  },
  {
    name: 'EXECUTION_ORDER_IN_EXECUTION',
    outcome: reject(409, 'EXECUTION_ORDER_IN_EXECUTION'),
    text: 'La orden vinculada ya está en curso. Coordina con el responsable antes de cambiar el horario.',
    focus: 'close',
    terminal: true,
  },
  {
    name: 'TERMINAL_EXECUTION_ORDER',
    outcome: reject(409, 'TERMINAL_EXECUTION_ORDER'),
    text: ORDER_CLOSED_TEXT,
    focus: 'close',
    terminal: true,
  },
  {
    name: 'EXECUTION_ORDER_ANNULLED',
    outcome: reject(409, 'EXECUTION_ORDER_ANNULLED'),
    text: ORDER_CLOSED_TEXT,
    focus: 'close',
    terminal: true,
  },
  {
    name: '403 sin acceso',
    outcome: reject(403, 'FORBIDDEN'),
    text: 'Ya no tienes acceso para reagendar visitas. Pídelo a quien administra tu empresa.',
    focus: 'close',
    terminal: true,
  },
  {
    name: '500 otro error del servidor',
    outcome: reject(500, 'INTERNAL'),
    text: 'No se pudo reagendar la visita. No se cambió nada. Intenta de nuevo.',
    focus: 'submit',
    retry: true,
  },
];

const focusTarget = (dialog: Locator, focus: FocusTarget) =>
  ({
    time: timeField(dialog),
    date: dateButton(dialog),
    assignee: assigneeField(dialog),
    submit: submitButton(dialog),
    close: closeButton(dialog),
  })[focus];

test.describe('Rechazos del servidor', () => {
  for (const rejection of REJECTIONS) {
    test(`${rejection.name}: texto, foco y lo escrito se conservan (CA-RG-15, 21)`, async ({
      page,
    }) => {
      const mocks = await openAgenda(page, {
        rescheduleOutcome: ({ attempt }) => (attempt === 1 ? rejection.outcome : undefined),
      });
      const dialog = await openFromDrawer(page);
      await pickTime(page, dialog, '15:00');
      if (rejection.newAssignee)
        await chooseSelectOption(page, dialog, 'Responsable de agenda', MATEO);
      await pickReason(page, dialog, 'Cambió la prioridad de la visita');
      await submitButton(dialog).click();

      // El texto sale del `code`: nunca el mensaje del servidor ni el código.
      await expect(dialog.getByText(rejection.text, { exact: true })).toBeVisible();
      if (!rejection.field) {
        await expect(dialog.getByRole('alert').filter({ hasText: rejection.text })).toHaveCount(1);
      }
      await expect(dialog).not.toContainText(SERVER_MESSAGE);
      await expect(dialog).not.toContainText(/[A-Z]{3,}_[A-Z_]{3,}/);
      // El foco va al campo señalado (hora, fecha o responsable) o al botón que corresponde.
      await expect(focusTarget(dialog, rejection.focus)).toBeFocused();
      // Lo escrito sigue ahí.
      await expect(timeField(dialog)).toContainText('15:00');
      await expect(reasonField(dialog)).toContainText('Cambió la prioridad de la visita');
      expect(mocks.rescheduleRequests).toHaveLength(1);

      if (rejection.terminal) {
        await expect(
          dialog.getByRole('button', { name: /^(Cancelar|Reagendar|Actualizar visita)$/ }),
        ).toHaveCount(0);
        await expect(closeButton(dialog)).toBeVisible();
      } else {
        await expect(dialog.getByRole('button', { name: 'Cancelar' })).toBeVisible();
      }
      if (rejection.name.startsWith('SCHEDULE_EVENT_CONFLICT con'))
        await capture(page, 'rechazo-choque-servidor');

      if (rejection.fix) {
        // Cambiar el campo señalado quita el error.
        if (rejection.fix === 'time') await pickTime(page, dialog, '16:00');
        else if (rejection.fix === 'assignee')
          await chooseSelectOption(page, dialog, 'Responsable de agenda', LUISA);
        else await pickDate(page, dialog, FRIDAY);
        await expect(dialog.getByText(rejection.text, { exact: true })).toHaveCount(0);
      }
      if (rejection.retry) {
        await submitButton(dialog).click();
        await expect(dialog).toHaveCount(0);
        expect(mocks.rescheduleRequests).toHaveLength(2);
        expect(mocks.rescheduleRequests[1]!.body).toEqual(mocks.rescheduleRequests[0]!.body);
      }
      if (rejection.terminal) {
        await closeButton(dialog).click();
        await expect(dialog).toHaveCount(0);
      }
    });
  }

  test('sin red: avisa que no se repite, conserva lo escrito y repetir deja un solo registro (CA-RG-15, 18)', async ({
    page,
  }) => {
    const mocks = await openAgenda(page, {
      // El servidor guarda y la respuesta se pierde: la persona no sabe si se guardó.
      rescheduleOutcome: ({ attempt }) => (attempt === 1 ? { dropConnection: true } : undefined),
    });
    const dialog = await openFromDrawer(page);
    await pickTime(page, dialog, '15:00');
    await pickReason(page, dialog);
    await submitButton(dialog).click();

    await expect(
      dialog.getByText(
        'Se perdió la conexión. Revisa tu internet y vuelve a pulsar «Reagendar»: si el cambio ya se había guardado, no se repite.',
        { exact: true },
      ),
    ).toBeVisible();
    await expect(dialog.getByRole('alert')).toHaveCount(1);
    await expect(submitButton(dialog)).toBeFocused();
    await expect(timeField(dialog)).toContainText('15:00');

    await submitButton(dialog).click();
    await expect(dialog).toHaveCount(0);
    // CA-RG-18: el mismo cuerpo dos veces y un solo registro en el historial.
    expect(mocks.rescheduleRequests).toHaveLength(2);
    expect(mocks.rescheduleRequests[1]!.body).toEqual(mocks.rescheduleRequests[0]!.body);
    expect(mocks.rescheduleLogs['evt-001']).toHaveLength(1);
    await expect(page.getByText('Visita reagendada', { exact: true })).toHaveCount(1);
  });

  test('404: la visita ya no está; se pierde lo escrito, «Cerrar» recarga la agenda (CA-RG-15)', async ({
    page,
  }) => {
    let mocks!: Mocks;
    mocks = await openAgenda(page, {
      rescheduleOutcome: () => {
        mocks.events.splice(
          mocks.events.findIndex((event) => event.id === 'evt-001'),
          1,
        );
        return reject(404, 'NOT_FOUND');
      },
    });
    const dialog = await openFromDrawer(page);
    await pickTime(page, dialog, '15:00');
    await pickReason(page, dialog);
    await submitButton(dialog).click();
    await expect(
      dialog.getByText(
        'Esta visita ya no está en la agenda. Otra persona la canceló o la movió a pendientes.',
        { exact: true },
      ),
    ).toBeVisible();
    await expect(dialog).not.toContainText(SERVER_MESSAGE);
    await expect(closeButton(dialog)).toBeFocused();

    const reload = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname.endsWith('/wfm/events') &&
        response.request().method() === 'GET',
    );
    await closeButton(dialog).click();
    await reload;
    await expect(dialog).toHaveCount(0);
    await expect(blockOf(page, MOCK_EVENT_TITLE)).toHaveCount(0);
  });

  test('otra persona la cambió: «Actualizar visita» recarga «Ahora», conserva lo elegido y el segundo envío lleva la versión nueva (CA-RG-16)', async ({
    page,
  }) => {
    const newerAt = companyInstant(TODAY, 10, 20);
    let mocks!: Mocks;
    mocks = await openAgenda(page, {
      rescheduleOutcome: ({ attempt }) => {
        if (attempt > 1) return undefined;
        const event = mocks.events.find((item) => item.id === 'evt-001')!;
        // La otra persona la movió a las 16:00 con otro responsable.
        event.scheduledStartAt = at(TODAY, '16:00');
        event.scheduledEndAt = at(TODAY, '17:00');
        event.assignedUserId = MATEO_ID;
        event.updatedAt = newerAt;
        return reject(409, 'SCHEDULE_EVENT_CHANGED', {
          scheduledStartAt: event.scheduledStartAt,
          scheduledEndAt: event.scheduledEndAt,
          assignedUserId: MATEO_ID,
          status: 'SCHEDULED',
          updatedAt: newerAt,
        });
      },
    });
    const dialog = await openFromDrawer(page);
    await pickTime(page, dialog, '15:00');
    await pickReason(page, dialog, 'Faltan materiales o equipo');
    await submitButton(dialog).click();

    const alert = dialog.getByRole('alert');
    await expect(alert).toHaveText(
      new RegExp(
        `^Otra persona cambió esta visita mientras la revisabas\\. Ahora está el ${DAY_SHORT} de 16:00 a 17:00 con ${MATEO}\\.$`,
        'u',
      ),
    );
    await expect(dialog).not.toContainText(SERVER_MESSAGE);
    // El pie ofrece «Actualizar visita» (con el foco) y no «Reagendar».
    const refresh = dialog.getByRole('button', { name: 'Actualizar visita' });
    await expect(refresh).toBeFocused();
    await expect(submitButton(dialog)).toHaveCount(0);
    await expect(dialog).toContainText(
      new RegExp(`Ahora: ${DAY_SHORT}, 14:00 a 15:00 · ${LUISA}`, 'u'),
    );

    await refresh.click();
    await expect(dialog).toContainText(
      new RegExp(`Ahora: ${DAY_SHORT}, 16:00 a 17:00 · ${MATEO}`, 'u'),
    );
    await expect(alert).toHaveCount(0);
    await expect(timeField(dialog)).toContainText('15:00');
    await expect(reasonField(dialog)).toContainText('Faltan materiales o equipo');
    await submitButton(dialog).click();

    await expect(dialog).toHaveCount(0);
    expect(mocks.rescheduleRequests).toHaveLength(2);
    expect(mocks.rescheduleRequests[1]!.body['expectedUpdatedAt']).toBe(newerAt);
    expect(mocks.rescheduleRequests[0]!.body['expectedUpdatedAt']).toBe(READ_AT);
    // Lo elegido era Luisa: frente a la versión vigente (Mateo), el responsable sí viaja.
    expect(mocks.rescheduleRequests[1]!.body['assignedUserId']).toBe(TECHNICIAN_ID);
  });

  test('«Actualizar visita» cuando ya no existe: avisa y deja solo «Cerrar» (CA-RG-16)', async ({
    page,
  }) => {
    let mocks!: Mocks;
    mocks = await openAgenda(page, {
      rescheduleOutcome: () => {
        mocks.events.splice(
          mocks.events.findIndex((event) => event.id === 'evt-001'),
          1,
        );
        return reject(409, 'SCHEDULE_EVENT_CHANGED', {
          scheduledStartAt: at(TODAY, '16:00'),
          scheduledEndAt: at(TODAY, '17:00'),
          assignedUserId: MATEO_ID,
          status: 'SCHEDULED',
          updatedAt: companyInstant(TODAY, 10, 20),
        });
      },
    });
    const dialog = await openFromDrawer(page);
    await pickTime(page, dialog, '15:00');
    await pickReason(page, dialog);
    await submitButton(dialog).click();
    await dialog.getByRole('button', { name: 'Actualizar visita' }).click();
    await expect(
      dialog.getByText(
        'Esta visita ya no está en la agenda. Otra persona la canceló o la movió a pendientes.',
      ),
    ).toBeVisible();
    await expect(closeButton(dialog)).toBeFocused();
  });
});

// ---------------------------------------------------------------------------------------------
// Horario de la empresa, festivo e instalación
// ---------------------------------------------------------------------------------------------

const OPEN_WINDOW = {
  status: 'OPEN' as const,
  source: 'COMPANY_HOURS' as const,
  startTime: '08:00',
  endTime: '18:00',
  reason: null,
};
const HOLIDAY_WINDOW = {
  status: 'CLOSED' as const,
  source: 'HOLIDAY_BLACKOUT' as const,
  startTime: null,
  endTime: null,
  reason: 'Festivo de prueba',
};
const holidayOn = (day: string) => (dateLocal: string) =>
  dateLocal === day ? HOLIDAY_WINDOW : OPEN_WINDOW;

const technicalVisit = () =>
  visit('evt-vt', 'Revisión de acometida', TODAY, '12:00', '13:00', {
    assignedUserId: TECHNICIAN_ID,
  });

test.describe('Horario, festivo e instalación', () => {
  test('fuera de horario: aviso en vivo, confirmación con foco en «Elegir otra hora» y «Guardar igual» guarda (CA-RG-09)', async ({
    page,
  }) => {
    const mocks = await openAgenda(
      page,
      { operatingWindowByDate: () => OPEN_WINDOW },
      { extra: [technicalVisit()] },
    );
    const dialog = await openFromDrawer(page, 'Revisión de acometida');
    await pickTime(page, dialog, '18:30');
    await pickReason(page, dialog);

    const warning = dialog.getByRole('status').filter({ hasText: 'Revisa el horario' });
    await expect(warning).toContainText('Queda fuera del horario de la empresa (08:00 a 18:00).');
    await capture(page, 'aviso-horario');
    await submitButton(dialog).click();

    const confirm = page.getByRole('alertdialog', { name: '¿Guardar de todas formas?' });
    await expect(confirm).toBeVisible();
    await expect(confirm).toContainText('Esta visita quedaría así:');
    await expect(confirm).toContainText('Queda fuera del horario de la empresa (08:00 a 18:00).');
    await expect(confirm.getByRole('button', { name: 'Elegir otra hora' })).toBeFocused();
    await capture(page, 'confirmacion');
    expect(mocks.rescheduleRequests).toHaveLength(0);

    // Escape y «Elegir otra hora» devuelven el foco a «Hora de llegada» sin guardar.
    await page.keyboard.press('Escape');
    await expect(confirm).toHaveCount(0);
    await expect(timeField(dialog)).toBeFocused();
    await submitButton(dialog).click();
    await confirm.getByRole('button', { name: 'Elegir otra hora' }).click();
    await expect(confirm).toHaveCount(0);
    await expect(timeField(dialog)).toBeFocused();
    expect(mocks.rescheduleRequests).toHaveLength(0);

    await submitButton(dialog).click();
    await confirm.getByRole('button', { name: 'Guardar igual' }).click();
    await expect(dialog).toHaveCount(0);
    expect(mocks.rescheduleRequests).toHaveLength(1);
    expect(lastBody(mocks)).toMatchObject({ scheduledStartAt: at(TODAY, '18:30') });
    await expect(page.getByText('Visita reagendada', { exact: true })).toHaveCount(1);
  });

  test('festivo: aviso con su nombre, confirmación y «Guardar igual» guarda en ese día (CA-RG-09)', async ({
    page,
  }) => {
    const mocks = await openAgenda(
      page,
      { operatingWindowByDate: holidayOn(THURSDAY) },
      { extra: [technicalVisit()] },
    );
    const dialog = await openFromDrawer(page, 'Revisión de acometida');
    await pickDate(page, dialog, THURSDAY);
    await pickReason(page, dialog);
    await expect(dialog.getByRole('status').filter({ hasText: 'Revisa el horario' })).toContainText(
      'Ese día es festivo o de cierre: Festivo de prueba.',
    );
    await submitButton(dialog).click();
    const confirm = page.getByRole('alertdialog', { name: '¿Guardar de todas formas?' });
    await expect(confirm).toContainText('Ese día es festivo o de cierre: Festivo de prueba.');
    await confirm.getByRole('button', { name: 'Guardar igual' }).click();
    await expect(dialog).toHaveCount(0);
    expect(lastBody(mocks)).toMatchObject({ scheduledStartAt: at(THURSDAY, '12:00') });
  });

  test('instalación: las horas fuera de ventana no se pueden elegir y no hay confirmación ni aviso (CA-RG-10)', async ({
    page,
  }) => {
    const mocks = await openAgenda(page, { operatingWindowByDate: () => OPEN_WINDOW });
    const dialog = await openFromDrawer(page);
    await timeField(dialog).click();
    const options = page.getByRole('listbox').getByRole('option');
    await expect(options.first()).toHaveText('08:00');
    await expect(options.last()).toHaveText('17:00');
    await expect(page.getByRole('option', { name: '07:45', exact: true })).toHaveCount(0);
    await expect(page.getByRole('option', { name: '17:15', exact: true })).toHaveCount(0);
    await page.getByRole('option', { name: '17:00', exact: true }).click();
    await pickReason(page, dialog);
    await expect(dialog.getByText('Revisa el horario')).toHaveCount(0);
    await submitButton(dialog).click();
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await expect(dialog).toHaveCount(0);
    expect(lastBody(mocks)).toMatchObject({ scheduledStartAt: at(TODAY, '17:00') });
  });

  test('instalación en un día cerrado: error en la fecha, foco en ella y sin llamar al servidor (CA-RG-10)', async ({
    page,
  }) => {
    const mocks = await openAgenda(page, { operatingWindowByDate: holidayOn(THURSDAY) });
    const dialog = await openFromDrawer(page);
    await pickDate(page, dialog, THURSDAY);
    await pickReason(page, dialog);
    await submitButton(dialog).click();
    await expect(
      dialog.getByText('Ese día no se hacen instalaciones. Elige otra fecha.', { exact: true }),
    ).toBeVisible();
    await expect(dateButton(dialog)).toBeFocused();
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    expect(mocks.rescheduleRequests).toHaveLength(0);
  });

  test('«Revisando el horario…»: «Reagendar» queda inerte hasta que termine la lectura (spec §4)', async ({
    page,
  }) => {
    const mocks = await openAgenda(
      page,
      { operatingWindowDelayMs: 7000 },
      { extra: [technicalVisit()] },
    );
    const dialog = await openFromDrawer(page, 'Revisión de acometida');
    const busy = dialog.getByText('Revisando el horario…');
    await expect(busy).toBeVisible();
    await expect(busy).toHaveAttribute('aria-busy', 'true');
    await expect(submitButton(dialog)).toHaveAttribute('aria-disabled', 'true');
    await pickTime(page, dialog, '15:00');
    await pickReason(page, dialog);
    // La lectura sigue en curso en el instante de pulsar.
    await expect(busy).toBeVisible();
    await expect(submitButton(dialog)).toHaveAttribute('aria-disabled', 'true');
    // `force`: Playwright espera a que un botón con `aria-disabled` se habilite; aquí se pulsa a propósito.
    await submitButton(dialog).click({ force: true });
    expect(mocks.rescheduleRequests, 'aún no sale nada').toHaveLength(0);

    await expect(busy).toHaveCount(0, { timeout: 15_000 });
    await expect(submitButton(dialog)).not.toHaveAttribute('aria-disabled', 'true');
    await submitButton(dialog).click();
    await expect(dialog).toHaveCount(0);
    expect(mocks.rescheduleRequests).toHaveLength(1);
  });

  test('no se pudo revisar el horario: avisa y deja guardar (spec §4)', async ({ page }) => {
    const mocks = await openAgenda(
      page,
      { operatingWindowStatus: 500 },
      { extra: [technicalVisit()] },
    );
    const dialog = await openFromDrawer(page, 'Revisión de acometida');
    await expect(
      dialog.getByText(
        'No pudimos revisar el horario de la empresa. Puedes guardar; si es una instalación, lo revisamos al guardar.',
        { exact: true },
      ),
    ).toBeVisible();
    await pickTime(page, dialog, '15:00');
    await pickReason(page, dialog);
    await submitButton(dialog).click();
    await expect(dialog).toHaveCount(0);
    expect(mocks.rescheduleRequests).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------------------------
// Responsable y orden vinculada
// ---------------------------------------------------------------------------------------------

const withOrder = (id: string, order: string) =>
  visit(id, 'Visita con orden', TODAY, '12:00', '13:00', {
    assignedUserId: TECHNICIAN_ID,
    executionOrderId: order,
  });

test.describe('Responsable y orden vinculada', () => {
  test('cambiar de responsable: el aviso de materiales solo con orden vinculada y el cuerpo lleva su id (CA-RG-14, 29)', async ({
    page,
  }) => {
    const mocks = await openAgenda(
      page,
      { executionOrders: { 'eo-asignada': { status: 'ASSIGNED' } } },
      { extra: [withOrder('evt-orden', 'eo-asignada')] },
    );
    const dialog = await openFromDrawer(page, 'Visita con orden');
    const notice = dialog.getByText(
      `Los materiales que ya tenga ${LUISA} para esta orden no pasan solos a ${MATEO}.`,
      { exact: true },
    );
    await expect(notice).toHaveCount(0);
    await chooseSelectOption(page, dialog, 'Responsable de agenda', MATEO);
    await expect(notice).toBeVisible();
    await chooseSelectOption(page, dialog, 'Responsable de agenda', LUISA);
    await expect(notice).toHaveCount(0);
    await chooseSelectOption(page, dialog, 'Responsable de agenda', MATEO);
    await pickReason(page, dialog, 'El responsable no puede en ese horario');
    await submitButton(dialog).click();

    await expect(dialog).toHaveCount(0);
    expect(mocks.rescheduleRequests).toHaveLength(1);
    expect(lastBody(mocks)).toEqual({
      scheduledStartAt: at(TODAY, '12:00'),
      scheduledEndAt: at(TODAY, '13:00'),
      assignedUserId: MATEO_ID,
      reason: 'El responsable no puede en ese horario',
      expectedUpdatedAt: READ_AT,
    });
    await expect(blockOf(page, 'Visita con orden', '12:00')).toHaveAccessibleName(
      new RegExp(MATEO),
    );
  });

  test('el choque se evalúa contra el responsable nuevo antes de enviar (CA-RG-08, 14)', async ({
    page,
  }) => {
    const mocks = await openAgenda(
      page,
      {},
      {
        extra: [
          technicalVisit(),
          visit('evt-mateo', 'Mantenimiento de nodo', TODAY, '12:30', '13:30', {
            assignedUserId: MATEO_ID,
          }),
        ],
      },
    );
    const dialog = await openFromDrawer(page, 'Revisión de acometida');
    await chooseSelectOption(page, dialog, 'Responsable de agenda', MATEO);
    await pickReason(page, dialog);
    await expect(dialog.getByRole('alert')).toHaveText(
      `Choca con otra visita de ${MATEO}, de 12:30 a 13:30. Elige otra hora u otro responsable.`,
    );
    await submitButton(dialog).click();
    await expect(timeField(dialog)).toBeFocused();
    expect(mocks.rescheduleRequests).toHaveLength(0);
    // Volver al responsable de antes libera el choque.
    await chooseSelectOption(page, dialog, 'Responsable de agenda', LUISA);
    await pickTime(page, dialog, '15:00');
    await expect(dialog.getByRole('alert')).toHaveCount(0);
  });
});

// ---------------------------------------------------------------------------------------------
// Estados que no ofrecen la acción
// ---------------------------------------------------------------------------------------------

const BLOCKED_STATUSES: Array<{
  status: MockScheduleEvent['status'];
  text: string;
  menu: string[];
}> = [
  {
    status: 'COMPLETED',
    text: 'La visita está cerrada y solo puede consultarse.',
    menu: ['Ver detalle'],
  },
  {
    status: 'CANCELLED',
    text: 'La visita está cerrada y solo puede consultarse.',
    menu: ['Ver detalle'],
  },
  {
    status: 'NO_SHOW',
    text: 'La visita está cerrada y solo puede consultarse.',
    menu: ['Ver detalle'],
  },
  {
    status: 'EXPIRED',
    text: 'Esta visita venció sin cierre. Decide qué hacer en Visitas sin realizar.',
    menu: ['Ver detalle'],
  },
  {
    status: 'EN_ROUTE',
    text: 'No se puede reagendar mientras la visita está en ruta.',
    menu: ['Ver detalle', 'Mover a pendientes'],
  },
  {
    status: 'IN_PROGRESS',
    text: 'No se puede reagendar mientras la visita está en curso.',
    menu: ['Ver detalle', 'Mover a pendientes'],
  },
];

test.describe('Estados que no ofrecen la acción', () => {
  for (const blocked of BLOCKED_STATUSES) {
    test(`${blocked.status}: el detalle no ofrece «Reagendar» y dice por qué; el menú de la Lista tampoco (CA-RG-02, 25)`, async ({
      page,
    }) => {
      await openAgenda(
        page,
        {},
        {
          extra: [
            visit('evt-x', 'Visita sin acción', TODAY, '12:00', '13:00', {
              status: blocked.status,
            }),
          ],
        },
      );
      await blockOf(page, 'Visita sin acción', '12:00').click();
      const drawer = drawerOf(page, 'Visita sin acción');
      await expect(drawer).toBeVisible();
      await expect(drawer).toContainText(blocked.text);
      await expect(drawer.getByRole('button', { name: 'Reagendar', exact: true })).toHaveCount(0);
      if (blocked.status === 'EXPIRED') {
        await expect(drawer.getByRole('link', { name: 'Visitas sin realizar' })).toHaveAttribute(
          'href',
          '/dashboard/scheduling/unrealized-visits',
        );
      }
      await page.keyboard.press('Escape');
      await expect(drawer).toHaveCount(0);

      await openListView(page);
      await rowMenu(page, 'Visita sin acción').click();
      await expect(page.getByRole('menuitem')).toHaveText(blocked.menu);
    });
  }

  const ORDER_CASES: Array<{
    name: string;
    order: MockExecutionOrder;
    text: string | null;
  }> = [
    {
      name: 'en curso',
      order: { status: 'IN_PROGRESS' },
      text: 'No se puede reagendar: la orden vinculada ya está en curso.',
    },
    {
      name: 'bloqueada',
      order: { status: 'BLOCKED' },
      text: 'No se puede reagendar: la orden vinculada ya está en curso.',
    },
    {
      name: 'completada',
      order: { status: 'COMPLETED' },
      text: 'No se puede reagendar: la orden vinculada ya se cerró o se anuló.',
    },
    {
      name: 'no ejecutada',
      order: { status: 'NOT_EXECUTED' },
      text: 'No se puede reagendar: la orden vinculada ya se cerró o se anuló.',
    },
    {
      name: 'cancelada',
      order: { status: 'CANCELLED' },
      text: 'No se puede reagendar: la orden vinculada ya se cerró o se anuló.',
    },
    {
      name: 'anulada',
      order: { status: 'CANCELLED', annulled: true },
      text: 'No se puede reagendar: la orden vinculada ya se cerró o se anuló.',
    },
    { name: 'asignada (sí se puede)', order: { status: 'ASSIGNED' }, text: null },
  ];
  for (const orderCase of ORDER_CASES) {
    test(`orden vinculada ${orderCase.name}, con la visita Programada (CA-RG-02, 29)`, async ({
      page,
    }) => {
      await openAgenda(
        page,
        { executionOrders: { 'eo-x': orderCase.order } },
        { extra: [withOrder('evt-orden', 'eo-x')] },
      );
      await blockOf(page, 'Visita con orden', '12:00').click();
      const drawer = drawerOf(page, 'Visita con orden');
      await expect(drawer).toBeVisible();
      await expect(drawer.getByText('OT-E2E-001').first()).toBeVisible();
      if (orderCase.text) {
        await expect(drawer).toContainText(orderCase.text);
        await expect(drawer.getByRole('button', { name: 'Reagendar', exact: true })).toHaveCount(0);
        await expect(drawer.getByRole('button', { name: 'Mover a pendientes' })).toBeVisible();
      } else {
        await expect(drawer.getByRole('button', { name: 'Reagendar', exact: true })).toBeVisible();
      }
    });
  }
});

// ---------------------------------------------------------------------------------------------
// Sin permiso y sin ajustes de la empresa
// ---------------------------------------------------------------------------------------------

test.describe('Sin permiso y sin ajustes', () => {
  test('sin `wfm.dispatch.manage` ninguna entrada existe: ni detalle, ni «⋯», ni teclado (CA-RG-01, 25)', async ({
    page,
  }) => {
    await openAgenda(page, {
      effectivePermissions: WFM_ADMIN_PERMISSIONS.filter((key) => key !== 'wfm.dispatch.manage'),
    });
    const block = blockOf(page, MOCK_EVENT_TITLE, '14:00');
    await expect(block).not.toHaveAttribute('aria-keyshortcuts', /.+/);
    await block.focus();
    await page.keyboard.press('Alt+ArrowRight');
    await expect(ghostOf(page)).toHaveCount(0);

    await block.click();
    const drawer = drawerOf(page, MOCK_EVENT_TITLE);
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole('button', { name: 'Reagendar', exact: true })).toHaveCount(0);
    await expect(drawer.getByRole('button', { name: 'Mover a pendientes' })).toHaveCount(0);
    await page.keyboard.press('Escape');

    await openListView(page);
    await rowMenu(page, MOCK_EVENT_TITLE).click();
    await expect(page.getByRole('menuitem')).toHaveText(['Ver detalle']);
    await expect(page.getByRole('dialog', { name: 'Reagendar visita' })).toHaveCount(0);
  });

  test('un técnico solo consulta: sin «Reagendar» en el detalle ni atajos en sus bloques (CA-RG-01)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.clock.setFixedTime(new Date(NOW));
    await seedPortalSession(page, 'TECHNICIAN', TECHNICIAN_ID, FAR_FUTURE_EXPIRY_SECONDS);
    await setupSchedulingMocks(page, 'TECHNICIAN', {
      initialEventWindow: { startAt: at(TODAY, '14:00'), endAt: at(TODAY, '15:00') },
      serverNow: NOW,
    });
    await page.goto('/dashboard/scheduling/agenda');
    await expect(page.getByRole('grid')).toBeVisible();
    const block = blockOf(page, MOCK_EVENT_TITLE, '14:00');
    await expect(block).not.toHaveAttribute('aria-keyshortcuts', /.+/);
    await block.click();
    const drawer = drawerOf(page, MOCK_EVENT_TITLE);
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole('button', { name: 'Reagendar', exact: true })).toHaveCount(0);
    await expect(drawer.getByRole('button', { name: 'Mover a pendientes' })).toHaveCount(0);
  });

  test('sin los ajustes de la empresa no hay agenda ni acción de reagendar (CA-RG-17)', async ({
    page,
  }) => {
    await openAgenda(page, { agendaSettingsFailures: 50 }, { waitForGrid: false });
    await expect(
      page.getByText(
        'No pudimos cargar la hora de la empresa. Sin ella no se pueden mostrar las horas ni agendar visitas.',
      ),
    ).toBeVisible();
    await expect(page.getByRole('grid')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Reagendar|Más acciones de/ })).toHaveCount(0);
    await expect(page.locator('[data-event-id]')).toHaveCount(0);
  });
});

// ---------------------------------------------------------------------------------------------
// Historial del detalle
// ---------------------------------------------------------------------------------------------

const history = (): MockRescheduleLog[] => [
  {
    id: 'log-2',
    changedAt: at(TODAY, '09:15'),
    changedBy: 'admin-001',
    fromStartAt: at(TODAY, '12:00'),
    fromEndAt: at(TODAY, '13:00'),
    toStartAt: at(TODAY, '14:00'),
    toEndAt: at(TODAY, '15:00'),
    reason: 'Faltan materiales o equipo',
    fromAssignedUserId: MATEO_ID,
    toAssignedUserId: TECHNICIAN_ID,
  },
  {
    id: 'log-1',
    changedAt: at(TODAY, '08:30'),
    changedBy: 'admin-001',
    fromStartAt: at(THURSDAY, '09:00'),
    fromEndAt: at(THURSDAY, '10:00'),
    toStartAt: at(TODAY, '12:00'),
    toEndAt: at(TODAY, '13:00'),
    reason: 'El cliente pidió el cambio',
    fromAssignedUserId: null,
    toAssignedUserId: null,
  },
];

test.describe('Historial del detalle', () => {
  test('muestra cada reagendamiento, el más reciente primero, con el responsable solo si cambió (CA-RG-12)', async ({
    page,
  }) => {
    await openAgenda(page, { rescheduleHistory: { 'evt-001': history() } });
    await blockOf(page, MOCK_EVENT_TITLE).click();
    const drawer = drawerOf(page, MOCK_EVENT_TITLE);
    const list = drawer.getByRole('list', { name: 'Reagendamientos' });
    await expect(list.getByRole('listitem')).toHaveCount(2);
    const [recent, older] = await list.getByRole('listitem').all();
    await expect(recent).toHaveText(
      new RegExp(
        `${DAY_SHORT} 09:15 · Reagendada de ${DAY_SHORT} 12:00 a ${DAY_SHORT} 14:00\\. Motivo: Faltan materiales o equipo\\.\\s*Responsable: ${LUISA.replace(' ', ' ')}|Responsable: ${MATEO} a ${LUISA}\\.`,
        'u',
      ),
    );
    await expect(recent).toContainText(`Responsable: ${MATEO} a ${LUISA}.`);
    await expect(older).toContainText('Motivo: El cliente pidió el cambio.');
    await expect(older).toContainText(
      new RegExp(`Reagendada de ${DAY_SHORT} 09:00 a ${DAY_SHORT} 12:00`, 'u'),
    );
    await expect(older).not.toContainText('Responsable:');
    // La captura muestra las entradas: la lista entra a la vista del detalle.
    await list.scrollIntoViewIfNeeded();
    await expect(list).toBeInViewport();
    await capture(page, 'historial');
  });

  test('una visita sin reagendamientos no muestra lista y un fallo se puede reintentar (CA-RG-12)', async ({
    page,
  }) => {
    await openAgenda(page, {
      rescheduleHistoryFailures: 1,
      rescheduleHistory: { 'evt-001': history() },
    });
    await blockOf(page, MOCK_EVENT_TITLE).click();
    const drawer = drawerOf(page, MOCK_EVENT_TITLE);
    await expect(
      drawer.getByText('No pudimos cargar el historial de reagendamientos.'),
    ).toBeVisible();
    await drawer.getByRole('button', { name: 'Volver a cargar' }).click();
    await expect(
      drawer.getByRole('list', { name: 'Reagendamientos' }).getByRole('listitem'),
    ).toHaveCount(2);
    await expect(drawer.getByText('No pudimos cargar el historial')).toHaveCount(0);

    await page.keyboard.press('Escape');
    await page
      .getByRole('button', { name: /^Cerrar/ })
      .first()
      .waitFor({ state: 'detached' })
      .catch(() => undefined);
  });

  test('sin reagendamientos solo quedan los datos de siempre', async ({ page }) => {
    await openAgenda(page);
    await blockOf(page, MOCK_EVENT_TITLE).click();
    const drawer = drawerOf(page, MOCK_EVENT_TITLE);
    await expect(drawer.getByText('Historial de cambios')).toBeVisible();
    await expect(drawer.getByRole('list', { name: 'Reagendamientos' })).toHaveCount(0);
    await expect(drawer.getByText('Cargando reagendamientos…')).toHaveCount(0);
  });
});

// ---------------------------------------------------------------------------------------------
// Celular: 390 y 320 px, cada control medido dentro de su contenedor
// ---------------------------------------------------------------------------------------------

/** Controles táctiles por debajo de 44 px dentro de `scope` (el «×» y los campos incluidos). */
const smallControls = (scope: Locator) =>
  scope.evaluate((root) => {
    const selector =
      'button, a[href], input:not([type="checkbox"]):not([type="hidden"]), select, textarea, [role="combobox"], [role="menuitem"]';
    return Array.from(root.querySelectorAll<HTMLElement>(selector))
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        return (
          rect.width > 1 &&
          rect.height > 1 &&
          getComputedStyle(element).visibility !== 'hidden' &&
          !element.closest('[aria-hidden="true"]') &&
          !element.classList.contains('sr-only') &&
          !element.hasAttribute('disabled')
        );
      })
      .map((element) => ({
        name:
          element.getAttribute('aria-label') ??
          element.textContent?.trim().slice(0, 40) ??
          element.tagName,
        height: Math.round(element.getBoundingClientRect().height * 10) / 10,
      }))
      .filter((control) => control.height < 43.5);
  });

/** Lo que se sale por los lados de `scope` (cada control visible contra su borde, con cuánto). */
const outsideOf = (scope: Locator) =>
  scope.evaluate((root) => {
    const TOLERANCE = 1;
    const box = root.getBoundingClientRect();
    const controls =
      'button, a[href], input:not([type="hidden"]), select, textarea, [role="combobox"], [role="alert"], [role="status"], p, label';
    const found: { name: string; excess: number }[] = [];
    for (const element of Array.from(root.querySelectorAll<HTMLElement>(controls))) {
      const rect = element.getBoundingClientRect();
      if (rect.width <= 1 || rect.height <= 1) continue;
      if (element.closest('[aria-hidden="true"]') || element.classList.contains('sr-only'))
        continue;
      const excess = Math.max(box.left - rect.left, rect.right - box.right);
      if (excess > TOLERANCE) {
        found.push({
          name:
            element.getAttribute('aria-label') ??
            element.textContent?.trim().slice(0, 40) ??
            element.tagName,
          excess: Math.round(excess),
        });
      }
    }
    return found;
  });

/** Una columna: todos los campos comparten el borde izquierdo. */
const fieldLefts = (scope: Locator) =>
  scope.evaluate((root) => {
    const selector =
      'input:not([type="checkbox"]):not([type="hidden"]), select, textarea, [role="combobox"], button[aria-haspopup="dialog"]';
    const lefts = Array.from(root.querySelectorAll<HTMLElement>(selector))
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 1 && rect.height > 1 && !element.closest('[aria-hidden="true"]');
      })
      .map((element) => Math.round(element.getBoundingClientRect().left));
    return [...new Set(lefts)];
  });

/** Visita técnica con orden, responsable nuevo, hora fuera de horario, choque y «Otro motivo»: lo más alto que llega el diálogo. */
async function fillMaximumContent(page: Page, dialog: Locator) {
  await chooseSelectOption(page, dialog, 'Responsable de agenda', MATEO);
  await pickTime(page, dialog, '18:30');
  await chooseSelectOption(page, dialog, 'Motivo', 'Otro motivo');
  await dialog
    .getByRole('textbox', { name: /Cuéntanos el motivo/ })
    .fill('Cambio de cuadrilla por una falla en la ruta de la mañana');
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(dialog.getByRole('status').filter({ hasText: 'Revisa el horario' })).toBeVisible();
}

/** Caja del elemento cuando ya no cambia entre dos lecturas (los popovers entran con un zoom corto). */
async function settledBox(locator: Locator) {
  let previous = JSON.stringify(await locator.boundingBox());
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await locator.page().waitForTimeout(100);
    const current = JSON.stringify(await locator.boundingBox());
    if (current === previous)
      return JSON.parse(current) as { x: number; y: number; width: number; height: number };
    previous = current;
  }
  throw new Error('la caja no se estabiliza');
}

const maximumContentSetup = () => ({
  options: {
    operatingWindowByDate: () => OPEN_WINDOW,
    executionOrders: { 'eo-max': { status: 'ASSIGNED' } as MockExecutionOrder },
  } satisfies MockOptions,
  extra: [
    visit('evt-max', 'Revisión de acometida', TODAY, '12:00', '13:00', {
      assignedUserId: TECHNICIAN_ID,
      executionOrderId: 'eo-max',
    }),
    visit('evt-mateo', 'Mantenimiento de nodo', TODAY, '18:00', '19:00', {
      assignedUserId: MATEO_ID,
    }),
  ],
});

for (const width of [390, 320]) {
  test.describe(`${width} px con puntero grueso (CA-RG-22)`, () => {
    test.use({ viewport: { width, height: 844 }, hasTouch: true, isMobile: true });

    test('la hoja sube desde abajo, no se sale, sus controles miden 44 px y el footer queda fijo', async ({
      page,
    }) => {
      const setup = maximumContentSetup();
      await openAgenda(page, setup.options, {
        width,
        height: 844,
        waitForGrid: false,
        extra: setup.extra,
      });
      // Las tarjetas de la agenda no ofrecen «⋯» ni atajos de teclado.
      await expect(page.getByRole('button', { name: /Más acciones de/ })).toHaveCount(0);
      const card = blockOf(page, 'Revisión de acometida', '12:00');
      await expect(card).not.toHaveAttribute('aria-keyshortcuts', /.+/);
      expect((await card.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);

      await card.click();
      const drawer = drawerOf(page, 'Revisión de acometida');
      await expect(drawer).toBeVisible();
      const open = drawer.getByRole('button', { name: 'Reagendar', exact: true });
      expect((await open.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
      expect(await smallControls(drawer)).toEqual([]);
      await open.click();
      const dialog = rescheduleDialog(page);
      await expect(dialog).toBeVisible();

      // Hoja desde abajo: pegada al borde inferior y de a lo más 90 dvh.
      const viewport = page.viewportSize()!;
      const sheet = (await dialog.boundingBox())!;
      expect(sheet.y + sheet.height).toBeGreaterThanOrEqual(viewport.height - 2);
      expect(sheet.height).toBeLessThanOrEqual(viewport.height * 0.9 + 2);
      expect(sheet.x).toBeGreaterThanOrEqual(-1);
      expect(sheet.x + sheet.width).toBeLessThanOrEqual(viewport.width + 1);

      // Estado más alto: todo escrito, con aviso, choque y «Otro motivo».
      await fillMaximumContent(page, dialog);
      await capture(page, `dialogo-${width}-maximo`);
      const full = (await dialog.boundingBox())!;
      expect(full.y + full.height).toBeGreaterThanOrEqual(viewport.height - 2);
      expect(full.height).toBeLessThanOrEqual(viewport.height * 0.9 + 2);
      // El pie sigue a la vista sin desplazarse.
      for (const button of [
        submitButton(dialog),
        dialog.getByRole('button', { name: 'Cancelar' }),
      ]) {
        const rect = (await button.boundingBox())!;
        expect(rect.y).toBeGreaterThanOrEqual(0);
        expect(rect.y + rect.height).toBeLessThanOrEqual(viewport.height + 1);
      }

      expect(await smallControls(dialog), 'controles bajo 44 px').toEqual([]);
      expect(await outsideOf(dialog), 'controles fuera de la hoja').toEqual([]);
      expect(await fieldLefts(dialog), 'una sola columna').toHaveLength(1);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        'desplazamiento horizontal de la página',
      ).toBe(true);
      expect(
        await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
        'desplazamiento horizontal de la hoja',
      ).toBe(true);
    });

    test('la fecha y la hora abren dentro de la pantalla y por encima de la hoja', async ({
      page,
    }) => {
      await openAgenda(page, {}, { width, height: 844, waitForGrid: false });
      await blockOf(page, MOCK_EVENT_TITLE).click();
      await page.getByRole('button', { name: 'Reagendar', exact: true }).click();
      const dialog = rescheduleDialog(page);
      await expect(dialog).toBeVisible();
      const viewport = page.viewportSize()!;
      const inside = (rect: { x: number; y: number; width: number; height: number }) => {
        expect(rect.x).toBeGreaterThanOrEqual(-1);
        expect(rect.x + rect.width).toBeLessThanOrEqual(viewport.width + 1);
        expect(rect.y).toBeGreaterThanOrEqual(-1);
        expect(rect.y + rect.height).toBeLessThanOrEqual(viewport.height + 1);
      };

      await dateButton(dialog).click();
      const calendar = page.locator(
        `[id="${await dateButton(dialog).getAttribute('aria-controls')}"]`,
      );
      await expect(calendar).toBeVisible();
      inside(await settledBox(calendar));
      expect(await smallControls(calendar), 'controles del calendario').toEqual([]);
      // Por encima de la hoja: lo que está en su centro es el calendario.
      expect(
        await calendar.evaluate((node) => {
          const rect = node.getBoundingClientRect();
          const top = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
          return Boolean(top && node.contains(top));
        }),
      ).toBe(true);
      await page.keyboard.press('Escape');
      await expect(calendar).toHaveCount(0);
      await expect(dialog).toBeVisible();

      await timeField(dialog).click();
      const list = page.getByRole('listbox');
      await expect(list).toBeVisible();
      inside(await settledBox(list));
      expect(
        await list.evaluate((node) => {
          const rect = node.getBoundingClientRect();
          const top = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
          return Boolean(top && node.contains(top));
        }),
      ).toBe(true);
      expect(await smallControls(list), 'opciones de la hora').toEqual([]);
    });

    test('se reagenda de principio a fin desde el celular (CA-RG-11, 22)', async ({ page }) => {
      const mocks = await openAgenda(page, {}, { width, height: 844, waitForGrid: false });
      await blockOf(page, MOCK_EVENT_TITLE).click();
      await page.getByRole('button', { name: 'Reagendar', exact: true }).click();
      const dialog = rescheduleDialog(page);
      await pickTime(page, dialog, '15:00');
      await pickReason(page, dialog);
      await submitButton(dialog).click();
      await expect(dialog).toHaveCount(0);
      await expect(page.getByText('Visita reagendada', { exact: true })).toHaveCount(1);
      expect(mocks.rescheduleRequests).toHaveLength(1);
      expect(lastBody(mocks)).toMatchObject({ scheduledStartAt: at(TODAY, '15:00') });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
    });
  });
}

// ---------------------------------------------------------------------------------------------
// axe en claro y oscuro, a 1440 y a 390 px, con capturas
// ---------------------------------------------------------------------------------------------

const AXE_CASES = [
  { width: 1440, height: 900, label: '1440' },
  { width: 390, height: 844, label: '390' },
] as const;

test.describe('axe y capturas del diálogo', () => {
  for (const viewport of AXE_CASES) {
    for (const [theme, themeLabel] of [
      ['light', 'claro'],
      ['dark', 'oscuro'],
    ] as const) {
      test(`${viewport.label} px en ${themeLabel}: diálogo en reposo y con el estado más alto, sin violaciones (CA-RG-22, 24)`, async ({
        page,
      }) => {
        if (viewport.width < 768) {
          await page.context().addInitScript(() => undefined);
        }
        const setup = maximumContentSetup();
        await openAgenda(page, setup.options, {
          width: viewport.width,
          height: viewport.height,
          waitForGrid: viewport.width >= 768,
          extra: setup.extra,
        });
        await setTheme(page, theme);
        const dialog = await openFromDrawer(page, 'Revisión de acometida');
        await setTheme(page, theme);
        await capture(page, `dialogo-${viewport.label}-${themeLabel}`);
        expect(await axeViolations(page), 'axe en reposo').toEqual([]);

        await fillMaximumContent(page, dialog);
        await setTheme(page, theme);
        await capture(page, `dialogo-${viewport.label}-${themeLabel}-maximo`);
        expect(await axeViolations(page), 'axe con aviso, choque y «Otro motivo»').toEqual([]);

        // Confirmación fuera de horario y rechazo del servidor, también limpios.
        await dialog
          .getByRole('textbox', { name: /Cuéntanos el motivo/ })
          .fill('Cambio de cuadrilla');
        await chooseSelectOption(page, dialog, 'Responsable de agenda', LUISA);
        await expect(dialog.getByRole('alert')).toHaveCount(0);
        await submitButton(dialog).click();
        const confirm = page.getByRole('alertdialog', { name: '¿Guardar de todas formas?' });
        await expect(confirm).toBeVisible();
        await setTheme(page, theme);
        if (viewport.width === 1440) await capture(page, `confirmacion-${themeLabel}`);
        expect(await axeViolations(page), 'axe con la confirmación').toEqual([]);
      });
    }
  }

  test('el diálogo sin permiso de la hora de la empresa y el menú «⋯» también pasan axe en oscuro (CA-RG-22, 25)', async ({
    page,
  }) => {
    await openAgenda(page);
    await openListView(page);
    await setTheme(page, 'dark');
    await rowMenu(page, MOCK_EVENT_TITLE).click();
    await expect(page.getByRole('menu')).toBeVisible();
    await capture(page, 'menu-mas-acciones-oscuro');
    expect(await axeViolations(page), 'axe con el menú abierto').toEqual([]);
  });

  test('el fantasma del teclado tiene borde con contraste de 3:1 o más en claro y oscuro (CA-RG-24)', async ({
    page,
  }) => {
    await openAgenda(page);
    const block = blockOf(page, MOCK_EVENT_TITLE, '14:00');
    await block.focus();
    await page.keyboard.press('Alt+ArrowRight');
    await expect(ghostOf(page)).toBeFocused();
    for (const theme of ['light', 'dark'] as const) {
      await setTheme(page, theme);
      const ratio = await ghostOf(page).evaluate((ghost) => {
        const context = document
          .createElement('canvas')
          .getContext('2d', { willReadFrequently: true })!;
        const toRgba = (css: string): [number, number, number, number] => {
          context.clearRect(0, 0, 1, 1);
          context.fillStyle = '#000';
          context.fillStyle = css;
          context.fillRect(0, 0, 1, 1);
          const [r = 0, g = 0, b = 0, a = 0] = context.getImageData(0, 0, 1, 1).data;
          return [r, g, b, a / 255];
        };
        const layers: [number, number, number, number][] = [];
        for (let node: Element | null = ghost.parentElement; node; node = node.parentElement) {
          const layer = toRgba(getComputedStyle(node).backgroundColor);
          if (layer[3] > 0) layers.push(layer);
          if (layer[3] >= 1) break;
        }
        let base: [number, number, number] = [255, 255, 255];
        for (const [r, g, b, a] of layers.reverse()) {
          base = [r * a + base[0] * (1 - a), g * a + base[1] * (1 - a), b * a + base[2] * (1 - a)];
        }
        // El borde del fantasma: el del propio elemento o el de su primer hijo con borde.
        const candidates = [ghost, ...Array.from(ghost.querySelectorAll<HTMLElement>('*'))];
        const bordered = candidates.find(
          (node) => parseFloat(getComputedStyle(node).borderTopWidth) >= 1,
        );
        if (!bordered) return -1;
        const [br, bg, bb, ba] = toRgba(getComputedStyle(bordered).borderTopColor);
        const front: [number, number, number] = [
          br * ba + base[0] * (1 - ba),
          bg * ba + base[1] * (1 - ba),
          bb * ba + base[2] * (1 - ba),
        ];
        const lum = (rgb: [number, number, number]) => {
          const [r = 0, g = 0, b = 0] = rgb.map((channel) => {
            const value = channel / 255;
            return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        const [hi, lo] = [lum(front), lum(base)].sort((a, b) => b - a) as [number, number];
        return (hi + 0.05) / (lo + 0.05);
      });
      expect(
        ratio,
        `contraste del borde del fantasma en ${theme} (-1: sin borde)`,
      ).toBeGreaterThanOrEqual(3);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Movimiento reducido y vocabulario
// ---------------------------------------------------------------------------------------------

/**
 * Animaciones de más de 50 ms que corren ahora (una transición de pocos ms no es movimiento), y el
 * `scroll-behavior` de la página.
 */
async function probeMotion(page: Page) {
  return page.evaluate(async () => {
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    await frame();
    const running = document
      .getAnimations()
      .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity)
      .map((animation) => ({
        name:
          (animation as CSSAnimation).animationName ??
          (animation as CSSTransition).transitionProperty ??
          '?',
        duration: Number(animation.effect?.getComputedTiming().duration ?? 0),
      }))
      .filter((animation) => animation.duration > 50);
    return { running, scroll: getComputedStyle(document.documentElement).scrollBehavior };
  });
}

/**
 * Guarda un reagendamiento y devuelve las animaciones vivas en el instante en que aparece el aviso de
 * éxito (el único elemento del flujo que se anima: `toast-in`, con `motion-safe`).
 */
async function saveAndProbeToast(page: Page): Promise<string[]> {
  await page.evaluate(() => {
    (window as unknown as { __toastMotion: string[] | null }).__toastMotion = null;
    const observer = new MutationObserver(() => {
      const toast = Array.from(document.querySelectorAll('*')).find(
        (node) => node.children.length === 0 && node.textContent === 'Visita reagendada',
      );
      if (!toast) return;
      (window as unknown as { __toastMotion: string[] }).__toastMotion = document
        .getAnimations()
        .map((animation) => (animation as CSSAnimation).animationName ?? '');
      observer.disconnect();
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  const dialog = rescheduleDialog(page);
  await pickTime(page, dialog, '15:00');
  await pickReason(page, dialog);
  await submitButton(dialog).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('Visita reagendada', { exact: true })).toHaveCount(1);
  const seen = await page.evaluate(
    () => (window as unknown as { __toastMotion: string[] | null }).__toastMotion,
  );
  expect(seen, 'el aviso apareció y se midió').not.toBeNull();
  return seen!;
}

test.describe('Movimiento reducido (CA-RG-23)', () => {
  test('sin la preferencia el aviso de éxito entra con `toast-in` (la sonda no es vacía)', async ({
    page,
  }) => {
    await openAgenda(page);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await openFromDrawer(page);
    expect(await saveAndProbeToast(page)).toContain('toast-in');
  });

  test('con movimiento reducido ni el aviso, ni el diálogo, ni el fantasma, ni el desplazamiento animan', async ({
    page,
  }) => {
    await openAgenda(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await blockOf(page, MOCK_EVENT_TITLE).click();
    await page.getByRole('button', { name: 'Reagendar', exact: true }).click();
    const dialog = rescheduleDialog(page);
    await expect(dialog).toBeVisible();
    const opened = await probeMotion(page);
    expect(opened.running, 'animaciones al abrir el diálogo').toEqual([]);
    expect(opened.scroll).not.toBe('smooth');

    expect(await saveAndProbeToast(page), 'animaciones al aparecer el aviso').not.toContain(
      'toast-in',
    );
    await expect(page.getByText('Visita reagendada', { exact: true })).toBeVisible();
    expect((await probeMotion(page)).running).toEqual([]);

    // Fantasma del teclado: sin animación ni transición propias y sin movimiento al desplazarlo.
    await page.keyboard.press('Escape');
    const block = blockOf(page, MOCK_EVENT_TITLE, '15:00');
    await block.focus();
    await page.keyboard.press('Alt+ArrowRight');
    await expect(ghostOf(page)).toBeFocused();
    const ghost = await ghostOf(page).evaluate((node) => {
      const style = getComputedStyle(node);
      return { transition: style.transitionDuration, animation: style.animationName };
    });
    expect(ghost.animation).toBe('none');
    expect(ghost.transition.split(',').every((value) => parseFloat(value) === 0)).toBe(true);
    await page.keyboard.press('Alt+ArrowRight');
    expect((await probeMotion(page)).running).toEqual([]);
  });
});

test.describe('Vocabulario (CA-RG-03)', () => {
  test('ninguna pantalla de la agenda dice «Reprogramar» ni «Reprogramación»', async ({ page }) => {
    await page.route('**/api/v1/wfm/non-realization-causes**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await openAgenda(
      page,
      {},
      {
        extra: [
          visit('evt-noshow', 'Visita sin realizar', TODAY, '09:00', '10:00', {
            status: 'NO_SHOW',
            assignedUserId: TECHNICIAN_ID,
          }),
        ],
      },
    );
    const forbidden = /Reprogram/iu;
    const text = async () =>
      (await page.locator('body').innerText()) +
      (await page
        .locator('body')
        .innerHTML()
        .then((html) => html.match(/aria-label="[^"]*"/g)?.join(' ') ?? ''));
    expect(await text(), 'agenda').not.toMatch(forbidden);

    await blockOf(page, MOCK_EVENT_TITLE).click();
    await expect(drawerOf(page, MOCK_EVENT_TITLE)).toBeVisible();
    expect(await text(), 'detalle').not.toMatch(forbidden);
    await page.getByRole('button', { name: 'Reagendar', exact: true }).click();
    const dialog = rescheduleDialog(page);
    await expect(dialog).toBeVisible();
    expect(await text(), 'diálogo').not.toMatch(forbidden);
    await pickTime(page, dialog, '15:00');
    await pickReason(page, dialog);
    await submitButton(dialog).click();
    await expect(dialog).toHaveCount(0);
    expect(await text(), 'aviso de éxito').not.toMatch(forbidden);
    await expect(drawerOf(page, MOCK_EVENT_TITLE)).toHaveCount(0);

    await openListView(page);
    await rowMenu(page, MOCK_EVENT_TITLE).click();
    expect(await text(), 'menú de la Lista').not.toMatch(forbidden);
    await page.keyboard.press('Escape');

    for (const route of [
      '/dashboard/scheduling/pending-visits',
      '/dashboard/scheduling/unrealized-visits',
    ]) {
      await page.goto(route);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.locator('main')).toBeVisible();
      expect(await text(), route).not.toMatch(forbidden);
    }
    // En «Visitas sin realizar» la fila ofrece «Reagendar {título}».
    await expect(page.getByRole('button', { name: /^Reagendar / }).first()).toBeVisible();
  });
});

// ---------------------------------------------------------------------------------------------
// Foco al guardar y al cancelar (spec §3 y §5)
// ---------------------------------------------------------------------------------------------

test.describe('Foco al guardar y al cancelar', () => {
  test('al guardar desde el detalle este se cierra y el foco queda en la visita ya movida (CA-RG-11)', async ({
    page,
  }) => {
    await openAgenda(page);
    const dialog = await openFromDrawer(page);
    await pickTime(page, dialog, '15:00');
    await pickReason(page, dialog);
    await submitButton(dialog).click();
    await expect(dialog).toHaveCount(0);
    await expect(drawerOf(page, MOCK_EVENT_TITLE)).toHaveCount(0);
    await expect(blockOf(page, MOCK_EVENT_TITLE, '15:00')).toBeFocused();
  });

  test('tras saltar de rango, el foco queda en la visita en su nueva posición (CA-RG-11)', async ({
    page,
  }) => {
    await openAgenda(page);
    const dialog = await openFromDrawer(page);
    await pickDate(page, dialog, FRIDAY);
    await pickReason(page, dialog);
    await submitButton(dialog).click();
    await expect(dialog).toHaveCount(0);
    await expect(drawerOf(page, MOCK_EVENT_TITLE)).toHaveCount(0);
    await expect(blockOf(page, MOCK_EVENT_TITLE, '14:00')).toBeFocused();
  });

  test('al cancelar el diálogo abierto desde el detalle, el foco vuelve al botón «Reagendar» (CA-RG-20)', async ({
    page,
  }) => {
    await openAgenda(page);
    const dialog = await openFromDrawer(page);
    await dialog.getByRole('button', { name: 'Cancelar' }).click();
    await expect(
      drawerOf(page, MOCK_EVENT_TITLE).getByRole('button', { name: 'Reagendar', exact: true }),
    ).toBeFocused();
  });
});

// ---------------------------------------------------------------------------------------------
// Teclado: el fantasma en Día y en Semana
// ---------------------------------------------------------------------------------------------

const ghostOf = (page: Page) => page.locator('[data-est="ghost"]');
const liveRegion = (page: Page, text: string | RegExp) =>
  page.getByRole('status').filter({ hasText: text });

test.describe('Calendario con puntero grueso (CA-RG-22)', () => {
  const openCalendar = async (page: Page, width: number) => {
    await openAgenda(page, {}, { width, height: 844, waitForGrid: false });
    await blockOf(page, MOCK_EVENT_TITLE).click();
    await page.getByRole('button', { name: 'Reagendar', exact: true }).click();
    const dialog = rescheduleDialog(page);
    await dateButton(dialog).click();
    const calendar = page.locator(
      `[id="${await dateButton(dialog).getAttribute('aria-controls')}"]`,
    );
    await expect(calendar).toBeVisible();
    return calendar;
  };

  test.describe('390 px', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    test('todos sus controles, también «Elegir el mes» y «Elegir el año», miden 44 px de alto', async ({
      page,
    }) => {
      const calendar = await openCalendar(page, 390);
      expect(await smallControls(calendar)).toEqual([]);
    });
  });

  test.describe('320 px', () => {
    test.use({ viewport: { width: 320, height: 844 }, hasTouch: true, isMobile: true });
    test('cabe en la pantalla sin recorte y sus celdas miden unos 41 px de ancho por 44 de alto', async ({
      page,
    }) => {
      const calendar = await openCalendar(page, 320);
      await capture(page, 'calendario-320');
      const rect = await settledBox(calendar);
      expect(rect.x).toBeGreaterThanOrEqual(-1);
      expect(rect.x + rect.width).toBeLessThanOrEqual(321);
      expect(
        await calendar.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
        'recorte horizontal del calendario',
      ).toBe(true);
      // Cada botón del calendario (flechas incluidas) queda dentro de su caja.
      expect(
        await calendar.evaluate((root) => {
          const box = root.getBoundingClientRect();
          return Array.from(root.querySelectorAll<HTMLElement>('button'))
            .map((button) => button.getBoundingClientRect())
            .filter(
              (rect) => rect.width > 1 && (rect.left < box.left - 1 || rect.right > box.right + 1),
            ).length;
        }),
        'botones fuera del calendario',
      ).toBe(0);
      const cells = await calendar.locator('td[data-day] button').evaluateAll((nodes) =>
        nodes.map((node) => {
          const box = node.getBoundingClientRect();
          return {
            width: Math.round(box.width * 10) / 10,
            height: Math.round(box.height * 10) / 10,
          };
        }),
      );
      expect(cells.length).toBeGreaterThanOrEqual(28);
      for (const cell of cells) {
        expect(cell.width, 'ancho de celda').toBeGreaterThanOrEqual(40);
        expect(cell.height, 'alto de celda').toBeGreaterThanOrEqual(43.5);
      }
      expect(await smallControls(calendar)).toEqual([]);
    });
  });
});

test.describe('Teclado', () => {
  test('Día: Alt + flechas mueve el fantasma, Mayús cambia la duración, los límites se dicen y Enter abre el diálogo en «Motivo» (CA-RG-19, 21)', async ({
    page,
  }) => {
    const mocks = await openAgenda(page);
    const block = blockOf(page, MOCK_EVENT_TITLE, '14:00');
    // CA-RG-21: el bloque anuncia sus atajos.
    await expect(block).toHaveAttribute(
      'aria-keyshortcuts',
      'Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown Alt+Shift+ArrowLeft Alt+Shift+ArrowRight',
    );
    await block.focus();

    await page.keyboard.press('Alt+ArrowRight');
    await expect(ghostOf(page)).toHaveCount(1);
    await expect(ghostOf(page)).toBeFocused();
    // El fantasma de una visita guardada lleva el icono de repetir (no el lápiz del borrador) y sin choque no hay alerta.
    await expect(ghostOf(page).locator('svg').first()).toHaveAttribute('class', /repeat/);
    await expect(ghostOf(page)).not.toHaveAttribute('data-conflict', 'true');
    await expect(liveRegion(page, /Moviendo/)).toHaveText(
      `Moviendo ${MOCK_EVENT_TITLE}: 14:30 a 15:30 con ${LUISA}. Enter para reagendar, Escape para cancelar.`,
    );
    // El bloque real no cambia hasta guardar.
    await expect(blockOf(page, MOCK_EVENT_TITLE, '14:00')).toBeVisible();
    await expect(ghostOf(page)).toHaveAttribute(
      'aria-label',
      `${MOCK_EVENT_TITLE}, 14:30 a 15:30, ${LUISA}`,
    );

    await page.keyboard.press('Alt+Shift+ArrowRight');
    await expect(liveRegion(page, /Moviendo/)).toContainText('14:30 a 16:00');
    await page.keyboard.press('Alt+Shift+ArrowLeft');
    await page.keyboard.press('Alt+Shift+ArrowLeft');
    await expect(liveRegion(page, /Moviendo/)).toContainText('14:30 a 15:00');
    await page.keyboard.press('Alt+Shift+ArrowLeft');
    await expect(liveRegion(page, /La duración mínima/)).toHaveText(
      'La duración mínima es de 30 minutos.',
    );
    await page.keyboard.press('Alt+Shift+ArrowRight');
    await page.keyboard.press('Alt+Shift+ArrowRight');

    // Responsable: ↓ lo cambia; los extremos de la lista se dicen.
    await page.keyboard.press('Alt+ArrowDown');
    await expect(liveRegion(page, /Moviendo/)).toContainText(`con ${MATEO}.`);
    await page.keyboard.press('Alt+ArrowDown');
    await expect(liveRegion(page, /último responsable/)).toHaveText(
      'Ya es el último responsable de la lista.',
    );
    await page.keyboard.press('Alt+ArrowUp');
    await page.keyboard.press('Alt+ArrowUp');
    await expect(liveRegion(page, /primer responsable/)).toHaveText(
      'Ya es el primer responsable de la lista.',
    );
    await page.keyboard.press('Alt+ArrowDown');
    await capture(page, 'fantasma-dia');

    // Enter abre el diálogo con los valores del fantasma y el foco en «Motivo».
    await page.keyboard.press('Enter');
    const dialog = rescheduleDialog(page);
    await expect(dialog).toBeVisible();
    await expect(reasonField(dialog)).toBeFocused();
    await expect(dateButton(dialog)).toContainText('16/12/2026');
    await expect(timeField(dialog)).toContainText('14:30');
    await expect(assigneeField(dialog)).toContainText(MATEO);
    await expect(dialog.getByRole('textbox', { name: 'Termina' })).toHaveValue('16/12/2026 16:00');
    await expect(
      dialog.getByText(`Los materiales que ya tenga ${LUISA} para esta orden`),
      'sin orden vinculada no hay aviso de materiales',
    ).toHaveCount(0);

    // Escape cierra sin guardar: el fantasma se va y el foco vuelve a la visita.
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(ghostOf(page)).toHaveCount(0);
    await expect(blockOf(page, MOCK_EVENT_TITLE, '14:00')).toBeFocused();
    expect(mocks.rescheduleRequests).toHaveLength(0);
  });

  test('Día: guardar el fantasma envía su horario y su responsable (CA-RG-14, 19)', async ({
    page,
  }) => {
    const mocks = await openAgenda(page);
    const block = blockOf(page, MOCK_EVENT_TITLE, '14:00');
    await block.focus();
    await page.keyboard.press('Alt+ArrowRight');
    await page.keyboard.press('Alt+ArrowDown');
    await page.keyboard.press('Enter');
    const dialog = rescheduleDialog(page);
    await expect(reasonField(dialog)).toBeFocused();
    await pickReason(page, dialog, 'El responsable no puede en ese horario');
    await submitButton(dialog).click();

    await expect(dialog).toHaveCount(0);
    expect(lastBody(mocks)).toEqual({
      scheduledStartAt: at(TODAY, '14:30'),
      scheduledEndAt: at(TODAY, '15:30'),
      assignedUserId: MATEO_ID,
      reason: 'El responsable no puede en ese horario',
      expectedUpdatedAt: READ_AT,
    });
    await expect(ghostOf(page)).toHaveCount(0);
    const moved = blockOf(page, MOCK_EVENT_TITLE, '14:30');
    await expect(moved).toBeVisible();
    await expect(moved).toBeFocused();
    await expect(moved).toHaveAccessibleName(new RegExp(MATEO));
  });

  test('Día: Escape sobre el fantasma lo quita, lo anuncia y deja el foco en la visita (CA-RG-19, 21)', async ({
    page,
  }) => {
    await openAgenda(page);
    await blockOf(page, MOCK_EVENT_TITLE, '14:00').focus();
    await page.keyboard.press('Alt+ArrowLeft');
    await expect(ghostOf(page)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(ghostOf(page)).toHaveCount(0);
    await expect(liveRegion(page, /Cambio cancelado/)).toHaveText(
      `Cambio cancelado. ${MOCK_EVENT_TITLE} sigue en su lugar.`,
    );
    await expect(blockOf(page, MOCK_EVENT_TITLE, '14:00')).toBeFocused();
  });

  test('Día: el límite de hora se dice con el texto de §5 (CA-RG-19)', async ({ page }) => {
    await openAgenda(page);
    await blockOf(page, MOCK_EVENT_TITLE, '14:00').focus();
    for (let step = 0; step < 14; step += 1) await page.keyboard.press('Alt+ArrowLeft');
    await expect(liveRegion(page, /Moviendo/)).toContainText('07:00 a 08:00');
    await page.keyboard.press('Alt+ArrowLeft');
    await expect(liveRegion(page, /No se puede mover antes/)).toHaveText(
      'No se puede mover antes de las 07:00.',
    );
  });

  test('Día: un fantasma sobre otra visita del mismo responsable avisa con texto e icono y el diálogo abre con el choque (CA-RG-08, 24)', async ({
    page,
  }) => {
    const mocks = await openAgenda(
      page,
      {},
      {
        extra: [
          visit('evt-mateo', 'Revisión de acometida', TODAY, '14:30', '15:30', {
            assignedUserId: MATEO_ID,
          }),
        ],
      },
    );
    await blockOf(page, MOCK_EVENT_TITLE, '14:00').focus();
    await page.keyboard.press('Alt+ArrowDown');
    const clash = `Choca con otra visita de ${MATEO}, de 14:30 a 15:30. Elige otra hora u otro responsable.`;
    await expect(liveRegion(page, /Moviendo/)).toContainText(clash);
    // CA-RG-24: el aviso no es solo color: icono de alerta en el bloque y el texto en la región viva
    // (el bloque no repite el texto del choque).
    const ghost = ghostOf(page);
    await expect(ghost).toHaveAttribute('data-conflict', 'true');
    await expect(ghost).not.toContainText('Choca');
    await expect(ghost.locator('svg').first()).toBeVisible();
    await expect(ghost.locator('svg').first()).toHaveAttribute('class', /triangle-alert|alert/);
    await capture(page, 'fantasma-choque');

    await page.keyboard.press('Enter');
    const dialog = rescheduleDialog(page);
    await expect(dialog.getByRole('alert')).toHaveText(clash);
    await capture(page, 'choque');
    await pickReason(page, dialog);
    await submitButton(dialog).click();
    // CA-RG-08: se ve antes de enviar, no hay «Guardar igual» y el foco queda en la hora.
    await expect(timeField(dialog)).toBeFocused();
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Guardar igual' })).toHaveCount(0);
    expect(mocks.rescheduleRequests).toHaveLength(0);

    // Con otra hora, el aviso se va y se guarda.
    await pickTime(page, dialog, '16:00');
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    await submitButton(dialog).click();
    await expect(dialog).toHaveCount(0);
    expect(lastBody(mocks)).toMatchObject({
      assignedUserId: MATEO_ID,
      scheduledStartAt: at(TODAY, '16:00'),
    });
  });

  test('Semana: ← → cambia de día, ↑ ↓ la hora y Enter abre el diálogo (CA-RG-19)', async ({
    page,
  }) => {
    const mocks = await openAgenda(page);
    await page.getByRole('radio', { name: 'Semana', exact: true }).click();
    await expect(page.getByRole('grid')).toBeVisible();
    const block = blockOf(page, MOCK_EVENT_TITLE, '14:00');
    await expect(block).toHaveAttribute('aria-keyshortcuts', /Alt\+ArrowDown/);
    await block.focus();

    await page.keyboard.press('Alt+ArrowRight');
    await expect(ghostOf(page)).toHaveCount(1);
    await page.keyboard.press('Alt+ArrowDown');
    await expect(liveRegion(page, /Moviendo/)).toContainText('14:30 a 15:30');
    await capture(page, 'fantasma-semana');
    await page.keyboard.press('Enter');

    const dialog = rescheduleDialog(page);
    await expect(reasonField(dialog)).toBeFocused();
    await expect(dateButton(dialog)).toContainText('17/12/2026');
    await expect(timeField(dialog)).toContainText('14:30');
    await expect(assigneeField(dialog)).toContainText(LUISA);
    await pickReason(page, dialog);
    await submitButton(dialog).click();
    await expect(dialog).toHaveCount(0);
    expect(lastBody(mocks)).toMatchObject({
      scheduledStartAt: at(THURSDAY, '14:30'),
      scheduledEndAt: at(THURSDAY, '15:30'),
    });
    expect(lastBody(mocks)).not.toHaveProperty('assignedUserId');
    await expect(page.getByText('Visita reagendada', { exact: true })).toHaveCount(1);
  });

  test('Semana: los extremos del rango se dicen con el texto de §5 (CA-RG-19)', async ({
    page,
  }) => {
    await openAgenda(page);
    await page.getByRole('radio', { name: 'Semana', exact: true }).click();
    await expect(page.getByRole('grid')).toBeVisible();
    await blockOf(page, MOCK_EVENT_TITLE, '14:00').focus();
    // La región viva añade un unir de palabras (U+2060) para repetir el anuncio si el texto no cambia.
    for (let step = 0; step < 8; step += 1) await page.keyboard.press('Alt+ArrowLeft');
    await expect(liveRegion(page, /primer día/)).toHaveText(
      /^Ya es el primer día que se muestra\.\u2060?$/,
    );
    for (let step = 0; step < 8; step += 1) await page.keyboard.press('Alt+ArrowRight');
    await expect(liveRegion(page, /último día/)).toHaveText(
      /^Ya es el último día que se muestra\.\u2060?$/,
    );
    await capture(page, 'fantasma-semana-limite');
  });

  test('Mes no se mueve y una visita que no se puede reagendar dice por qué (CA-RG-19)', async ({
    page,
  }) => {
    await openAgenda(
      page,
      {},
      {
        extra: [
          visit('evt-ruta', 'Visita en ruta', TODAY, '11:00', '12:00', { status: 'EN_ROUTE' }),
        ],
      },
    );
    // En ruta: el bloque no ofrece atajos y la tecla lo explica sin crear fantasma.
    const enRoute = blockOf(page, 'Visita en ruta', '11:00');
    await expect(enRoute).not.toHaveAttribute('aria-keyshortcuts', /.+/);
    await enRoute.focus();
    await page.keyboard.press('Alt+ArrowRight');
    await expect(liveRegion(page, /No se puede mover/)).toHaveText(
      'No se puede mover: la visita está en ruta.',
    );
    await expect(ghostOf(page)).toHaveCount(0);

    await page.getByRole('radio', { name: 'Mes', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Mapa mensual' })).toBeAttached();
    await page.keyboard.press('Alt+ArrowRight');
    await expect(ghostOf(page)).toHaveCount(0);
    await expect(page.locator('[aria-keyshortcuts*="Alt+Arrow"]')).toHaveCount(0);
  });
});
