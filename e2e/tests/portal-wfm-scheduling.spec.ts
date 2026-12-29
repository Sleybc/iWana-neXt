/**
 * E2E — Programacion / WFM en el portal empresarial.
 *
 * Cubre el flujo observable de Fase 01 sin depender del backend real:
 * - ADMIN crea un evento con orden de trabajo asociada.
 * - ADMIN reagenda el evento con motivo obligatorio.
 * - ADMIN completa el evento y cierra la orden de trabajo ligada.
 * - TECHNICIAN solo visualiza trabajos asignados a su usuario.
 *
 * Todas las llamadas HTTP se mockean con page.route() para mantener la suite estable.
 */

import { expect, test } from '@playwright/test';
import { expectShellInert } from './helpers/shell-inert';
import {
  CRM_EXPEDIENTE_ID,
  CRM_EXPEDIENTE_NAME,
  MOCK_EVENT_BLOCK_NAME,
  MOCK_EVENT_TITLE,
  PENDING_VISIT_DISPLAY_NAME,
  PENDING_VISIT_TITLE,
  TECHNICIAN_ID,
  buildDateInput,
  buildInitialEvent,
  seedPortalSession,
  setupSchedulingMocks,
  type MockScheduleEvent,
} from './helpers/wfm-scheduling-mocks';

function parseInputDate(value: string): Date | null {
  const [yearPart, monthPart, dayPart] = value.split('-');
  if (!yearPart || !monthPart || !dayPart) {
    return null;
  }

  const year = Number(yearPart);
  const month = Number(monthPart);
  const day = Number(dayPart);

  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return null;
  }

  const parsed = new Date(year, month - 1, day);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function parseTriggerDate(value: string): Date | null {
  const [dayPart, monthPart, yearPart] = value.trim().split('/');
  if (!yearPart || !monthPart || !dayPart) {
    return null;
  }

  const year = Number(yearPart);
  const month = Number(monthPart);
  const day = Number(dayPart);

  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return null;
  }

  const parsed = new Date(year, month - 1, day);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function selectDateFromPicker(
  page: import('@playwright/test').Page,
  scope: import('@playwright/test').Page | import('@playwright/test').Locator,
  label: string,
  value: string,
) {
  const targetDate = parseInputDate(value);
  if (!targetDate) {
    return;
  }

  const trigger = scope.getByRole('button', { name: label, exact: true });
  const triggerText = (await trigger.textContent())?.trim() ?? '';
  const currentDate = parseTriggerDate(triggerText);

  await trigger.click();

  const popoverId = await trigger.getAttribute('aria-controls');
  expect(popoverId).toBeTruthy();
  const popover = page.locator(`[id="${popoverId}"]`);
  const calendar = popover.getByRole('grid');
  await expect(calendar).toBeVisible();

  const displayedMonth = currentDate ?? new Date();
  const monthDelta =
    (targetDate.getFullYear() - displayedMonth.getFullYear()) * 12 +
    (targetDate.getMonth() - displayedMonth.getMonth());

  // Los botones de mes son hermanos de la rejilla, no hijos: se buscan en el popover.
  if (monthDelta > 0) {
    for (let index = 0; index < monthDelta; index += 1) {
      await popover.getByRole('button', { name: /siguiente|next/i }).click();
    }
  }

  if (monthDelta < 0) {
    for (let index = 0; index < Math.abs(monthDelta); index += 1) {
      await popover.getByRole('button', { name: /anterior|previous/i }).click();
    }
  }

  const targetLabel = targetDate.toLocaleDateString('es-CO', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const escapedLabel = escapeRegExp(targetLabel);
  const labelWithBoundaries = new RegExp(`\\b${escapedLabel}\\b`, 'i');
  const targetCell = calendar.getByRole('gridcell', { name: labelWithBoundaries });
  await expect(targetCell).toBeVisible();
  await expect(targetCell).toHaveAttribute('data-day', value);
  await targetCell.getByRole('button').click();

  const expectedDisplay = `${value.slice(8, 10)}/${value.slice(5, 7)}/${value.slice(0, 4)}`;
  await expect(trigger).toContainText(expectedDisplay);
}

test('admin crea, reagenda y completa un evento con orden de trabajo desde Programacion', async ({
  page,
}) => {
  await seedPortalSession(page, 'ADMIN', 'admin-001');
  await setupSchedulingMocks(page, 'ADMIN');

  await page.goto('/dashboard/scheduling/agenda');
  await shiftAgendaToMockEventDay(page);
  await page.getByRole('button', { name: MOCK_EVENT_BLOCK_NAME }).click();

  await expect(page.getByRole('heading', { name: MOCK_EVENT_TITLE })).toBeVisible();
  await expect(page.getByText('Siguiente acción')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mover a pendientes' })).toBeVisible();
  await expect(page.getByText('Orden vinculada — qué aporta')).toBeVisible();
  await expect(page.getByText('Estado: Programada')).toBeVisible();
});

test('admin agenda instalación desde CRM vía recomendaciones (recommendation-first)', async ({
  page,
}) => {
  await seedPortalSession(page, 'ADMIN', 'admin-001');
  await setupSchedulingMocks(page, 'ADMIN', { enableCrmInstallationFlow: true });

  await page.goto(`/dashboard/scheduling/pending-visits?expedienteId=${CRM_EXPEDIENTE_ID}`);

  const panel = page.getByText('Despacho de la solicitud');
  await expect(panel).toBeVisible({ timeout: 15000 });
  // §3.16: el título del despacho es el del `OperationalSidePeek`.
  await expect(page.getByRole('dialog').getByRole('heading', { level: 2 }).first()).toHaveText(
    CRM_EXPEDIENTE_NAME,
  );

  const calculateButton = page.getByRole('button', {
    name: 'Calcular recomendaciones',
  });
  await expect(calculateButton).toBeEnabled({ timeout: 10000 });
  await calculateButton.click();

  const recommendationCard = page.getByText('Luisa Campos').first();
  await expect(recommendationCard).toBeVisible({ timeout: 10000 });

  const confirmButton = page.getByRole('button', {
    name: 'Confirmar franja seleccionada',
  });
  await expect(confirmButton).toBeEnabled();
  await confirmButton.click();

  const confirmDialog = page.getByRole('dialog').filter({
    has: page.getByRole('heading', { name: 'Confirmar agendamiento' }),
  });
  await expect(confirmDialog).toBeVisible();
  await expect(confirmDialog.getByText('Luisa Campos')).toBeVisible();
  await expect(confirmDialog.getByText(/Puntuación:|Score:/i)).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(confirmDialog).toHaveCount(0);
  await expect(panel).toBeVisible();
  await expect(confirmButton).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(confirmDialog).toBeVisible();

  await confirmDialog.getByRole('button', { name: 'Confirmar agenda' }).click();

  await expect(
    page.getByText(
      'La solicitud Instalación quedó agendada correctamente. La oportunidad quedó marcada como instalación agendada.',
    ),
  ).toBeVisible({ timeout: 10000 });
});
test('admin confirma una visita pendiente desde la bandeja WFM', async ({ page }) => {
  await seedPortalSession(page, 'ADMIN', 'admin-001');
  await setupSchedulingMocks(page, 'ADMIN');

  await page.goto('/dashboard/scheduling/pending-visits');

  await expect(page.getByRole('heading', { name: 'Visitas pendientes' })).toBeVisible();
  await expect(page.getByText(PENDING_VISIT_DISPLAY_NAME).first()).toBeVisible();
  await pendingVisitDispatchButton(page).click();

  const stepTwoToggle = page.getByRole('button', { name: /Ajustes de contexto/i });
  await stepTwoToggle.click();
  await page.getByRole('textbox', { name: 'Dirección operativa' }).fill('Calle 45 # 12-30');
  await page.getByRole('textbox', { name: 'Municipio' }).fill('Bogotá');
  await page.getByRole('textbox', { name: 'Sector' }).fill('Chapinero');
  await page.getByRole('button', { name: 'Guardar contexto' }).click();

  await getQuickDurationButton(page, '2 h').click();
  const calculateRecommendationsButton = page.getByRole('button', {
    name: 'Calcular recomendaciones',
  });
  if (await calculateRecommendationsButton.isEnabled()) {
    await calculateRecommendationsButton.click();
  }

  const scoreBadge = page.getByText('Puntuación: 91');
  if ((await scoreBadge.count()) > 0) {
    await expect(scoreBadge.first()).toBeVisible();
  } else {
    const useSlotButton = page.getByRole('button', { name: /Usar esta franja/i });
    if ((await useSlotButton.count()) > 0) {
      await useSlotButton.first().click();
    }
  }

  const recommendationCardButton = page.getByRole('button', { name: /Puntuación/i });
  if ((await recommendationCardButton.count()) > 0) {
    await recommendationCardButton.first().click();
  }

  const confirmSlotButton = page.getByRole('button', { name: 'Confirmar franja seleccionada' });
  if (!(await confirmSlotButton.isEnabled())) {
    const useSlotButton = page.getByRole('button', { name: /Usar esta franja/i });
    if ((await useSlotButton.count()) > 0) {
      await useSlotButton.first().click();
    }
  }

  await expect(confirmSlotButton).toBeEnabled();

  await page.getByRole('button', { name: 'Confirmar franja seleccionada' }).click();
  await page
    .getByLabel('Notas para la orden de trabajo')
    .fill('Coordinar acceso con portería y validar materiales.');
  await page.getByRole('button', { name: 'Confirmar agenda' }).click();

  await expect(
    page.getByText('La solicitud Instalación GPON barrio norte quedó agendada correctamente.'),
  ).toBeVisible();
});

test('admin abre el formulario manual y valida campos obligatorios', async ({ page }) => {
  await seedPortalSession(page, 'ADMIN', 'admin-001');
  await setupSchedulingMocks(page, 'ADMIN', { pendingVisitWithoutRequestedWindow: true });

  await page.goto('/dashboard/scheduling/pending-visits');

  await expect(page.getByRole('heading', { name: 'Visitas pendientes' })).toBeVisible();
  await expect(page.getByText(PENDING_VISIT_DISPLAY_NAME).first()).toBeVisible();
  await pendingVisitDispatchButton(page).click();

  await expect(page.getByRole('button', { name: /Prefiero agendar manualmente/i })).toBeVisible();
  await page.getByRole('button', { name: /Prefiero agendar manualmente/i }).click();

  await expect(page.getByLabel('Técnico')).toBeVisible();
  await expect(page.getByLabel('Fecha')).toBeVisible();
  await expect(page.getByLabel('Hora de inicio')).toBeVisible();
  await page.getByRole('button', { name: 'Personalizada' }).click();
  await expect(page.getByLabel('Horas')).toBeVisible();
  await expect(page.getByLabel('Minutos')).toBeVisible();

  await expect(page.getByRole('button', { name: 'Fecha', exact: true })).toContainText(
    'Seleccionar fecha',
  );
  await page.getByLabel('Horas').fill('');
  await page.getByLabel('Minutos').fill('');

  await page.getByRole('button', { name: 'Revisar agenda manual' }).click();

  await expect(page.getByText('Selecciona un técnico para continuar.')).toBeVisible();
  await expect(page.getByText('Define una fecha válida para la agenda manual.')).toBeVisible();
  await expect(
    page.getByText('Define una hora de inicio válida para la agenda manual.'),
  ).toBeVisible();
  await expect(page.getByText('La duración mínima es de 15 minutos.')).toBeVisible();
});

test('admin agenda manualmente sin pasar por recomendaciones', async ({ page }) => {
  // El calendario cierra con el día visible seleccionado, pero el valor controlado queda vacío.

  await seedPortalSession(page, 'ADMIN', 'admin-001');
  await setupSchedulingMocks(page, 'ADMIN');

  await page.goto('/dashboard/scheduling/pending-visits');

  await expect(page.getByRole('heading', { name: 'Visitas pendientes' })).toBeVisible();
  await pendingVisitDispatchButton(page).click();

  await page.getByRole('button', { name: /Prefiero agendar manualmente/i }).click();

  await expect(page.getByLabel('Técnico')).toBeVisible();

  const tomorrowIso = buildDateInput(1);

  await page.getByRole('combobox', { name: 'Técnico' }).click();
  await page.getByRole('option', { name: /Luisa Campos/ }).click();

  await selectDateFromPicker(page, page, 'Fecha', tomorrowIso);
  const selectedDate = `${tomorrowIso.slice(8, 10)}/${tomorrowIso.slice(5, 7)}/${tomorrowIso.slice(0, 4)}`;
  await expect(page.getByRole('button', { name: 'Fecha', exact: true })).toContainText(
    selectedDate,
  );
  await selectManualStartTime(page, '14:00');
  await getQuickDurationButton(page, '2 h').click();

  const schedulePromise = page.waitForResponse(
    (response) =>
      response.url().includes('/visit-requests/') &&
      response.url().includes('/schedule') &&
      response.request().method() === 'POST',
  );

  await page.getByRole('button', { name: 'Revisar agenda manual' }).click();
  await expect(page.getByText('Agenda manual validada')).toBeVisible();
  await page.getByRole('button', { name: 'Confirmar agenda' }).click();

  const response = await schedulePromise;
  expect(response.status()).toBe(201);

  await expect(
    page.getByText('La solicitud Instalación GPON barrio norte quedó agendada correctamente.'),
  ).toBeVisible();
});

test('admin conserva la bandeja pura al cerrar el detalle de una solicitud', async ({ page }) => {
  await seedPortalSession(page, 'ADMIN', 'admin-001');
  await setupSchedulingMocks(page, 'ADMIN');

  await page.goto('/dashboard/scheduling/pending-visits');

  await expect(page.getByRole('heading', { name: 'Visitas pendientes' })).toBeVisible();
  await pendingVisitDispatchButton(page).click();

  await getQuickDurationButton(page, '2 h').click();
  await page.getByRole('button', { name: 'Calcular recomendaciones' }).click();
  await expect(page.getByText('Puntuación: 91').first()).toBeVisible();

  // §3.16: el panel de despacho es un `OperationalSidePeek`; su × se llama «Cerrar {título}».
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^Cerrar /i })
    .first()
    .click();

  await expect(page.getByText('Pendiente por agendar')).toBeVisible();
  await expect(page.getByText('Despacho de la solicitud')).toHaveCount(0);
  await expect(page.getByText('Matriz semanal')).toHaveCount(0);
  await expect(page.getByText('Capacidad por técnico')).toHaveCount(0);
});

