import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { chooseSelectOption } from './helpers/select-option';

/**
 * Centro de configuración, ola 3 (spec 2026-12-26-mod00 §14), contra la API real: una regla de
 * tiempos que un caso toma, la plantilla de Instalación publicada sobre la versión sembrada y la
 * orden que la usa, Conservación con lo sembrado y la exportación que queda registrada.
 *
 * Usa la empresa de privacidad de R4.1: nadie publica plantillas en ella, así que conserva la
 * versión sembrada. Entra con su administrador de corrida (el otro actor es un auditor), igual que
 * las pruebas vivas de MOD05. En R4.1 va en el grupo `tenant-privacidad`, la última.
 */

const TENANT_SLUG = process.env.E2E_PRIVACY_1B_TENANT_SLUG ?? '';
const MASTER_PASSWORD = process.env.E2E_PRIVACY_ADMIN_PASSWORD ?? '';
const SUFFIX = TENANT_SLUG.match(/^e2e-privacy-1b-([a-z0-9]{8})$/)?.[1];
/** Misma derivación que `seed-privacy-fase-1b-fixtures.mjs`; no hay credenciales en el archivo. */
const ADMIN_EMAIL = SUFFIX ? `qa-privacy-runner-${SUFFIX}@example.invalid` : '';
const ADMIN_PASSWORD =
  SUFFIX && MASTER_PASSWORD
    ? `Qa9-${createHmac('sha256', MASTER_PASSWORD).update(`privacy-fase-1b:runner:${TENANT_SLUG}`).digest('hex')}!zA`
    : '';

interface Template {
  version: number;
  label?: string;
  requirements?: { label: string; kind: string }[];
}

async function api<T>(
  page: Page,
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  data?: unknown,
): Promise<T> {
  const response = await page.request.fetch(`/api/v1${path}`, {
    method,
    headers: { 'X-Tenant-Slug': TENANT_SLUG, 'X-Requested-With': 'XMLHttpRequest' },
    ...(data === undefined ? {} : { data }),
  });
  const body = (await response.json().catch(() => ({}))) as { data?: T; code?: string };
  expect(response.ok(), `${method} ${path}: ${response.status()} ${body.code ?? ''}`).toBe(true);
  return (body.data ?? body) as T;
}

/** Crea una orden de instalación agendando su visita para mañana (`hour` en UTC). */
async function createInstallationOrder(page: Page, assignedUserId: string, hour: number) {
  const start = new Date();
  start.setUTCDate(start.getUTCDate() + 1);
  start.setUTCHours(hour, 0, 0, 0);
  const summary = 'Orden sintética de ajustes';
  const event = await api<{ id: string; executionOrderId?: string }>(page, 'POST', '/wfm/events', {
    type: 'INSTALLATION',
    title: summary,
    scheduledStartAt: start.toISOString(),
    scheduledEndAt: new Date(start.getTime() + 30 * 60_000).toISOString(),
    assignedUserId,
    address: 'Calle de prueba 1',
    municipality: 'Municipio de prueba',
    sector: 'Sector de prueba',
    workOrder: { type: 'INSTALLATION', sourceContext: 'MANUAL', summary },
  });
  const id =
    event.executionOrderId ??
    (await api<{ executionOrderId: string }>(page, 'GET', `/wfm/events/${event.id}`))
      .executionOrderId;
  return async () =>
    (await api<{ template: Template | null }>(page, 'GET', `/tasks/execution-orders/${id}`))
      .template;
}