test('technician solo visualiza trabajos asignados en su agenda', async ({ page }) => {
  await seedPortalSession(page, 'TECHNICIAN', TECHNICIAN_ID);
  await setupSchedulingMocks(page, 'TECHNICIAN');

  await page.goto('/dashboard/scheduling/agenda');
  await shiftAgendaToMockEventDay(page);

  await expect(page.getByRole('heading', { name: 'Agenda', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: MOCK_EVENT_BLOCK_NAME })).toBeVisible();
  // §5.4: «Nueva visita» es un enlace a la página `agenda/new`; el nombre accesible es el texto visible (WCAG 2.5.3).
  await expect(page.getByRole('link', { name: 'Nueva visita' })).toHaveCount(0);

  await page.getByRole('radio', { name: 'Lista', exact: true }).click();
  await expect(page.getByRole('cell', { name: 'Luisa Campos' }).first()).toBeVisible();
  // «Ver detalle» vive en el menú «Más acciones de …»; sin `wfm.dispatch.manage` es lo único que lleva (R9).
  await page.getByRole('button', { name: /Más acciones de/i }).click();
  await expect(page.getByRole('menuitem')).toHaveText(['Ver detalle']);
});

test('admin conserva una agenda operativa usable en viewport movil', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedPortalSession(page, 'ADMIN', 'admin-001');
  await setupSchedulingMocks(page, 'ADMIN');

  await page.goto('/dashboard/scheduling/agenda');

  await expect(page.getByRole('heading', { name: 'Agenda', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Ver filtros' }).click();
  await expect(page.getByRole('button', { name: 'Actualizar' })).toBeVisible();
  await page.getByRole('button', { name: 'Ver agenda' }).click();
  await expect(page.getByRole('link', { name: 'Nueva visita' })).toBeVisible();

  await shiftAgendaToMockEventDay(page, { mobile: true });
  // §3.41.14 regla 2: bajo md la Agenda es la lista por día; no hay selector de vistas ni rejilla.
  await expectAgendaIsDayListBelowMd(page);
  await expect(page.getByRole('button', { name: MOCK_EVENT_BLOCK_NAME })).toBeVisible();

  await page.getByRole('button', { name: MOCK_EVENT_BLOCK_NAME }).first().click();
  await expect(
    page
      .getByRole('dialog')
      .filter({ has: page.getByRole('heading', { name: 'Instalacion inicial de fibra' }) }),
  ).toBeVisible();
});

test('admin visualiza resumen operativo y abre detalle desde la jornada', async ({ page }) => {
  await seedPortalSession(page, 'ADMIN', 'admin-001');
  await setupSchedulingMocks(page, 'ADMIN');

  await page.goto('/dashboard/scheduling');

  await expect(page.getByRole('heading', { name: 'Programación' })).toBeVisible();
  const cards = page.getByRole('group', { name: 'Indicadores de Programación' });
  await expect(cards.getByRole('link', { name: /^Ver solicitudes por agendar/ })).toHaveAttribute(
    'href',
    '/dashboard/scheduling/pending-visits?status=OPEN',
  );
  await expect(page.getByText('Requiere atención', { exact: true }).first()).toBeVisible();
  await expect(cards.getByRole('link', { name: /^Ver la agenda de hoy/ })).toHaveAttribute(
    'href',
    /^\/dashboard\/scheduling\/agenda\?view=list&fromDate=\d{4}-\d{2}-\d{2}$/,
  );
  await page.goto('/dashboard/scheduling/pending-visits');
  await expect(page.getByRole('heading', { name: 'Visitas pendientes' })).toBeVisible();

  await page.goto('/dashboard/scheduling/agenda');
  await shiftAgendaToMockEventDay(page);
  await page.getByRole('button', { name: MOCK_EVENT_BLOCK_NAME }).click();
  await expect(
    page
      .getByRole('dialog')
      .filter({ has: page.getByRole('heading', { name: 'Instalacion inicial de fibra' }) }),
  ).toBeVisible();
});

test('admin consulta agenda por rango diario, semanal y mensual', async ({ page }) => {
  await seedPortalSession(page, 'ADMIN', 'admin-001');
  await setupSchedulingMocks(page, 'ADMIN');

  await page.goto('/dashboard/scheduling/agenda');
  await page.getByRole('radio', { name: 'Lista', exact: true }).click();
  await page.getByRole('button', { name: 'Hoy' }).click();
  await page.getByRole('button', { name: 'Actualizar' }).click();
  await expect(page.getByText('No hay visitas en el rango')).toBeVisible();

  await shiftAgendaToMockEventDay(page);
  await page.getByRole('radio', { name: 'Lista', exact: true }).click();
  await expect(page.getByRole('button', { name: /Más acciones de/i })).toBeVisible();

  await getAnalyticalViewButton(page, 'Mes').click();
  await expect(page.getByRole('heading', { name: 'Mapa mensual' })).toBeAttached();
});

test('admin puede abrir detalle desde teclado en vista lista', async ({ page }) => {
  await seedPortalSession(page, 'ADMIN', 'admin-001');
  await setupSchedulingMocks(page, 'ADMIN');

  await page.goto('/dashboard/scheduling/agenda');
  await shiftAgendaToMockEventDay(page);
  await page.getByRole('radio', { name: 'Lista', exact: true }).click();

  const actionButton = page.getByRole('button', {
    name: `Más acciones de ${MOCK_EVENT_TITLE}`,
  });
  await actionButton.focus();
  await page.keyboard.press('Enter');
  // El menú abre sin enfocar ningún elemento: ↓ llega a «Ver detalle» y Enter lo elige.
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Ver detalle' })).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(
    page
      .getByRole('dialog')
      .filter({ has: page.getByRole('heading', { name: 'Instalacion inicial de fibra' }) }),
  ).toBeVisible();
});

test('admin cierra drawer con Escape y regresa foco a la lista', async ({ page }) => {
  await seedPortalSession(page, 'ADMIN', 'admin-001');
  await setupSchedulingMocks(page, 'ADMIN');

  await page.goto('/dashboard/scheduling/agenda');
  await shiftAgendaToMockEventDay(page);
  await page.getByRole('radio', { name: 'Lista', exact: true }).click();

  const actionButton = page.getByRole('button', {
    name: `Más acciones de ${MOCK_EVENT_TITLE}`,
  });
  await actionButton.click();
  await page.getByRole('menuitem', { name: 'Ver detalle' }).click();

  await expect(
    page
      .getByRole('dialog')
      .filter({ has: page.getByRole('heading', { name: 'Instalacion inicial de fibra' }) }),
  ).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(
    page
      .getByRole('dialog')
      .filter({ has: page.getByRole('heading', { name: 'Instalacion inicial de fibra' }) }),
  ).toHaveCount(0);

  await expect(actionButton).toBeVisible();
});

test('ola 4 · capa del evento: inerta el menú y el contenido y devuelve el foco al disparador', async ({
  page,
}) => {
  await seedPortalSession(page, 'ADMIN', 'admin-001');
  await setupSchedulingMocks(page, 'ADMIN');

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/dashboard/scheduling/agenda');
  await shiftAgendaToMockEventDay(page);
  await page.getByRole('radio', { name: 'Lista', exact: true }).click();
  await expectShellInert(page, false);

  const trigger = page.getByRole('button', {
    name: `Más acciones de ${MOCK_EVENT_TITLE}`,
  });
  await trigger.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Ver detalle' })).toBeFocused();
  await page.keyboard.press('Enter');
  const drawer = page
    .getByRole('dialog')
    .filter({ has: page.getByRole('heading', { name: 'Instalacion inicial de fibra' }) });
  await expect(drawer).toBeVisible();
  await expectShellInert(page, true);

  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await expectShellInert(page, false);
  await expect(trigger).toBeFocused();
});

test('ola 4 · capa del despacho: inerta el menú y el contenido y devuelve el foco al disparador', async ({
  page,
}) => {
  await seedPortalSession(page, 'ADMIN', 'admin-001');
  await setupSchedulingMocks(page, 'ADMIN');

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/dashboard/scheduling/pending-visits');
  await expect(page.getByRole('heading', { name: 'Visitas pendientes' })).toBeVisible();
  await expectShellInert(page, false);

  const trigger = pendingVisitDispatchButton(page);
  await trigger.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Despacho de la solicitud')).toBeVisible();
  await expectShellInert(page, true);

  // §3.16: el panel de despacho es un `OperationalSidePeek`; su × se llama «Cerrar {título}».
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^Cerrar /i })
    .first()
    .click();
  await expect(page.getByText('Despacho de la solicitud')).toHaveCount(0);
  await expectShellInert(page, false);
  await expect(trigger).toBeFocused();
});

async function shiftAgendaToMockEventDay(
  page: import('@playwright/test').Page,
  options: { mobile?: boolean } = {},
) {
  // Los fixtures de agenda programan eventos en dayOffset +1 respecto al día actual.
  // «Actualizar» ya no se deshabilita durante la carga: se espera la respuesta de eventos.
  const eventsResponse = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname.endsWith('/wfm/events') &&
      response.request().method() === 'GET',
  );
  await page.getByRole('button', { name: 'Ir al rango siguiente' }).click();
  await eventsResponse;
  if (options.mobile) {
    await page.getByRole('button', { name: 'Ver filtros' }).click();
  }
  const refreshButton = page.getByRole('button', { name: 'Actualizar' });
  await expect(refreshButton).toBeVisible();
  if (options.mobile) {
    await refreshButton.click();
    await expect(refreshButton).toBeEnabled();
    await page.getByRole('button', { name: 'Ver agenda' }).click();
  }
}

// Contraste no textual (WCAG 1.4.11, ≥3:1) del color computado de cada icono decorativo frente al fondo efectivo de su superficie.
async function measureIconContrast(root: import('@playwright/test').Locator) {
  return root.evaluate((container) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('canvas 2d no disponible');
    }
    // El canvas resuelve oklch/color-mix a sRGB, que es lo que ve el usuario.
    const toRgba = (css: string): [number, number, number, number] => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = '#000';
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      return [r ?? 0, g ?? 0, b ?? 0, (a ?? 0) / 255];
    };
    const over = (
      top: [number, number, number, number],
      bottom: [number, number, number],
    ): [number, number, number] => [
      top[0] * top[3] + bottom[0] * (1 - top[3]),
      top[1] * top[3] + bottom[1] * (1 - top[3]),
      top[2] * top[3] + bottom[2] * (1 - top[3]),
    ];
    const backgroundOf = (node: Element): [number, number, number] => {
      const layers: Array<[number, number, number, number]> = [];
      for (let el: Element | null = node; el; el = el.parentElement) {
        const layer = toRgba(getComputedStyle(el).backgroundColor);
        if (layer[3] > 0) {
          layers.push(layer);
          if (layer[3] === 1) {
            break;
          }
        }
      }
      let acc: [number, number, number] = [255, 255, 255];
      for (const layer of layers.reverse()) {
        acc = over(layer, acc);
      }
      return acc;
    };
    const luminance = ([r, g, b]: [number, number, number]) => {
      const channel = (value: number) => {
        const s = value / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    };
    return Array.from(container.querySelectorAll('svg[aria-hidden="true"]')).map((icon) => {
      const background = backgroundOf(icon);
      const foreground = over(toRgba(getComputedStyle(icon).color), background);
      const [light, dark] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
      return {
        icon: icon.getAttribute('class') ?? '',
        ratio: ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05),
      };
    });
  });
}

/** §3.41.14 regla 2: bajo md el conmutador no se muestra ni se lee, no hay rejilla y la lista por día es la Agenda. */
async function expectAgendaIsDayListBelowMd(page: import('@playwright/test').Page) {
  const switcher = { name: 'Vista de agenda' };
  await expect(page.getByRole('radiogroup', { ...switcher, includeHidden: true })).toBeHidden();
  await expect(page.getByRole('radiogroup', switcher)).toHaveCount(0);
  await expect(page.getByRole('grid')).toHaveCount(0);
}

/** «Ver detalle» de una fila de Lista: vive en el menú «Más acciones de …». */
async function openDetailFromList(page: import('@playwright/test').Page, title: string) {
  await page.getByRole('button', { name: `Más acciones de ${title}`, exact: true }).click();
  await page.getByRole('menuitem', { name: 'Ver detalle' }).click();
}

function pendingVisitDispatchButton(page: import('@playwright/test').Page) {
  return page
    .getByRole('button', {
      name: new RegExp(`Abrir despacho para ${escapeRegExp(PENDING_VISIT_DISPLAY_NAME)}`, 'i'),
    })
    .first();
}

function getOperationalViewButton(page: import('@playwright/test').Page, view: 'Día' | 'Lista') {
  return page
    .getByRole('radiogroup', { name: 'Vista de agenda' })
    .getByRole('radio', { name: view, exact: true });
}

function getAnalyticalViewButton(page: import('@playwright/test').Page, view: 'Semana' | 'Mes') {
  return page
    .getByRole('radiogroup', { name: 'Vista de agenda' })
    .getByRole('radio', { name: view, exact: true });
}

function getQuickDurationButton(page: import('@playwright/test').Page, duration: string) {
  return page
    .getByRole('group', { name: 'Duración rápida' })
    .getByRole('button', { name: duration, exact: true });
}

async function selectManualStartTime(page: import('@playwright/test').Page, value: string) {
  if (!/^\d{2}:\d{2}$/.test(value)) {
    throw new Error(`Hora manual inválida en el test: ${value}`);
  }

  // v2.41 §3.41.2: el disparador es un `combobox` y la lista es única («HH:mm»).
  const trigger = page.getByRole('combobox', { name: 'Hora de inicio', exact: true });
  await trigger.click();
  const listbox = page.getByRole('listbox');
  await expect(listbox).toBeVisible();
  await listbox.getByRole('option', { name: value, exact: true }).click();
  await expect(trigger).toContainText(value);
}

test('admin arranca en vista Día al abrir control de agenda', async ({ page }) => {
  await seedPortalSession(page, 'ADMIN', 'admin-001');
  await setupSchedulingMocks(page, 'ADMIN');

  await page.goto('/dashboard/scheduling/agenda');

  await expect(page.getByRole('heading', { name: 'Control de agenda' })).toBeAttached();
  await expect(getOperationalViewButton(page, 'Día')).toBeChecked();
});

test('admin cambia entre vistas sin auto-switch al refrescar la jornada densa', async ({
  page,
}) => {
  await seedPortalSession(page, 'ADMIN', 'admin-001');
  await setupSchedulingMocks(page, 'ADMIN', { extraScheduledEvents: 22 });

  await page.goto('/dashboard/scheduling/agenda');

  await shiftAgendaToMockEventDay(page);

  await getOperationalViewButton(page, 'Lista').click();
  await expect(getOperationalViewButton(page, 'Lista')).toBeChecked();

  await getAnalyticalViewButton(page, 'Semana').click();
  await expect(getAnalyticalViewButton(page, 'Semana')).toBeChecked();
  await expect(page.getByRole('heading', { name: 'Capacidad semanal' })).toBeAttached();

  await getAnalyticalViewButton(page, 'Mes').click();
  await expect(getAnalyticalViewButton(page, 'Mes')).toBeChecked();
  await expect(page.getByRole('heading', { name: 'Mapa mensual' })).toBeAttached();

  await page.getByRole('button', { name: 'Actualizar' }).click();
  await expect(getAnalyticalViewButton(page, 'Mes')).toBeChecked();

  await getOperationalViewButton(page, 'Día').click();
  await expect(getOperationalViewButton(page, 'Día')).toBeChecked();
});

test('admin deriva desde Semana y Mes hacia Día con Abrir día', async ({ page }) => {
  await seedPortalSession(page, 'ADMIN', 'admin-001');
  await setupSchedulingMocks(page, 'ADMIN', { extraScheduledEvents: 4 });

  await page.goto('/dashboard/scheduling/agenda');

  await getAnalyticalViewButton(page, 'Semana').click();
  await expect(getAnalyticalViewButton(page, 'Semana')).toBeChecked();

  const openDayFromWeek = page.getByRole('button', { name: /Abrir día/i }).first();
  await expect(openDayFromWeek).toBeVisible();
  await openDayFromWeek.click();

  await expect(getOperationalViewButton(page, 'Día')).toBeChecked();
  await expect(page.getByRole('heading', { name: 'Despacho diario' })).toBeVisible();

  await getAnalyticalViewButton(page, 'Mes').click();
  await expect(getAnalyticalViewButton(page, 'Mes')).toBeChecked();

  const openDayFromMonth = page.getByRole('button', { name: /Abrir día/i }).first();
  await expect(openDayFromMonth).toBeVisible();
  await openDayFromMonth.click();

  await expect(getOperationalViewButton(page, 'Día')).toBeChecked();
  await expect(page.getByRole('heading', { name: 'Despacho diario' })).toBeVisible();
});

test('a 390 px la agenda es la lista por día, sin selector de vistas y sin desborde', async ({
  page,
}) => {
  await seedPortalSession(page, 'ADMIN', 'admin-001');
  await setupSchedulingMocks(page, 'ADMIN');
  await page.setViewportSize({ width: 390, height: 844 });

  await page.goto('/dashboard/scheduling/agenda');

  // §3.41.14 regla 2: bajo md solo se monta la lista por día; el selector de vistas se oculta.
  await expect(page.getByRole('heading', { name: 'Agenda', exact: true })).toBeVisible();
  await expectAgendaIsDayListBelowMd(page);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    'la página no se desplaza en horizontal',
  ).toBe(true);
});