test.describe('Centro de configuración ola 3 contra API real', () => {
  test.skip(
    !ADMIN_PASSWORD,
    'Requiere la empresa de privacidad de R4.1 (E2E_PRIVACY_1B_TENANT_SLUG y su administrador).',
  );

  test('regla, plantilla sobre la sembrada, conservación y exportación', async ({ page }) => {
    test.setTimeout(120_000);

    await page.goto('/auth/login');
    await page.getByLabel('Empresa').fill(TENANT_SLUG);
    await page.getByLabel('Correo electrónico').fill(ADMIN_EMAIL);
    await page.locator('input[autocomplete="current-password"]').fill(ADMIN_PASSWORD);
    await page.getByRole('button', { name: 'Ingresar' }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    const adminId = (await api<{ sub: string }>(page, 'GET', '/auth/me')).sub;

    await test.step('la regla creada en pantalla fija los plazos del caso', async () => {
      await page.goto('/dashboard/settings/service-times');
      await page.getByRole('button', { name: /^(Agregar regla|Crear la primera regla)$/ }).click();
      const dialog = page.getByRole('dialog', { name: 'Nueva regla' });
      await chooseSelectOption(page, dialog, 'Tipo de caso', 'Caso interno');
      await chooseSelectOption(page, dialog, 'Prioridad', 'Baja');
      await dialog.getByRole('spinbutton', { name: 'Primera respuesta' }).fill('3');
      await dialog.getByRole('spinbutton', { name: 'Solución' }).fill('27');
      await dialog.getByRole('button', { name: 'Crear regla' }).click();
      await expect(page.getByText('Regla creada')).toBeVisible();

      const ticket = await api<{
        createdAt: string;
        slaFirstResponseAt: string;
        slaResolveByAt: string;
      }>(page, 'POST', '/assurance/tickets', {
        type: 'INTERNAL',
        priority: 'LOW',
        subject: 'Caso sintético de tiempos de atención',
        requesterType: 'INTERNAL_USER',
        requesterRefId: adminId,
      });
      const minutesAfter = (value: string) =>
        Math.round((Date.parse(value) - Date.parse(ticket.createdAt)) / 60_000);
      expect([
        minutesAfter(ticket.slaFirstResponseAt),
        minutesAfter(ticket.slaResolveByAt),
      ]).toEqual([180, 1620]);

      // Cambiar y desactivar usan la marca de versión real del servidor.
      const change = page.getByRole('button', {
        name: 'Cambiar la regla: Caso interno, prioridad baja',
      });
      await change.click();
      const editing = page.getByRole('dialog', { name: 'Cambiar regla' });
      await editing.getByRole('spinbutton', { name: 'Solución' }).fill('28');
      await editing.getByRole('button', { name: 'Guardar cambios' }).click();
      await expect(page.getByText('Cambios guardados')).toBeVisible();
      await change.click();
      await editing.getByRole('button', { name: 'Desactivar regla' }).click();
      await page
        .getByRole('alertdialog', { name: '¿Desactivar esta regla?' })
        .getByRole('button', { name: 'Desactivar regla' })
        .click();
      await expect(page.getByText('Regla desactivada')).toBeVisible();
      await expect(change).toHaveCount(0);
    });

    await test.step('publicar sobre la sembrada solo afecta a las órdenes nuevas', async () => {
      const weekdays = [
        'MONDAY',
        'TUESDAY',
        'WEDNESDAY',
        'THURSDAY',
        'FRIDAY',
        'SATURDAY',
        'SUNDAY',
      ];
      await api(page, 'PUT', '/organization/business-hours/company', {
        expectedBusinessHours: await api(page, 'GET', '/organization/business-hours/company'),
        businessHours: weekdays.map((weekday) => ({
          weekday,
          isOpen: true,
          opensAt: '00:00',
          closesAt: '23:59',
        })),
      });
      const readPrevious = await createInstallationOrder(page, adminId, 15);

      const listed = page.waitForResponse((response) =>
        response.url().endsWith('/tasks/execution-order-templates/in-use'),
      );
      await page.goto('/dashboard/settings/work-templates');
      const inUse = (await (await listed).json()) as {
        data: {
          workType: string;
          current: {
            versionId: string;
            version: number;
            name: string;
            requirements: { kind: string }[];
          } | null;
        }[];
      };
      const seeded = inUse.data.find((item) => item.workType === 'INSTALLATION')!.current!;
      // Las sembradas llevan la versión en el nombre; una publicada desde la pantalla, no.
      expect(seeded.name).toMatch(/^Instalación estándar v\d+$/);

      await page.getByRole('button', { name: 'Cambiar la plantilla de instalación' }).click();
      await page.getByRole('button', { name: 'Agregar requisito' }).click();
      await page
        .getByRole('textbox', { name: 'Requisito' })
        .last()
        .fill('Revisar la potencia óptica');
      await page.getByRole('button', { name: 'Publicar cambios' }).click();
      const published = page.waitForResponse(
        (response) =>
          response.url().endsWith('/tasks/execution-order-templates/publications') &&
          response.request().method() === 'POST',
      );
      await page
        .getByRole('alertdialog', { name: '¿Publicar la plantilla de instalación?' })
        .getByRole('button', { name: 'Publicar' })
        .click();
      const response = await published;
      expect(response.status()).toBe(201);
      expect(response.request().postDataJSON()).toMatchObject({
        basedOnVersionId: seeded.versionId,
      });
      await expect(page.getByText('Plantilla publicada')).toBeVisible();

      const readNext = await createInstallationOrder(page, adminId, 17);
      const next = (await readNext())!;
      expect(next.version).toBe(seeded.version + 1);
      const labels = next.requirements!.map((item) => item.label);
      expect(labels).toContain('Revisar la potencia óptica');
      // Lo que la pantalla no edita llega igual a la orden.
      const untouched = (items: { kind: string }[]) =>
        items
          .filter((item) => !['ACTIVITY', 'EVIDENCE'].includes(item.kind))
          .map((item) => item.kind)
          .sort();
      expect(untouched(next.requirements!)).toEqual(untouched(seeded.requirements));

      const previous = (await readPrevious())!;
      expect(previous.version).toBe(seeded.version);
      expect(previous.requirements!.map((item) => item.label)).not.toContain(
        'Revisar la potencia óptica',
      );
    });

    await test.step('Conservación carga con el catálogo sembrado', async () => {
      await page.goto('/dashboard/settings/retention');
      const table = page.getByRole('table', { name: 'Plazos de conservación' });
      await expect(table.getByRole('rowheader')).toHaveCount(8);
      await expect(table.getByRole('cell', { name: 'Sin definir' })).toHaveCount(1);
      await expect(table).not.toContainText('Otro tipo de dato');
    });

    await test.step('exportar entrega el archivo y queda registrado', async () => {
      await page.goto('/dashboard/actividad');
      await page.getByRole('button', { name: 'Exportar', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Exportar el historial' });
      const downloading = page.waitForEvent('download');
      await dialog.getByRole('button', { name: 'Exportar', exact: true }).click();
      const download = await downloading;

      expect(download.suggestedFilename()).toMatch(/^historial-\d{4}-\d{2}-\d{2}\.csv$/);
      const text = await readFile(await download.path(), 'utf-8');
      expect(text.charCodeAt(0)).toBe(0xfeff);
      const [header, ...rows] = text.slice(1).split('\r\n');
      expect(header).toBe('"Fecha","Acción","Entidad","ID de entidad","Actor","ID de solicitud"');
      expect(rows.length).toBeGreaterThan(0);
      expect(text).not.toMatch(/\b\d{1,3}(\.\d{1,3}){3}\b/);
      await expect(page.getByText('Descargamos el archivo')).toBeVisible();

      const recorded = await api<unknown[]>(
        page,
        'GET',
        '/audit-logs?action=LIST_ACCESS&entityType=AuditExport&limit=5',
      );
      expect(recorded.length).toBeGreaterThanOrEqual(1);
    });
  });
});