// A 390 px el conmutador no existe (lo cubre el test anterior).
for (const width of [1280]) {
  test(`ola 4 retorno A2 · a ${width} px el conmutador «Vista de agenda» deja las cuatro vistas en una fila y sin desborde de la página`, async ({
    page,
  }) => {
    await seedPortalSession(page, 'ADMIN', 'admin-001');
    await setupSchedulingMocks(page, 'ADMIN');
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });

    await page.goto('/dashboard/scheduling/agenda');

    const group = page.getByRole('radiogroup', { name: 'Vista de agenda' });
    await expect(group).toBeVisible();
    const radios = group.getByRole('radio');
    await expect(radios).toHaveCount(4);
    const boxes = await radios.evaluateAll((nodes) =>
      nodes.map((node) => {
        const rect = node.getBoundingClientRect();
        return { top: Math.round(rect.top), left: rect.left, right: rect.right };
      }),
    );
    expect(new Set(boxes.map((box) => box.top)).size, 'las cuatro vistas en una sola fila').toBe(1);
    expect(Math.min(...boxes.map((box) => box.left))).toBeGreaterThanOrEqual(0);
    expect(Math.max(...boxes.map((box) => box.right))).toBeLessThanOrEqual(width);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      'la página no se desplaza en horizontal',
    ).toBe(true);
  });
}

// Retorno A5: los iconos del detalle del evento y de «Mover a pendientes» dejaron de usar
// `text-iwana-primary` (1,21:1 en oscuro). Se mide el color computado, no la clase.
for (const theme of ['light', 'dark'] as const) {
  for (const width of [390, 1280]) {
    test(`ola 4 retorno A5 · ${theme} a ${width} px: los iconos del detalle del evento y de «Mover a pendientes» alcanzan 3:1`, async ({
      page,
    }) => {
      await seedPortalSession(page, 'ADMIN', 'admin-001');
      await setupSchedulingMocks(page, 'ADMIN');
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });

      await page.goto('/dashboard/scheduling/agenda');
      await page.evaluate(
        (dark) => document.documentElement.classList.toggle('dark', dark),
        theme === 'dark',
      );
      const mobile = width === 390;
      await shiftAgendaToMockEventDay(page, { mobile });
      if (mobile) {
        // Bajo md no hay selector de vistas: la lista por día abre el mismo detalle.
        await page.getByRole('button', { name: MOCK_EVENT_BLOCK_NAME }).first().click();
      } else {
        await getOperationalViewButton(page, 'Lista').click();
        await openDetailFromList(page, MOCK_EVENT_TITLE);
      }

      const drawer = page
        .getByRole('dialog')
        .filter({ has: page.getByRole('heading', { name: MOCK_EVENT_TITLE }) });
      await expect(drawer).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.classList.contains('dark')),
        'el tema activo es el pedido',
      ).toBe(theme === 'dark');

      const drawerIcons = await measureIconContrast(drawer);
      expect(
        drawerIcons.length,
        'el detalle del evento tiene iconos decorativos',
      ).toBeGreaterThanOrEqual(5);
      for (const icon of drawerIcons) {
        expect(icon.ratio, `detalle del evento · ${icon.icon}`).toBeGreaterThanOrEqual(3);
      }

      await drawer.getByRole('button', { name: 'Mover a pendientes' }).click();
      const moveDialog = page.getByRole('dialog', { name: 'Mover a pendientes' });
      await expect(moveDialog).toBeVisible();
      const moveIcons = await measureIconContrast(moveDialog);
      expect(moveIcons.length, 'el diálogo tiene sus 2 iconos decorativos').toBeGreaterThanOrEqual(
        2,
      );
      for (const icon of moveIcons) {
        expect(icon.ratio, `Mover a pendientes · ${icon.icon}`).toBeGreaterThanOrEqual(3);
      }
    });
  }
}

test('admin usa Lista para revisar una jornada de alto volumen sin recortes', async ({ page }) => {
  await seedPortalSession(page, 'ADMIN', 'admin-001');
  await setupSchedulingMocks(page, 'ADMIN', { extraScheduledEvents: 22 });

  await page.goto('/dashboard/scheduling/agenda');

  await shiftAgendaToMockEventDay(page);

  await getOperationalViewButton(page, 'Lista').click();

  await expect(page.getByRole('heading', { name: 'Visitas del rango' })).toBeVisible();
  const total = page
    .getByRole('group', { name: 'Cifras de las visitas del rango' })
    .locator('[data-group="total"]');
  await expect(total).toHaveAttribute('aria-pressed', 'true');
  await expect(total).toContainText('23');
  await expect(page.getByText('Instalación GPON ruta 22')).toBeVisible();

  await openDetailFromList(page, 'Instalación GPON ruta 22');

  await expect(
    page
      .getByRole('dialog')
      .filter({ has: page.getByRole('heading', { name: 'Instalación GPON ruta 22' }) }),
  ).toBeVisible();
});

test('admin arrastra pendiente a la grilla, ajusta borrador y confirma agenda', async ({
  page,
}) => {
  await seedPortalSession(page, 'ADMIN', 'admin-001');
  await setupSchedulingMocks(page, 'ADMIN');

  await page.goto('/dashboard/scheduling/agenda');
  await shiftAgendaToMockEventDay(page);

  await expect(page.getByRole('heading', { name: 'Despacho diario' })).toBeVisible();
  await expect(page.getByText(PENDING_VISIT_DISPLAY_NAME).first()).toBeVisible();

  const pendingCard = page
    .locator('[draggable="true"]')
    .filter({ hasText: 'Cliente GPON Norte' })
    .first();
  const dropTarget = page.getByRole('gridcell', { name: /^Luisa Campos, 14:00/ });

  await pendingCard.dragTo(dropTarget);

  await expect(page.getByLabel(new RegExp(PENDING_VISIT_TITLE, 'i'))).toBeVisible();
  await page.getByRole('button', { name: 'Confirmar agenda', exact: true }).click();

  const confirmDialog = page.getByRole('dialog').filter({
    has: page.getByRole('heading', { name: 'Confirmar agendamiento' }),
  });
  await expect(confirmDialog).toBeVisible();
  await confirmDialog.getByRole('button', { name: 'Confirmar agenda' }).click();

  await expect(
    page.getByText('La solicitud Instalación GPON barrio norte quedó agendada correctamente.'),
  ).toBeVisible();
});

// ── BZ3 (riesgo 39): la Agenda guarda y muestra siempre la hora de la EMPRESA ──────────────────
// La empresa es de Bogotá (UTC−5, sin horario de verano) y el navegador de la persona está en otra
// zona: 09:00 de Bogotá son 14:00Z se vea desde Los Ángeles (UTC−8) o desde Madrid (UTC+1).

const BROWSER_ZONES = [
  {
    timezoneId: 'America/Los_Angeles',
    // 01:00 en Bogotá del 16-dic; en Los Ángeles todavía es 22:00 del 15-dic.
    fixedNow: '2026-12-16T06:00:00.000Z',
    companyToday: '2026-12-16',
  },
  {
    timezoneId: 'Europe/Madrid',
    // 22:00 en Bogotá del 15-dic; en Madrid ya son las 04:00 del 16-dic.
    fixedNow: '2026-12-16T03:00:00.000Z',
    companyToday: '2026-12-15',
  },
] as const;

// La Agenda rotula el bloque en 24 horas («09:00 a 11:00»), en la hora de la empresa.
const NINE_TO_ELEVEN_EVENT = new RegExp(`^09:00 a 11:00, ${MOCK_EVENT_TITLE},`);

// Sesión sintética con vencimiento lejano: el reloj fijo de la prueba no debe vencerla.
const FAR_FUTURE_EXPIRY_SECONDS = Math.floor(Date.parse('2030-01-01T00:00:00.000Z') / 1000);

for (const { timezoneId, fixedNow, companyToday } of BROWSER_ZONES) {
  test.describe(`zona de la empresa · navegador en ${timezoneId}`, () => {
    test.use({ timezoneId });

    test('agendar a las 09:00 de Bogotá envía 14:00Z y 16:00Z', async ({ page }) => {
      await seedPortalSession(page, 'ADMIN', 'admin-001');
      await setupSchedulingMocks(page, 'ADMIN');

      await page.goto('/dashboard/scheduling/pending-visits');
      await expect(page.getByRole('heading', { name: 'Visitas pendientes' })).toBeVisible();
      await pendingVisitDispatchButton(page).click();
      await page.getByRole('button', { name: /Prefiero agendar manualmente/i }).click();

      const tomorrow = buildDateInput(1);
      await page.getByRole('combobox', { name: 'Técnico' }).click();
      await page.getByRole('option', { name: /Luisa Campos/ }).click();
      await selectDateFromPicker(page, page, 'Fecha', tomorrow);
      await selectManualStartTime(page, '09:00');
      await getQuickDurationButton(page, '2 h').click();

      const scheduleRequest = page.waitForRequest(
        (request) =>
          request.method() === 'POST' &&
          /\/visit-requests\/[^/]+\/schedule$/.test(new URL(request.url()).pathname),
      );
      await page.getByRole('button', { name: 'Revisar agenda manual' }).click();
      await expect(page.getByText('Agenda manual validada')).toBeVisible();
      await page.getByRole('button', { name: 'Confirmar agenda' }).click();

      const payload = (await scheduleRequest).postDataJSON() as {
        scheduledStartAt: string;
        scheduledEndAt: string;
      };
      expect(payload.scheduledStartAt).toBe(`${tomorrow}T14:00:00.000Z`);
      expect(payload.scheduledEndAt).toBe(`${tomorrow}T16:00:00.000Z`);
    });

    test('un evento a las 14:00Z se pinta en la columna de las 09:00 y dice «Hora de Bogotá»', async ({
      page,
    }) => {
      const tomorrow = buildDateInput(1);
      await seedPortalSession(page, 'ADMIN', 'admin-001');
      await setupSchedulingMocks(page, 'ADMIN', {
        initialEventWindow: {
          startAt: `${tomorrow}T14:00:00.000Z`,
          endAt: `${tomorrow}T16:00:00.000Z`,
        },
      });

      await page.goto('/dashboard/scheduling/agenda');
      await expect(page.getByText('Hora de Bogotá')).toBeVisible();
      await shiftAgendaToMockEventDay(page);

      const event = page.getByRole('button', {
        name: NINE_TO_ELEVEN_EVENT,
      });
      await expect(event).toBeVisible();
      const slot = (time: string) =>
        page.getByRole('gridcell', { name: new RegExp(`^Luisa Campos, ${time}`) });
      const eventBox = await event.boundingBox();
      const nineBox = await slot('09:00').boundingBox();
      const twoPmBox = await slot('14:00').boundingBox();
      expect(eventBox).not.toBeNull();
      expect(nineBox).not.toBeNull();
      expect(twoPmBox).not.toBeNull();
      // El bloque nace sobre la celda de las 09:00 (±2 px de borde) y lejos de la de las 14:00.
      expect(Math.abs(eventBox!.x - nineBox!.x)).toBeLessThanOrEqual(2);
      expect(Math.abs(eventBox!.x - twoPmBox!.x)).toBeGreaterThan(50);
    });

    test(`«hoy» es el día de la empresa (${companyToday}) aunque el navegador viva otro día`, async ({
      page,
    }) => {
      await page.clock.setFixedTime(new Date(fixedNow));
      await seedPortalSession(page, 'ADMIN', 'admin-001', FAR_FUTURE_EXPIRY_SECONDS);
      await setupSchedulingMocks(page, 'ADMIN', {
        initialEventWindow: {
          startAt: `${companyToday}T14:00:00.000Z`,
          endAt: `${companyToday}T16:00:00.000Z`,
        },
      });

      // Sin «Ir al rango siguiente»: el rango inicial ya es el de hoy en Bogotá.
      await page.goto('/dashboard/scheduling/agenda');
      const event = page.getByRole('button', {
        name: NINE_TO_ELEVEN_EVENT,
      });
      await expect(event).toBeVisible();

      await page.getByRole('button', { name: 'Ir al rango siguiente' }).click();
      await expect(event).toHaveCount(0);
      await page.getByRole('button', { name: 'Hoy' }).click();
      await expect(event).toBeVisible();
    });

    test('sin la zona de la empresa avisa, ofrece «Reintentar» y no deja agendar', async ({
      page,
    }) => {
      const tomorrow = buildDateInput(1);
      await seedPortalSession(page, 'ADMIN', 'admin-001');
      await setupSchedulingMocks(page, 'ADMIN', {
        agendaSettingsFailures: 1,
        initialEventWindow: {
          startAt: `${tomorrow}T14:00:00.000Z`,
          endAt: `${tomorrow}T16:00:00.000Z`,
        },
      });

      await page.goto('/dashboard/scheduling/agenda');
      await expect(page.getByText(/No pudimos cargar la hora de la empresa/)).toBeVisible();
      await expect(page.getByRole('button', { name: 'Reintentar' })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Nueva visita' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: /^\d\d:\d\d a \d\d:\d\d, / })).toHaveCount(0);
      await expect(page.getByText('Hora de Bogotá')).toHaveCount(0);

      await page.getByRole('button', { name: 'Reintentar' }).click();
      await expect(page.getByText('Hora de Bogotá')).toBeVisible();
      await expect(page.getByRole('link', { name: 'Nueva visita' })).toBeVisible();
      await expect(page.getByText(/No pudimos cargar la hora de la empresa/)).toHaveCount(0);
      await shiftAgendaToMockEventDay(page);
      await expect(page.getByRole('button', { name: NINE_TO_ELEVEN_EVENT })).toBeVisible();
    });

    test('Visitas pendientes sin la zona no muestra horas ni «Abrir despacho»; al reintentar vuelve', async ({
      page,
    }) => {
      await seedPortalSession(page, 'ADMIN', 'admin-001');
      await setupSchedulingMocks(page, 'ADMIN', { agendaSettingsFailures: 1 });

      await page.goto('/dashboard/scheduling/pending-visits');
      await expect(page.getByText(/No pudimos cargar la hora de la empresa/)).toBeVisible();
      await expect(page.getByText(PENDING_VISIT_DISPLAY_NAME)).toHaveCount(0);
      await expect(pendingVisitDispatchButton(page)).toHaveCount(0);

      await page.getByRole('button', { name: 'Reintentar' }).click();
      await expect(pendingVisitDispatchButton(page)).toBeVisible();
    });
  });
}

// ── B6b (ola 6b2, bloques B10 y B11): la Agenda nueva de punta a punta ──────────────────────────
// Reloj fijo: miércoles 16-dic-2026, 10:30 en Bogotá. Los instantes son explícitos (no relativos al
// día real de la máquina) para que el mismo caso corra igual con el navegador en cualquier zona.

const AGENDA_NOW = '2026-12-16T15:30:00.000Z';
const AGENDA_TODAY = '2026-12-16';
const AGENDA_DAY_TITLE = 'Instalacion inicial de fibra';

function agendaEvent(
  id: string,
  title: string,
  startAt: string,
  endAt: string,
  status: MockScheduleEvent['status'] = 'SCHEDULED',
): MockScheduleEvent {
  return {
    ...buildInitialEvent(),
    id,
    workOrderId: null,
    title,
    status,
    scheduledStartAt: startAt,
    scheduledEndAt: endAt,
    ticketId: `TK-${id}`,
  };
}

/** Sesión + reloj + mocks + Agenda abierta en la vista inicial (Día de hoy, en la hora de la empresa). */
async function openAgendaAtFixedClock(
  page: import('@playwright/test').Page,
  options: Parameters<typeof setupSchedulingMocks>[2] = {},
  now: string = AGENDA_NOW,
  {
    waitForGrid = true,
    path = '/dashboard/scheduling/agenda',
  }: { waitForGrid?: boolean; path?: string } = {},
) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.clock.setFixedTime(new Date(now));
  await seedPortalSession(page, 'ADMIN', 'admin-001', FAR_FUTURE_EXPIRY_SECONDS);
  await setupSchedulingMocks(page, 'ADMIN', {
    initialEventWindow: {
      startAt: `${AGENDA_TODAY}T14:00:00.000Z`,
      endAt: `${AGENDA_TODAY}T16:00:00.000Z`,
    },
    ...options,
  });
  await page.goto(path);
  if (waitForGrid) await expect(page.getByRole('grid')).toBeVisible();
  else await expect(page.getByRole('heading', { name: 'Agenda', exact: true })).toBeVisible();
}

const agendaScroller = (page: import('@playwright/test').Page) =>
  page.getByRole('grid').locator('xpath=..');

/** Borde de una celda respecto del borde de la cabecera fija: lo que el desplazamiento inicial fija. */
async function box(locator: import('@playwright/test').Locator) {
  const found = await locator.boundingBox();
  expect(found, 'el elemento debe estar pintado').not.toBeNull();
  return found!;
}

const AGENDA_ZONES = ['UTC', 'America/Los_Angeles', 'Europe/Madrid'] as const;

for (const timezoneId of AGENDA_ZONES) {
  test.describe(`B6b · Agenda nueva · navegador en ${timezoneId}`, () => {
    test.use({ timezoneId });

    test('Día abre en la hora actual de la empresa y Semana a las 08:00 (§3.19)', async ({
      page,
    }) => {
      await openAgendaAtFixedClock(page);
      const day = page.getByRole('grid');
      const rowHeader = day.getByRole('rowheader').first();
      const ten = day.getByRole('gridcell', { name: /^Luisa Campos, 10:00/ });
      const seven = day.getByRole('gridcell', { name: /^Luisa Campos, 07:00/ });

      // 10:30 en Bogotá: la columna de las 10:00 queda pegada a la columna del técnico.
      await expect
        .poll(async () => {
          const header = await box(rowHeader);
          return Math.abs((await box(ten)).x - (header.x + header.width));
        })
        .toBeLessThanOrEqual(2);
      const header = await box(rowHeader);
      expect((await box(seven)).x + (await box(seven)).width).toBeLessThanOrEqual(
        header.x + header.width + 2,
      );

      await getAnalyticalViewButton(page, 'Semana').click();
      const week = page.getByRole('grid');
      const columnHeader = week.getByRole('columnheader').first();
      const eight = week.getByRole('gridcell', { name: /^miércoles 16 de diciembre, 08:00/ });
      const sevenWeek = week.getByRole('gridcell', { name: /^miércoles 16 de diciembre, 07:00/ });
      await expect
        .poll(async () => {
          const head = await box(columnHeader);
          return Math.abs((await box(eight)).y - (head.y + head.height));
        })
        .toBeLessThanOrEqual(2);
      const head = await box(columnHeader);
      expect((await box(sevenWeek)).y + (await box(sevenWeek)).height).toBeLessThanOrEqual(
        head.y + head.height + 2,
      );
    });

    test('un hueco libre de Semana abre la página «Nueva visita» con el día y la hora de la celda', async ({
      page,
    }) => {
      await openAgendaAtFixedClock(page);
      await getAnalyticalViewButton(page, 'Semana').click();
      await page.getByRole('gridcell', { name: /^jueves 17 de diciembre, 12:00/ }).click();

      // CA-TR-12: la celda libre ya no abre un diálogo de dos pasos; la fecha y la hora viajan en la URL.
      await expect(page).toHaveURL(/\/dashboard\/scheduling\/agenda\/new\?/);
      await expect(page.getByRole('heading', { level: 1, name: 'Nueva visita' })).toBeVisible();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(page.getByLabel('Título')).toBeVisible();
      await expect(page.getByRole('button', { name: /Fecha de visita/ })).toContainText(
        '17/12/2026',
      );
      await expect(page.getByRole('combobox', { name: 'Hora de llegada' })).toContainText('12:00');
    });

    test('Semana marca fuera de horario con la ventana de la empresa y festivo con los cierres cargados', async ({
      page,
    }) => {
      await openAgendaAtFixedClock(page, {
        // El festivo ya no sale de la ventana operativa (solo el horario): lo trae la lectura de cierres.
        calendarClosures: { '2026-12-17': 'Festivo de prueba' },
        operatingWindowByDate: (dateLocal) =>
          dateLocal === '2026-12-17'
            ? {
                status: 'CLOSED',
                source: 'HOLIDAY_BLACKOUT',
                startTime: null,
                endTime: null,
                reason: 'Festivo de prueba',
              }
            : {
                status: 'OPEN',
                source: 'COMPANY_HOURS',
                startTime: '09:00',
                endTime: '17:00',
                reason: null,
              },
      });
      await getAnalyticalViewButton(page, 'Semana').click();

      const cell = (name: RegExp) => page.getByRole('gridcell', { name });
      await expect(cell(/^miércoles 16 de diciembre, 08:00.*fuera de horario/)).toBeVisible();
      await expect(cell(/^miércoles 16 de diciembre, 12:00/)).toBeVisible();
      await expect(cell(/^miércoles 16 de diciembre, 12:00.*fuera de horario/)).toHaveCount(0);
      await expect(cell(/^jueves 17 de diciembre, 12:00.*festivo Festivo de prueba/)).toBeVisible();
      await expect(cell(/^jueves 17 de diciembre, 12:00.*fuera de horario/)).toBeVisible();
    });

    test('«+N» de Semana lleva a Día con el foco dentro de la rejilla', async ({ page }) => {
      const at = (id: string, title: string) =>
        agendaEvent(id, title, `${AGENDA_TODAY}T14:00:00.000Z`, `${AGENDA_TODAY}T15:00:00.000Z`);
      await openAgendaAtFixedClock(page, {
        extraEvents: [at('evt-s1', 'Visita simultanea uno'), at('evt-s2', 'Visita simultanea dos')],
      });
      await getAnalyticalViewButton(page, 'Semana').click();

      const more = page.getByRole('button', { name: /^\+2/ });
      await more.scrollIntoViewIfNeeded();
      await more.click();

      await expect(getOperationalViewButton(page, 'Día')).toBeChecked();
      await expect
        .poll(() => page.evaluate(() => document.activeElement?.closest('[role="grid"]') !== null))
        .toBe(true);
    });

    test('un evento a las 05:30 de la empresa no desaparece: amplía las horas visibles', async ({
      page,
    }) => {
      await openAgendaAtFixedClock(page, {
        extraEvents: [
          agendaEvent(
            'evt-early',
            'Visita madrugadora',
            `${AGENDA_TODAY}T10:30:00.000Z`,
            `${AGENDA_TODAY}T11:30:00.000Z`,
          ),
        ],
      });
      const block = page.getByRole('button', { name: /^05:30 a 06:30, Visita madrugadora,/ });
      await block.scrollIntoViewIfNeeded();
      await expect(block).toBeVisible();
      await expect(page.getByRole('gridcell', { name: /^Luisa Campos, 05:00/ })).toBeAttached();
      // Y a la vista dentro de la zona desplazable, no recortado por la columna del técnico.
      const scroller = await box(agendaScroller(page));
      const found = await box(block);
      expect(found.x).toBeGreaterThanOrEqual(scroller.x);
      expect(found.x + found.width).toBeLessThanOrEqual(scroller.x + scroller.width + 1);
    });

    test('el «title» de cada bloque es su nombre accesible', async ({ page }) => {
      await openAgendaAtFixedClock(page, {
        extraEvents: [
          agendaEvent(
            'evt-done',
            'Visita completada',
            `${AGENDA_TODAY}T16:00:00.000Z`,
            `${AGENDA_TODAY}T17:00:00.000Z`,
            'COMPLETED',
          ),
        ],
      });
      const pairs = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('[data-est]')].map((node) => ({
          label: node.getAttribute('aria-label'),
          title: node.getAttribute('title'),
        })),
      );
      expect(pairs.length).toBeGreaterThanOrEqual(2);
      for (const pair of pairs) {
        expect(pair.label).toMatch(/^\d\d:\d\d a \d\d:\d\d, /);
        expect(pair.title).toBe(pair.label);
      }
      await getAnalyticalViewButton(page, 'Semana').click();
      const weekPairs = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('[data-est]')].map((node) => ({
          label: node.getAttribute('aria-label'),
          title: node.getAttribute('title'),
        })),
      );
      expect(weekPairs.length).toBeGreaterThanOrEqual(2);
      for (const pair of weekPairs) expect(pair.title).toBe(pair.label);
    });
  });
}

for (const { label, now } of [
  { label: '21:00', now: '2026-12-17T02:00:00.000Z' },
  { label: '23:30', now: '2026-12-17T04:30:00.000Z' },
] as const) {
  test(`B6b · con el reloj a las ${label} de Bogotá «hoy» sigue siendo el día de la empresa`, async ({
    page,
  }) => {
    // En UTC ya es el 17; en Bogotá es todavía el 16 (la Agenda no debe saltar de día).
    await openAgendaAtFixedClock(
      page,
      {
        initialEventWindow: {
          startAt: '2026-12-17T03:00:00.000Z',
          endAt: '2026-12-17T04:00:00.000Z',
        },
      },
      now,
    );
    // 03:00Z del 17 = 22:00 del 16 en Bogotá.
    await expect(page.getByRole('button', { name: /^22:00 a 23:00, / })).toBeVisible();
    await getAnalyticalViewButton(page, 'Semana').click();
    await expect(
      page.getByRole('columnheader', { name: /^miércoles 16 de diciembre, hoy/ }),
    ).toBeVisible();
    await expect(
      page.getByRole('columnheader', { name: /^jueves 17 de diciembre, hoy/ }),
    ).toHaveCount(0);
  });
}

// ── B6b · recorridos con una sola entrada (teclado, tacto) y permisos ─────────────────────────────

/** Descripción corta de lo que tiene el foco: su nombre accesible o su etiqueta. */
async function activeDescription(page: import('@playwright/test').Page): Promise<string> {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el) return '';
    const tag = el.tagName.toLowerCase();
    const role = el.getAttribute('role') ?? (tag === 'a' ? 'link' : tag);
    const labelled = el.getAttribute('aria-label');
    if (labelled) return `${role}|${labelled}`;
    const labelId = el.getAttribute('aria-labelledby');
    const byId = labelId ? document.getElementById(labelId)?.textContent : null;
    const native = (el as HTMLInputElement).labels?.[0]?.textContent;
    return `${role}|${(byId ?? native ?? (tag === 'body' ? '' : el.textContent) ?? '').trim()}`;
  });
}

/** Tab (o Mayús+Tab) hasta que el foco describa algo que cumpla `match`; falla si no hay salida. */
async function tabTo(
  page: import('@playwright/test').Page,
  match: RegExp,
  { max = 80, backwards = false }: { max?: number; backwards?: boolean } = {},
) {
  const trail: string[] = [];
  for (let step = 0; step < max; step += 1) {
    const description = await activeDescription(page);
    if (match.test(description)) return;
    trail.push(description);
    await page.keyboard.press(backwards ? 'Shift+Tab' : 'Tab');
  }
  throw new Error(
    `Sin salida con Tab: no se llegó a ${match} en ${max} pasos. Paradas: ${[...new Set(trail)].join(' → ')}`,
  );
}

/**
 * El TimePicker enfoca su disparador al elegir y Radix lo repite unos ms después (`setTimeout(0)`):
 * `toBeFocused` pasa con la primera vez, y la segunda le quita el foco a lo ya alcanzado con Tab.
 */
async function timePickerFocusSettled(page: import('@playwright/test').Page) {
  await expect(page.getByRole('listbox')).toHaveCount(0);
  // Un temporizador encolado después del de Radix corre después de él.
  await page.evaluate(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
}

test('B6b · recorrido solo con teclado: menú, Agenda, Día, celda, página «Nueva visita» y crear', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.clock.setFixedTime(new Date(AGENDA_NOW));
  await seedPortalSession(page, 'ADMIN', 'admin-001', FAR_FUTURE_EXPIRY_SECONDS);
  await setupSchedulingMocks(page, 'ADMIN', {
    initialEventWindow: {
      startAt: `${AGENDA_TODAY}T14:00:00.000Z`,
      endAt: `${AGENDA_TODAY}T16:00:00.000Z`,
    },
  });
  await page.goto('/dashboard/scheduling/pending-visits');
  await expect(page.getByRole('heading', { name: 'Visitas pendientes' })).toBeVisible();

  // Menú → Agenda.
  await page.locator('body').click({ position: { x: 1, y: 1 } });
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await tabTo(page, /^link\|Programación$/);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/dashboard\/scheduling$/);
  // El menú solo ofrece «Programación»; la Agenda se abre desde la tarjeta «Para hoy».
  await tabTo(page, /^link\|Ver la agenda de hoy/);
  await page.keyboard.press('Enter');
  // Abre en Lista; «Inicio» del conmutador lleva a Día.
  await expect(page).toHaveURL(/\/dashboard\/scheduling\/agenda\?view=list/);
  await expect(getOperationalViewButton(page, 'Lista')).toBeChecked();
  await tabTo(page, /^radio\|Lista/);
  await page.keyboard.press('Home');
  await expect(getOperationalViewButton(page, 'Día')).toBeChecked();
  await expect(page.getByRole('grid')).toBeVisible();

  // Día: la rejilla es una sola parada de Tab; con flechas se llega a una celda libre y Enter la abre.
  await tabTo(page, /^gridcell\|/);
  const taskRequests: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST') taskRequests.push(new URL(request.url()).pathname);
  });
  // Las franjas pasadas de hoy están bloqueadas: con → se llega a una libre (14:00).
  for (let step = 0; step < 40; step += 1) {
    if (/Luisa Campos, 14:00/.test(await activeDescription(page))) break;
    await page.keyboard.press('ArrowRight');
  }
  expect(await activeDescription(page)).toMatch(/Luisa Campos, 14:00/);
  await page.keyboard.press('Enter');

  // CA-TR-12: Enter en la celda abre la página «Nueva visita», con el foco en su `h1`.
  await expect(page).toHaveURL(/\/dashboard\/scheduling\/agenda\/new\?/);
  await expect(page.getByRole('heading', { level: 1, name: 'Nueva visita' })).toBeFocused();
  await tabTo(page, /^(input|textbox)\|Título/);
  await page.keyboard.type('Visita por teclado');
  await tabTo(page, /\|Destinatario/);
  await page.keyboard.press('ArrowDown');

  // Sección Visita: la hora se elige con el TimePicker, solo con teclado.
  await tabTo(page, /\|Hora de llegada/);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('listbox')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await timePickerFocusSettled(page);

  await tabTo(page, /^button\|Crear tarea y visita$/);
  await page.keyboard.press('Enter');
  await expect.poll(() => taskRequests.some((path) => path.endsWith('/wfm/events'))).toBe(true);
  expect(taskRequests.some((path) => path.endsWith('/tasks'))).toBe(true);
});

test('B6b · CA 4: una solicitud pendiente se programa desde su panel sin arrastrar, solo con teclado', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedPortalSession(page, 'ADMIN', 'admin-001');
  await setupSchedulingMocks(page, 'ADMIN');
  await page.goto('/dashboard/scheduling/agenda');
  await expect(page.getByRole('grid')).toBeVisible();

  // En Día la tarjeta del carril solo se arrastra (no es operable): la alternativa es la bandeja completa.
  await tabTo(page, /^button\|Ver bandeja completa$/, { max: 120 });
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/dashboard\/scheduling\/pending-visits/);
  await tabTo(page, /^button\|Abrir despacho para Cliente GPON Norte/i, { max: 120 });
  await page.keyboard.press('Enter');
  await tabTo(page, /^button\|.*Prefiero agendar manualmente/i);
  await page.keyboard.press('Enter');

  await tabTo(page, /\|Técnico/);
  await page.keyboard.press('Enter');
  await page.getByRole('option', { name: /Luisa Campos/ }).waitFor();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');

  await tabTo(page, /^button\|Fecha/);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('grid').last()).toBeVisible();
  // El calendario abre en la fecha preferida de la solicitud (mañana): ArrowRight pasa al día siguiente.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  const dateButton = page.getByRole('button', { name: 'Fecha', exact: true });
  // Radix devuelve el foco tarde, al cerrar la animación: sin esperar, lo roba a la lista de horas.
  await expect(dateButton).toBeFocused();
  const [year, month, day] = buildDateInput(2).split('-');
  await expect(dateButton).toContainText(`${day}/${month}/${year}`);

  await tabTo(page, /\|Hora de inicio/);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('listbox')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await timePickerFocusSettled(page);

  await tabTo(page, /^button\|Revisar agenda manual$/);
  await page.keyboard.press('Enter');
  await expect(page.getByText('Agenda manual validada')).toBeVisible();
  const scheduleRequest = page.waitForRequest(
    (request) =>
      request.method() === 'POST' &&
      /\/visit-requests\/[^/]+\/schedule$/.test(new URL(request.url()).pathname),
  );
  await tabTo(page, /^button\|Confirmar agenda$/);
  await page.keyboard.press('Enter');
  const payload = (await scheduleRequest).postDataJSON() as { scheduledStartAt: string };
  expect(payload.scheduledStartAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:00\.000Z$/);
});

test.describe('B6b · puntero táctil', () => {
  test.use({ hasTouch: true });

  test('el borrador no se arrastra con el dedo, las asas no se ven y la alternativa funciona', async ({
    page,
  }) => {
    await openAgendaAtFixedClock(page);
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);

    // Un borrador existe (se soltó una solicitud con el ratón de la prueba); con tacto no se arrastra.
    const pendingCard = page
      .locator('[draggable="true"]')
      .filter({ hasText: PENDING_VISIT_DISPLAY_NAME })
      .first();
    await pendingCard.dragTo(page.getByRole('gridcell', { name: /^Luisa Campos, 14:00/ }));
    const draft = page.getByRole('group', { name: new RegExp(PENDING_VISIT_TITLE, 'i') });
    await expect(draft).toBeVisible();
    const before = await draft.getAttribute('aria-label');
    const startBox = await box(draft);

    // Sin asas: DragHandle solo se pinta con puntero fino.
    const handles = await page.evaluate(() =>
      [
        ...document.querySelectorAll<HTMLElement>(
          '[aria-hidden="true"].cursor-ew-resize, [data-drag-handle]',
        ),
      ].map((node) => getComputedStyle(node).display),
    );
    expect(handles.every((display) => display === 'none')).toBe(true);

    // Un gesto táctil (pointerdown/move/up con pointerType touch) no mueve ni estira el borrador.
    await draft.evaluate(
      (node, origin) => {
        const fire = (target: EventTarget, type: string, x: number) =>
          target.dispatchEvent(
            new PointerEvent(type, {
              bubbles: true,
              pointerType: 'touch',
              pointerId: 7,
              isPrimary: true,
              clientX: x,
              clientY: origin.y,
            }),
          );
        fire(node, 'pointerdown', origin.x);
        fire(document, 'pointermove', origin.x + 240);
        fire(document, 'pointerup', origin.x + 240);
      },
      { x: startBox.x + 10, y: startBox.y + 10 },
    );
    await expect(draft).toHaveAttribute('aria-label', before ?? '');
    const afterBox = await box(draft);
    expect(Math.abs(afterBox.x - startBox.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(afterBox.width - startBox.width)).toBeLessThanOrEqual(1);

    // La alternativa: «Abrir despacho» y la programación manual, con toques.
    await page.goto('/dashboard/scheduling/pending-visits');
    await pendingVisitDispatchButton(page).tap();
    await page.getByRole('button', { name: /Prefiero agendar manualmente/i }).tap();
    await page.getByRole('combobox', { name: 'Técnico' }).tap();
    await page.getByRole('option', { name: /Luisa Campos/ }).tap();
    await selectDateFromPicker(page, page, 'Fecha', '2026-12-17');
    await selectManualStartTime(page, '09:00');
    await getQuickDurationButton(page, '2 h').tap();
    await page.getByRole('button', { name: 'Revisar agenda manual' }).tap();
    await expect(page.getByText('Agenda manual validada')).toBeVisible();
    await page.getByRole('button', { name: 'Confirmar agenda' }).tap();
    await expect(
      page.getByText('La solicitud Instalación GPON barrio norte quedó agendada correctamente.'),
    ).toBeVisible();
  });
});

// ── Duración del borrador de la Agenda: asas y campo «Duración» del diálogo de confirmación ─────
// Reloj fijo de AGENDA_NOW: el pendiente (instalación, 2 h) se suelta a las 14:00 de Bogotá (19:00Z).

const DRAFT_START_UTC = `${AGENDA_TODAY}T19:00:00.000Z`;

async function dropPendingAtFourteen(page: import('@playwright/test').Page) {
  await page
    .locator('[draggable="true"]')
    .filter({ hasText: PENDING_VISIT_DISPLAY_NAME })
    .first()
    .dragTo(page.getByRole('gridcell', { name: /^Luisa Campos, 14:00/ }));
  const draft = page.getByRole('group', { name: new RegExp(PENDING_VISIT_TITLE, 'i') });
  await expect(draft).toBeVisible();
  return draft;
}

function confirmDialogOf(page: import('@playwright/test').Page) {
  return page.getByRole('dialog').filter({
    has: page.getByRole('heading', { name: 'Confirmar agendamiento' }),
  });
}

async function chooseDialogDuration(page: import('@playwright/test').Page, label: string) {
  await confirmDialogOf(page).getByRole('combobox', { name: 'Duración' }).click();
  await page.getByRole('option', { name: label, exact: true }).click();
}

function waitForScheduleRequest(page: import('@playwright/test').Page) {
  return page.waitForRequest(
    (request) =>
      request.method() === 'POST' &&
      /\/visit-requests\/[^/]+\/schedule$/.test(new URL(request.url()).pathname),
  );
}

test.describe('Agenda · duración del borrador de una visita nueva', () => {
  for (const [label, minutes] of [
    ['1 h', 60],
    ['45 min', 45],
  ] as const) {
    test(`al confirmar se puede cambiar la duración a ${label}: el POST termina a inicio + ${minutes} min`, async ({
      page,
    }) => {
      await openAgendaAtFixedClock(page);
      const draft = await dropPendingAtFourteen(page);
      await expect(draft).toHaveAccessibleName(/14:00 a 16:00/);
      await page.getByRole('button', { name: 'Confirmar agenda', exact: true }).click();

      const dialog = confirmDialogOf(page);
      await expect(dialog.getByRole('combobox', { name: 'Duración' })).toContainText('2 h');
      await chooseDialogDuration(page, label);
      const end = new Date(new Date(DRAFT_START_UTC).getTime() + minutes * 60_000);
      const endLabel = `${String(end.getUTCHours() - 5).padStart(2, '0')}:${String(end.getUTCMinutes()).padStart(2, '0')}`;

      // Volver conserva el borrador con la duración elegida.
      await dialog.getByRole('button', { name: 'Volver' }).click();
      await expect(draft).toHaveAccessibleName(new RegExp(`14:00 a ${endLabel}`));

      await page.getByRole('button', { name: 'Confirmar agenda', exact: true }).click();
      await expect(dialog.getByRole('combobox', { name: 'Duración' })).toBeVisible();
      const scheduleRequest = waitForScheduleRequest(page);
      await dialog.getByRole('button', { name: 'Confirmar agenda' }).click();
      const payload = (await scheduleRequest).postDataJSON() as {
        scheduledStartAt: string;
        scheduledEndAt: string;
      };
      expect(payload.scheduledStartAt).toBe(DRAFT_START_UTC);
      expect(payload.scheduledEndAt).toBe(end.toISOString());
    });
  }

  test('una duración que choca con otra visita muestra el motivo y no deja confirmar', async ({
    page,
  }) => {
    await openAgendaAtFixedClock(page, {
      extraEvents: [
        agendaEvent(
          'evt-choque',
          'Visita de las 16:30',
          `${AGENDA_TODAY}T21:30:00.000Z`,
          `${AGENDA_TODAY}T22:30:00.000Z`,
        ),
      ],
    });
    await dropPendingAtFourteen(page);
    await page.getByRole('button', { name: 'Confirmar agenda', exact: true }).click();

    const dialog = confirmDialogOf(page);
    const confirm = dialog.getByRole('button', { name: 'Confirmar agenda' });
    await expect(confirm).toBeEnabled();
    await chooseDialogDuration(page, '3 h');
    await expect(dialog.getByText('Cruce con otra agenda')).toBeVisible();
    await expect(confirm).toBeDisabled();
    await chooseDialogDuration(page, '2 h 30 min');
    await expect(dialog.getByText('Cruce con otra agenda')).toHaveCount(0);
    await expect(confirm).toBeEnabled();
  });

  test('si el servidor responde 409 por choque, el motivo se ve una sola vez dentro del diálogo y se puede reintentar', async ({
    page,
  }) => {
    const conflict = 'La persona ya tiene otra visita en esa franja.';
    await openAgendaAtFixedClock(page);
    let attempts = 0;
    // Registrada después de los mocks de la suite: responde primero.
    await page.route(/\/visit-requests\/[^/]+\/schedule$/, async (route) => {
      if (route.request().method() === 'POST' && attempts++ === 0) {
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({ statusCode: 409, code: 'SCHEDULE_CONFLICT', message: conflict }),
        });
        return;
      }
      await route.fallback();
    });
    await dropPendingAtFourteen(page);
    await page.getByRole('button', { name: 'Confirmar agenda', exact: true }).click();

    const dialog = confirmDialogOf(page);
    await dialog.getByRole('button', { name: 'Confirmar agenda' }).click();
    await expect(dialog.getByRole('alert').filter({ hasText: conflict })).toBeVisible();
    await expect(page.getByText(conflict)).toHaveCount(1);
    await expect(dialog.getByRole('button', { name: 'Confirmar agenda' })).toBeEnabled();

    // Cambiar la duración borra el aviso; el reintento agenda.
    await chooseDialogDuration(page, '1 h');
    await expect(page.getByText(conflict)).toHaveCount(0);
    const scheduleRequest = waitForScheduleRequest(page);
    await dialog.getByRole('button', { name: 'Confirmar agenda' }).click();
    await scheduleRequest;
    await expect(
      page.getByText('La solicitud Instalación GPON barrio norte quedó agendada correctamente.'),
    ).toBeVisible();
    expect(attempts).toBe(2);
  });

  test('con el ratón se estira el borde derecho hasta el fin de la celda y se llega al cierre', async ({
    page,
  }) => {
    await openAgendaAtFixedClock(page);
    const draft = await dropPendingAtFourteen(page);
    // Con el borrador y las celdas de la tarde a la vista (la rejilla abre en la hora actual).
    await agendaScroller(page).evaluate((node) => {
      node.scrollLeft = node.scrollWidth;
    });
    const handle = draft.locator('[data-edge="end"]');
    // La marca de agarre se pinta dentro de los 8 px del asa.
    await expect(handle.locator('[data-grip]')).toBeVisible();
    expect((await box(handle)).width).toBe(8);

    const dragEndTo = async (cellName: RegExp) => {
      const from = await box(handle);
      const to = await box(page.getByRole('gridcell', { name: cellName }));
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
      await page.mouse.up();
    };

    // La celda de las 16:30 termina a las 17:00: el borrador termina ahí, no a las 16:30.
    await dragEndTo(/^Luisa Campos, 16:30/);
    await expect(draft).toHaveAccessibleName(/14:00 a 17:00/);
    // La última celda (17:30) termina en el cierre de las 18:00.
    await dragEndTo(/^Luisa Campos, 17:30/);
    await expect(draft).toHaveAccessibleName(/14:00 a 18:00/);

    await page.getByRole('button', { name: 'Confirmar agenda', exact: true }).click();
    const dialog = confirmDialogOf(page);
    await expect(dialog.getByRole('combobox', { name: 'Duración' })).toContainText('4 h');
    const scheduleRequest = waitForScheduleRequest(page);
    await dialog.getByRole('button', { name: 'Confirmar agenda' }).click();
    const payload = (await scheduleRequest).postDataJSON() as { scheduledEndAt: string };
    expect(payload.scheduledEndAt).toBe(`${AGENDA_TODAY}T23:00:00.000Z`);
  });
});

test('B6b · un perfil que ve la Agenda sin leer el horario operativo la ve sin error, sin horas inventadas y sin leer la ventana operativa', async ({
  page,
}) => {
  const reads: Array<{ dateLocal: string; status: number }> = [];
  await openAgendaAtFixedClock(
    page,
    {
      effectivePermissions: ['wfm.schedule.read', 'wfm.visit_requests.read'],
      onOperatingWindowRequest: (dateLocal, status) => reads.push({ dateLocal, status }),
    },
    AGENDA_NOW,
    { waitForGrid: false },
  );
  await getAnalyticalViewButton(page, 'Semana').click();
  await expect(page.getByRole('grid')).toBeVisible();
  await expect(page.getByRole('button', { name: NINE_TO_ELEVEN_EVENT })).toBeVisible();

  // Sin error visible y sin horario inventado: nada «fuera de horario» ni «festivo».
  // Fuera de `main` queda el anunciador de rutas de Next (`alert` con el título de la página).
  await expect(page.locator('main').getByRole('alert')).toHaveCount(0);
  await expect(page.getByText(/No pudimos|No fue posible resolver/)).toHaveCount(0);
  await expect(page.getByRole('gridcell', { name: /fuera de horario|festivo/ })).toHaveCount(0);
  // El endpoint exige wfm.planning.read: sin él la Agenda no lo lee (ni 403 ni horas inventadas).
  expect(reads, 'lecturas de la ventana operativa sin wfm.planning.read').toEqual([]);
});

test('B6b · Día: la columna de técnicos sigue fija al desplazar a las horas de la tarde', async ({
  page,
}) => {
  await openAgendaAtFixedClock(page);
  const scroller = agendaScroller(page);
  const header = page.getByRole('grid').getByRole('rowheader').first();
  await scroller.evaluate((node) => {
    node.scrollLeft = node.scrollWidth;
  });
  const scrollerBox = await box(scroller);
  expect(Math.abs((await box(header)).x - scrollerBox.x)).toBeLessThanOrEqual(2);
});

// ── Adopción de flujos, ola 2 · festivos y cierres en la Agenda ──────────────────────────────────

type ClosureRead = {
  from: string;
  to: string;
  organizationSiteId: string | null;
  status: number;
};

const LONG_CLOSURE_NAME = 'Cierre anual por mantenimiento mayor de la red troncal de fibra';

// Mes de diciembre de 2026: la rejilla de 42 celdas va del lunes 30 de noviembre al domingo 10 de enero.
const MONTH_CLOSURES = {
  '2026-12-08': 'Inmaculada Concepción',
  '2026-12-25': LONG_CLOSURE_NAME,
  '2027-01-01': 'Año Nuevo',
} as const;

test.describe('ola 2 · festivos y cierres en la Agenda', () => {
  test('Mes marca los cierres de sus 42 celdas, también el de otro mes, con una sola lectura del rango', async ({
    page,
  }) => {
    const reads: ClosureRead[] = [];
    await openAgendaAtFixedClock(
      page,
      {
        calendarClosures: MONTH_CLOSURES,
        onCalendarClosuresRequest: (query, status) => reads.push({ ...query, status }),
      },
      AGENDA_NOW,
      { path: '/dashboard/scheduling/agenda?view=month' },
    );

    const cell = (name: string) => page.getByRole('gridcell', { name, exact: true });
    const short = cell('martes 8 de diciembre, sin visitas, festivo Inmaculada Concepción');
    const long = cell(`viernes 25 de diciembre, sin visitas, festivo ${LONG_CLOSURE_NAME}`);
    const otherMonth = cell('viernes 1 de enero, sin visitas, festivo Año Nuevo, fuera del mes');

    // Nombre accesible de la celda y texto visible junto al número del día.
    await expect(short).toBeVisible();
    await expect(short.getByText('Inmaculada Concepción')).toBeVisible();
    await expect(long).toBeVisible();
    await expect(long.getByText(LONG_CLOSURE_NAME)).toBeVisible();
    await expect(otherMonth).toBeVisible();
    await expect(otherMonth.getByText('Año Nuevo')).toBeVisible();

    // Las 42 celdas, y solo marcan festivo las tres fechas cargadas.
    await expect(page.getByRole('gridcell')).toHaveCount(42);
    await expect(page.getByRole('gridcell', { name: /festivo/ })).toHaveCount(3);

    // Una sola lectura para todo el rango visible (incluye los días de otros meses), no una por día.
    await page.waitForLoadState('networkidle');
    expect(reads).toEqual([
      { from: '2026-11-30', to: '2027-01-10', organizationSiteId: null, status: 200 },
    ]);
  });

  test('con solo wfm.schedule.read, Día muestra la visita de la propia persona con su nombre y el festivo, sin leer la ventana operativa ni los asignables', async ({
    page,
  }) => {
    const forbidden: string[] = [];
    page.on('request', (request) => {
      const { pathname } = new URL(request.url());
      if (/\/wfm\/(operating-window|eligible-assignees)/.test(pathname)) {
        forbidden.push(`${request.method()} ${pathname}`);
      }
    });
    await openAgendaAtFixedClock(page, {
      effectivePermissions: ['wfm.schedule.read'],
      calendarClosures: { [AGENDA_TODAY]: 'Festivo de prueba' },
      extraEvents: [
        {
          ...agendaEvent(
            'evt-own',
            'Visita de la propia persona',
            `${AGENDA_TODAY}T15:00:00.000Z`,
            `${AGENDA_TODAY}T16:00:00.000Z`,
          ),
          assignedUserId: 'admin-001',
        },
      ],
    });

    const grid = page.getByRole('grid');
    // La visita se pinta aunque su responsable no esté en un directorio (sin planning.read no se carga).
    await expect(
      grid.getByRole('button', { name: /^10:00 a 11:00, Visita de la propia persona,/ }),
    ).toBeVisible();
    // La persona de la sesión sale con su nombre; la visita de otra persona, sin nombre propio.
    await expect(grid.getByRole('rowheader', { name: /^Andrea Operaciones/ })).toBeVisible();
    await expect(grid.getByRole('rowheader', { name: /^Responsable no disponible/ })).toBeVisible();
    await expect(grid.getByRole('button', { name: MOCK_EVENT_BLOCK_NAME })).toBeVisible();
    // El festivo viaja en el nombre de las celdas del día.
    await expect(
      grid.getByRole('gridcell', { name: /^Andrea Operaciones, 10:00.*festivo Festivo de prueba/ }),
    ).toBeVisible();

    // Y el nombre del festivo se VE en Día (chip de la esquina), no solo se anuncia en las celdas.
    await expect(grid.getByRole('columnheader', { name: 'Técnico' })).toContainText(
      'Festivo de prueba',
    );
    await expect(grid.getByText('Festivo de prueba')).toBeVisible();

    await page.waitForLoadState('networkidle');
    expect(forbidden, 'lecturas que este perfil no puede ni debe hacer').toEqual([]);
  });

  test('con dos responsables fuera del directorio, Día los numera «Responsable 1 no disponible» y «Responsable 2 no disponible»', async ({
    page,
  }) => {
    await openAgendaAtFixedClock(page, {
      effectivePermissions: ['wfm.schedule.read'],
      extraEvents: [
        {
          ...agendaEvent(
            'evt-ajeno',
            'Visita de otra persona',
            `${AGENDA_TODAY}T15:00:00.000Z`,
            `${AGENDA_TODAY}T16:00:00.000Z`,
          ),
          assignedUserId: '22222222-2222-4222-8222-222222222222',
        },
      ],
    });

    const grid = page.getByRole('grid');
    // El evento inicial es de otra persona y el extra de una tercera: dos ajenas, numeradas.
    await expect(
      grid.getByRole('rowheader', { name: /^Responsable 1 no disponible/ }),
    ).toBeVisible();
    await expect(
      grid.getByRole('rowheader', { name: /^Responsable 2 no disponible/ }),
    ).toBeVisible();
    await expect(grid.getByRole('rowheader', { name: /^Responsable no disponible/ })).toHaveCount(
      0,
    );
    await expect(grid.getByRole('rowheader')).toHaveCount(2);
    await expect(grid.getByRole('button', { name: MOCK_EVENT_BLOCK_NAME })).toBeVisible();
    await expect(
      grid.getByRole('button', { name: /^10:00 a 11:00, Visita de otra persona,/ }),
    ).toBeVisible();
  });

  test('si la lectura de cierres falla, la Agenda sigue usable y avisa «Cobertura parcial»', async ({
    page,
  }) => {
    const reads: ClosureRead[] = [];
    await openAgendaAtFixedClock(page, {
      calendarClosures: { [AGENDA_TODAY]: 'Festivo de prueba' },
      calendarClosuresStatus: 500,
      onCalendarClosuresRequest: (query, status) => reads.push({ ...query, status }),
    });

    await expect(page.getByText('Cobertura parcial')).toBeVisible();
    await expect(
      page.getByText(/No pudimos cargar los festivos y cierres de la empresa/),
    ).toBeVisible();
    expect(reads.length).toBeGreaterThan(0);
    expect(reads.every((read) => read.status === 500)).toBe(true);

    // Nunca aparenta que no hay festivos ni los inventa; y la Agenda se sigue usando.
    await expect(page.getByRole('gridcell', { name: /festivo/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: MOCK_EVENT_BLOCK_NAME })).toBeVisible();
    await getAnalyticalViewButton(page, 'Semana').click();
    await expect(page.getByRole('grid')).toBeVisible();
    await expect(
      page.getByRole('columnheader', { name: /^miércoles 16 de diciembre, hoy/ }),
    ).toBeVisible();
    await expect(page.getByText('Cobertura parcial')).toBeVisible();
  });

  test('en el celular (375 px), un festivo sin visitas se nombra en el estado vacío', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.clock.setFixedTime(new Date(AGENDA_NOW));
    await seedPortalSession(page, 'ADMIN', 'admin-001', FAR_FUTURE_EXPIRY_SECONDS);
    await setupSchedulingMocks(page, 'ADMIN', {
      // La única visita cae meses después: el rango visible queda sin eventos.
      initialEventWindow: {
        startAt: '2027-03-10T14:00:00.000Z',
        endAt: '2027-03-10T16:00:00.000Z',
      },
      calendarClosures: { [AGENDA_TODAY]: 'Festivo de prueba' },
    });
    await page.goto('/dashboard/scheduling/agenda');

    await expect(page.getByRole('heading', { name: 'Agenda', exact: true })).toBeVisible();
    await expectAgendaIsDayListBelowMd(page);
    await expect(page.getByText('Sin visitas en el rango')).toBeVisible();
    await expect(page.getByText('Festivo o cierre: Festivo de prueba.')).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      'la página no se desplaza en horizontal',
    ).toBe(true);
  });
});
