/**
 * Red como página (ola 4 de adopción de flujos): «Nueva red IPv4» y «Regularizar».
 *
 * Lo que Jest no ve: la guardia de salida con cinco salidas (Cancelar, enlace interno, buscador, «Cerrar
 * sesión», «atrás» del navegador), el historial tras guardar, el foco de llegada, el velo y Escape del
 * `ConfirmDialog` y los 390 px con puntero grueso. Criterios: spec 2026-12-13-lenguaje-visual-diferidos-red-tareas
 * §2.7 (CA-RD) y §3.6 (CA-RG). HTTP simulado (helpers/network-pages-mocks.ts); sin PII.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  NETWORK_ID,
  NEW_NETWORK_NAME,
  ORDER_ID,
  QUEUE_URL,
  ROUTER_ID,
  TENANT_SLUG,
  regularizedService,
  installMocks,
  orderContext,
  router,
  syntheticToken,
} from './helpers/network-pages-mocks';
import { seedPortalSession } from './helpers/portal-session';

// ---------------------------------------------------------------------------------------------
// Utilidades de la guardia de salida
// ---------------------------------------------------------------------------------------------

const leaveDialog = (page: Page) => page.getByRole('alertdialog', { name: '¿Salir sin guardar?' });

type ExitKind = 'cancelar' | 'enlace' | 'buscador' | 'cerrar-sesion' | 'atras';
const EXITS: readonly ExitKind[] = ['cancelar', 'enlace', 'buscador', 'cerrar-sesion', 'atras'];

interface FormUnderTest {
  /** URL de la página de formulario. */
  url: string;
  /** Pasos para llegar a ella con una entrada previa en el historial (necesaria para «atrás»). */
  enter: (page: Page) => Promise<void>;
  /** Escribe algo en el formulario (lo deja con cambios). */
  edit: (page: Page) => Promise<void>;
  /** Un valor visible que demuestra que lo escrito se conservó. */
  readEdited: (page: Page) => Locator;
  editedValue: string;
  /** URL y señal de lista tras salir con «Cancelar» o «atrás». */
  exitUrl: RegExp;
  exitHeading: string;
}

const NEW_NETWORK_FORM: FormUnderTest = {
  url: `/dashboard/network/ipv4-networks/new?routerId=${ROUTER_ID}`,
  enter: async (page) => {
    await page.goto('/dashboard/network/ipv4-networks');
    await page.getByRole('link', { name: 'Nueva red IPv4' }).first().click();
    await expect(page).toHaveURL(/\/ipv4-networks\/new/u);
    await expect(page.getByRole('heading', { level: 1, name: 'Nueva red IPv4' })).toBeVisible();
  },
  edit: async (page) => {
    // Desde la lista no hay router preseleccionado: el bloque aparece al elegirlo.
    await page.getByRole('combobox', { name: /^Router/u }).click();
    await page.getByRole('option', { name: router.name }).click();
    await page
      .getByRole('textbox', { name: /Bloque de direcciones \(CIDR\)/u })
      .fill('192.0.2.0/24');
  },
  readEdited: (page) => page.getByRole('textbox', { name: /Bloque de direcciones \(CIDR\)/u }),
  editedValue: '192.0.2.0/24',
  exitUrl: /\/dashboard\/network\/ipv4-networks$/u,
  exitHeading: 'Redes IPv4',
};

const REGULARIZE_FORM: FormUnderTest = {
  url: `/dashboard/network/provisioning/regularize?executionOrderId=${ORDER_ID}&returnTo=${encodeURIComponent(QUEUE_URL)}`,
  enter: async (page) => {
    await page.goto(QUEUE_URL);
    await page.getByRole('link', { name: 'Regularizar OT-RED-PAGINAS', exact: true }).click();
    await expect(page).toHaveURL(/\/provisioning\/regularize\?/u);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Regularizar OT-RED-PAGINAS' }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Regularizar servicio' })).toBeVisible();
  },
  edit: async (page) => {
    await page.getByRole('textbox', { name: 'Dirección IPv4' }).fill('198.51.100.50');
  },
  readEdited: (page) => page.getByRole('textbox', { name: 'Dirección IPv4' }),
  editedValue: '198.51.100.50',
  exitUrl: /\/dashboard\/network\/provisioning\?queue=CLOSED_UNPROVISIONED&page=1$/u,
  exitHeading: 'Bandeja de aprovisionamiento',
};

/** Dispara la salida; para «atrás» el historial ya trae la lista debajo del formulario. */
async function triggerExit(page: Page, kind: ExitKind): Promise<void> {
  switch (kind) {
    case 'cancelar':
      await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
      return;
    case 'enlace':
      await page
        .locator('aside#sidebar')
        .locator('a[href="/dashboard/network/routers"]')
        .first()
        .click();
      return;
    case 'buscador': {
      const search = page.getByRole('combobox', { name: 'Buscar en el portal' });
      await search.click();
      await search.fill('Routers');
      await page
        .getByRole('option', { name: /Routers/u })
        .first()
        .click();
      return;
    }
    case 'cerrar-sesion':
      await page.getByRole('button', { name: 'Menú de usuario' }).click();
      await page.getByRole('menuitem', { name: 'Cerrar sesión' }).click();
      return;
    case 'atras':
      await page.goBack();
      return;
  }
}

/** Destino esperado de cada salida cuando se confirma. */
function exitDestination(form: FormUnderTest, kind: ExitKind): RegExp {
  switch (kind) {
    case 'cancelar':
    case 'atras':
      return form.exitUrl;
    case 'enlace':
    case 'buscador':
      return /\/dashboard\/network\/routers(\?.*)?$/u;
    case 'cerrar-sesion':
      return /\/auth\/login/u;
  }
}

for (const [label, form] of [
  ['Nueva red IPv4', NEW_NETWORK_FORM],
  ['Regularizar', REGULARIZE_FORM],
] as const) {
  test.describe(`${label} · guardia de salida (${label === 'Nueva red IPv4' ? 'CA-RD-09' : 'CA-RG-14'})`, () => {
    for (const kind of EXITS) {
      test(`con cambios, «${kind}» pregunta; «Seguir editando» conserva lo escrito y «Salir sin guardar» sale`, async ({
        page,
      }) => {
        const state = await installMocks(page);
        await form.enter(page);
        const pageUrl = page.url();
        await form.edit(page);
        await expect(
          page.getByRole('status').filter({ hasText: 'Cambios sin guardar' }),
        ).toBeVisible();

        await triggerExit(page, kind);
        const dialog = leaveDialog(page);
        await expect(dialog).toBeVisible();
        await expect(dialog.getByText('Los cambios de este formulario se perderán.')).toBeVisible();

        // «Seguir editando»: sigue en la página, con lo escrito, sin cerrar sesión ni navegar.
        await dialog.getByRole('button', { name: 'Seguir editando' }).click();
        await expect(dialog).toHaveCount(0);
        await expect(page).toHaveURL(pageUrl);
        await expect(form.readEdited(page)).toHaveValue(form.editedValue);
        expect(state.logouts).toBe(0);

        // La guardia sigue armada: la misma salida vuelve a preguntar.
        await triggerExit(page, kind);
        await expect(dialog).toBeVisible();
        await dialog.getByRole('button', { name: 'Salir sin guardar' }).click();
        await expect(page).toHaveURL(exitDestination(form, kind));
        if (kind === 'cerrar-sesion') expect(state.logouts).toBe(1);
        expect(state.created).toEqual([]);
        expect(state.regularized).toEqual([]);
      });
    }

    test('sin cambios nadie pregunta: ninguna de las salidas abre el diálogo', async ({ page }) => {
      const state = await installMocks(page);
      for (const kind of EXITS) {
        await form.enter(page);
        await triggerExit(page, kind);
        await expect(page, `salida «${kind}»`).toHaveURL(exitDestination(form, kind));
        await expect(leaveDialog(page)).toHaveCount(0);
        if (kind === 'cerrar-sesion') {
          expect(state.logouts).toBe(1);
          // El portal quedó en la pantalla de acceso; se vuelve a sembrar la sesión para el resto.
          await seedPortalSession(page, { token: syntheticToken(), tenantSlug: TENANT_SLUG });
        }
      }
    });
  });
}

// ---------------------------------------------------------------------------------------------
// Nueva red IPv4
// ---------------------------------------------------------------------------------------------

async function fillNewNetwork(page: Page): Promise<void> {
  await page.getByRole('textbox', { name: /Bloque de direcciones \(CIDR\)/u }).fill('192.0.2.0/24');
  await page.getByRole('textbox', { name: /Puerta de enlace/u }).fill('192.0.2.1');
  await page.getByRole('textbox', { name: /Primera dirección asignable/u }).fill('192.0.2.2');
  await page.getByRole('textbox', { name: /Última dirección asignable/u }).fill('192.0.2.253');
}

test.describe('Nueva red IPv4', () => {
  test('CA-RD-02: la URL anterior del alta redirige a la página con el router', async ({
    page,
  }) => {
    await installMocks(page);
    await page.goto(
      `/dashboard/network/ipv4-networks?networks.create=1&networks.routerId=${ROUTER_ID}`,
    );
    await expect(page).toHaveURL(
      new RegExp(`/dashboard/network/ipv4-networks/new\\?routerId=${ROUTER_ID}$`, 'u'),
    );
    await expect(page.getByRole('heading', { level: 1, name: 'Nueva red IPv4' })).toBeVisible();
    // CA-RD-04: el router llega preseleccionado y el único método de control, elegido.
    await expect(page.getByRole('combobox', { name: /^Router/u })).toContainText(router.name);
    await expect(page.getByRole('combobox', { name: /^Método de control/u })).toContainText(
      'Cola simple',
    );
  });

  test('CA-RD-14: sin «network.catalog.manage» no hay enlace ni página', async ({ page }) => {
    await installMocks(page, {
      permissions: ['portal.search.use', 'network.catalog.read'],
    });
    await page.goto('/dashboard/network/ipv4-networks');
    await expect(page.getByRole('heading', { level: 1, name: 'Redes IPv4' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Nueva red IPv4' })).toHaveCount(0);

    await page.goto('/dashboard/network/ipv4-networks/new');
    await expect(page.getByText('No tienes acceso a esta sección')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: 'Nueva red IPv4' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Guardar red' })).toHaveCount(0);
  });

  test('CA-RD-07 (foco): enviar con dos o más errores lleva el foco al resumen; con uno, al campo', async ({
    page,
  }) => {
    await installMocks(page);
    await page.goto(`/dashboard/network/ipv4-networks/new?routerId=${ROUTER_ID}`);
    await page.getByRole('button', { name: 'Guardar red' }).click();
    await expect(page.getByRole('group', { name: /campos por corregir/u })).toBeFocused();

    await fillNewNetwork(page);
    await page.getByRole('textbox', { name: /Puerta de enlace/u }).fill('');
    await page.getByRole('button', { name: 'Guardar red' }).click();
    await expect(page.getByRole('textbox', { name: /Puerta de enlace/u })).toBeFocused();
    await expect(page.getByRole('group', { name: /campos por corregir/u })).toHaveCount(0);
  });

  test('CA-RD-10: guarda, navega a la lista con el Toast, foco en el h1 y el payload de hoy; «atrás» no deja atrapada a la persona', async ({
    page,
  }) => {
    const state = await installMocks(page);
    await NEW_NETWORK_FORM.enter(page);
    await page.getByRole('combobox', { name: /^Router/u }).click();
    await page.getByRole('option', { name: router.name }).click();
    await fillNewNetwork(page);

    await page.getByRole('button', { name: 'Guardar red' }).click();

    await expect(page).toHaveURL(/\/dashboard\/network\/ipv4-networks$/u);
    await expect(page.getByText('Red IPv4 creada.')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: 'Redes IPv4' })).toBeFocused();
    expect(state.created).toHaveLength(1);
    expect(state.created[0]).toMatchObject({
      assignableFrom: '192.0.2.2',
      assignableTo: '192.0.2.253',
      defaultControlMethod: 'SIMPLE_QUEUE_STATIC_IP',
      source: { mode: 'MANUAL_CIDR', cidr: '192.0.2.0/24', gateway: '192.0.2.1' },
    });
    await expect(leaveDialog(page)).toHaveCount(0);

    // Historial: el formulario se reemplazó (`replace`); «atrás» desde la lista no vuelve a «Nueva red IPv4»
    // ni deja atrapada a la persona.
    await page.goBack();
    await expect(page).not.toHaveURL(/\/ipv4-networks\/new/u);
    await expect(page).toHaveURL(/\/dashboard\/network\/ipv4-networks$/u);
    await expect(leaveDialog(page)).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1, name: 'Redes IPv4' })).toBeVisible();
    await expect(
      page.getByRole('textbox', { name: /Bloque de direcciones \(CIDR\)/u }),
    ).toHaveCount(0);
  });

  test('CA-RD-11: con retorno al detalle del router, el detalle se reabre y lista la red nueva', async ({
    page,
  }) => {
    await installMocks(page);
    await page.goto(`/dashboard/network/routers?routerId=${ROUTER_ID}`);
    const detail = page.getByRole('dialog', { name: router.name });
    await expect(detail).toBeVisible();
    await expect(detail.getByText('Red de clientes de prueba', { exact: true })).toBeVisible();
    await detail.getByRole('button', { name: 'Agregar red', exact: true }).click();

    await expect(page).toHaveURL(
      /\/ipv4-networks\/new\?routerId=router-red-paginas-e2e&returnTo=/u,
    );
    await fillNewNetwork(page);
    await page.getByRole('button', { name: 'Guardar red' }).click();

    await expect(page).toHaveURL(
      new RegExp(`/dashboard/network/routers\\?routerId=${ROUTER_ID}$`, 'u'),
    );
    const reopened = page.getByRole('dialog', { name: router.name });
    await expect(reopened).toBeVisible();
    await expect(reopened.getByText(NEW_NETWORK_NAME, { exact: true })).toBeVisible();
  });
});

test.describe('Editar red IPv4 (CA-RD-17)', () => {
  test('abre un Dialog md con foco en «Nombre de la red», bloque y puerta de enlace de solo lectura, velo inerte con cambios y payload sin ellos', async ({
    page,
  }) => {
    const state = await installMocks(page);
    await page.goto('/dashboard/network/ipv4-networks');
    await page.getByRole('button', { name: 'Editar red Red de clientes de prueba' }).click();

    const dialog = page.getByRole('dialog', { name: 'Editar red IPv4' });
    await expect(dialog).toBeVisible();
    const name = dialog.getByRole('textbox', { name: /^Nombre de la red/u });
    await expect(name).toBeFocused();
    // Bloque y puerta de enlace se leen, no se editan.
    await expect(dialog.getByText('198.51.100.0/24', { exact: true })).toBeVisible();
    await expect(dialog.getByText('198.51.100.1', { exact: true })).toBeVisible();
    await expect(
      dialog.getByRole('textbox', { name: /Bloque de direcciones|Puerta de enlace/u }),
    ).toHaveCount(0);

    // Con cambios el velo es inerte: no cierra; Escape sí.
    await name.fill('Red de clientes renombrada');
    await page.mouse.click(4, 4);
    await expect(dialog).toBeVisible();

    await dialog.getByRole('button', { name: 'Guardar cambios' }).click();
    await expect(dialog).toHaveCount(0);
    expect(state.patched).toHaveLength(1);
    expect(state.patched[0]).toMatchObject({ name: 'Red de clientes renombrada', version: 1 });
    expect(state.patched[0]).not.toHaveProperty('cidr');
    expect(state.patched[0]).not.toHaveProperty('gateway');

    // Escape cierra y el foco vuelve al botón de la fila.
    const trigger = page.getByRole('button', { name: 'Editar red Red de clientes de prueba' });
    await trigger.click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole('textbox', { name: /^Nombre de la red/u }).fill('Otro nombre');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });
});

// ---------------------------------------------------------------------------------------------
// Regularizar
// ---------------------------------------------------------------------------------------------

const confirmDialog = (page: Page) =>
  page.getByRole('alertdialog', { name: '¿Regularizar el servicio de Cuenta sintética de red?' });

async function openReason(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Regularizar servicio' }).click();
  const dialog = confirmDialog(page);
  await expect(dialog).toBeVisible();
  return dialog;
}

test.describe('Regularizar', () => {
  test('CA-RG-07: el velo no cierra, Escape devuelve el foco y el envío bloquea Cancelar, Escape y el velo', async ({
    page,
  }) => {
    const state = await installMocks(page, { holdRegularize: true });
    await REGULARIZE_FORM.enter(page);
    const trigger = page.getByRole('button', { name: 'Regularizar servicio' });
    const dialog = await openReason(page);
    expect(state.regularized).toEqual([]);

    // El foco inicial es el campo de motivo.
    const reason = dialog.getByRole('textbox', { name: /Motivo de la regularización/u });
    await expect(reason).toBeFocused();

    // El velo no cierra.
    await page.mouse.click(4, 4);
    await expect(dialog).toBeVisible();

    // Escape equivale a «Cancelar» y devuelve el foco a «Regularizar servicio».
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
    expect(state.regularized).toEqual([]);

    // «Cancelar» del diálogo también.
    await openReason(page);
    await dialog.getByRole('button', { name: 'Cancelar' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();

    // Mientras envía, todo queda bloqueado.
    await openReason(page);
    await reason.fill('Instalación cerrada sin aprovisionar.');
    await dialog.getByRole('button', { name: 'Regularizar', exact: true }).click();
    await expect.poll(() => state.regularized.length).toBe(1);
    await expect(dialog.getByRole('button', { name: 'Regularizar', exact: true })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    await expect(dialog.getByRole('button', { name: 'Cancelar' })).toBeDisabled();
    await page.keyboard.press('Escape');
    await page.mouse.click(4, 4);
    await expect(dialog).toBeVisible();
    expect(state.regularized).toHaveLength(1);

    state.releaseRegularize();
    await expect(dialog).toHaveCount(0);
  });

  test('CA-RG-09/10/11: el payload lleva el motivo; el resultado enfoca «Servicio regularizado» sin Toast; «Volver a la cola» enfoca el h1 y la orden ya no está', async ({
    page,
  }) => {
    const state = await installMocks(page);
    await REGULARIZE_FORM.enter(page);
    const dialog = await openReason(page);
    await dialog
      .getByRole('textbox', { name: /Motivo de la regularización/u })
      .fill('  Instalación cerrada sin aprovisionar.  ');
    await dialog.getByRole('button', { name: 'Regularizar', exact: true }).click();

    // CA-RG-10
    const result = page.getByRole('heading', { name: 'Servicio regularizado' });
    await expect(result).toBeFocused();
    expect(state.regularized).toHaveLength(1);
    expect(state.regularized[0]).toMatchObject({
      executionOrderId: ORDER_ID,
      routerId: ROUTER_ID,
      ipv4NetworkId: NETWORK_ID,
      controlParams: { method: 'SIMPLE_QUEUE_STATIC_IP', queueName: 'cola-red-paginas' },
      reason: 'Instalación cerrada sin aprovisionar.',
    });
    await expect(page.getByText('Instrucción manual del router')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Copiar instrucción' })).toBeVisible();
    await expect(page.getByText('Asigna la dirección 198.51.100.10.')).toBeVisible();
    // No hay Toast que sustituya a la instrucción.
    await expect(page.locator('[data-sonner-toast], [data-toast]')).toHaveCount(0);
    // CA-RG-14: tras el resultado la guardia ya no interviene.
    await expect(leaveDialog(page)).toHaveCount(0);

    // CA-RG-11
    await page.getByRole('link', { name: 'Volver a la cola' }).click();
    await expect(page).toHaveURL(QUEUE_URL.replace('&', '&'));
    await expect(leaveDialog(page)).toHaveCount(0);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Bandeja de aprovisionamiento' }),
    ).toBeFocused();
    await expect(page.getByText('OT-RED-PAGINAS', { exact: true })).toHaveCount(0);
  });

  test('CA-RG-11: tras «Volver a la cola», «atrás» no reabre el formulario ya enviado', async ({
    page,
  }) => {
    await installMocks(page);
    await REGULARIZE_FORM.enter(page);
    await REGULARIZE_FORM.edit(page);
    const dialog = await openReason(page);
    await dialog
      .getByRole('textbox', { name: /Motivo de la regularización/u })
      .fill('Instalación cerrada sin aprovisionar.');
    await dialog.getByRole('button', { name: 'Regularizar', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Servicio regularizado' })).toBeFocused();
    await page.getByRole('link', { name: 'Volver a la cola' }).click();
    await expect(page).toHaveURL(/\/dashboard\/network\/provisioning\?queue=CLOSED_UNPROVISIONED/u);

    // La página del formulario se reemplazó en el historial: «atrás» no la reabre.
    await page.goBack();
    await expect(page).not.toHaveURL(/\/provisioning\/regularize/u);
    await expect(leaveDialog(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Regularizar servicio' })).toHaveCount(0);
  });

  test('CA-RG-14: tras el resultado, «atrás» no deja atrapada a la persona en el formulario', async ({
    page,
  }) => {
    await installMocks(page);
    await REGULARIZE_FORM.enter(page);
    await REGULARIZE_FORM.edit(page);
    const dialog = await openReason(page);
    await dialog
      .getByRole('textbox', { name: /Motivo de la regularización/u })
      .fill('Instalación cerrada sin aprovisionar.');
    await dialog.getByRole('button', { name: 'Regularizar', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Servicio regularizado' })).toBeFocused();

    // Desde el resultado, «atrás» sale a la cola sin preguntar ni rebotar sobre la misma página.
    await page.goBack();
    await expect(leaveDialog(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/dashboard\/network\/provisioning\?/u);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Bandeja de aprovisionamiento' }),
    ).toBeVisible();
  });

  test('CA-RG-13: sin «network.provisioning.regularize» no hay botón ni página', async ({
    page,
  }) => {
    await installMocks(page, {
      permissions: [
        'portal.search.use',
        'network.provisioning.read',
        'operations.execution_orders.read',
      ],
    });
    await page.goto(QUEUE_URL);
    await expect(page.getByText('OT-RED-PAGINAS', { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: /^Regularizar/u })).toHaveCount(0);

    await page.goto(REGULARIZE_FORM.url);
    await expect(page.getByText('No tienes acceso a esta sección')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Regularizar servicio' })).toHaveCount(0);
  });
});

// ---------------------------------------------------------------------------------------------
// Servicio técnico en la consola de la orden: ProvisioningStatusBadge, RegularizedBadge, NetworkAddressCell
// ---------------------------------------------------------------------------------------------

test.describe('Servicio técnico en la consola de la orden (§3.29)', () => {
  const STATES = [
    ['RESERVED', 'Reservado'],
    ['CERTIFIED', 'Certificado'],
    ['ACTIVE', 'Activo'],
    ['FAILED', 'Cerrada sin certificar'],
    ['RELEASED', 'Liberado'],
  ] as const;
  const OT_URL = `/dashboard/operations/execution-orders?executionOrderId=${ORDER_ID}`;

  for (const [status, label] of STATES) {
    test(`${status}: la insignia lleva icono y texto «${label}» y la dirección se copia`, async ({
      page,
    }) => {
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: { writeText: () => Promise.resolve() },
        });
      });
      await installMocks(page, {
        provisioning: { ...regularizedService, status, origin: 'NORMAL' },
      });
      await page.goto(OT_URL);
      const panel = page.locator('#execution-order-provisioning');
      await expect(panel.getByRole('heading', { name: 'Servicio técnico' })).toBeVisible();
      const badge = panel.locator('span', { hasText: new RegExp(`^${label}$`, 'u') }).first();
      await expect(badge).toBeVisible();
      await expect(badge.locator('svg')).toHaveCount(1);
      await expect(panel.getByText('Regularizado', { exact: true })).toHaveCount(0);

      await panel.getByRole('button', { name: 'Copiar dirección IP 198.51.100.10' }).click();
      await expect(
        panel.getByRole('status').filter({ hasText: 'Dirección IP copiada.' }),
      ).toHaveCount(1);
    });
  }

  test('un servicio regularizado muestra «Activo» y «Regularizado» juntos', async ({ page }) => {
    await installMocks(page, { provisioning: regularizedService });
    await page.goto(OT_URL);
    const panel = page.locator('#execution-order-provisioning');
    await expect(panel.getByText('Activo', { exact: true })).toBeVisible();
    await expect(panel.getByText('Regularizado', { exact: true })).toBeVisible();
  });

  test('si el navegador rechaza copiar, el aviso «No pudimos copiar» queda bajo la dirección', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: () => Promise.reject(new Error('denegado')) },
      });
      document.execCommand = () => false;
    });
    await installMocks(page, { provisioning: regularizedService });
    await page.goto(OT_URL);
    const panel = page.locator('#execution-order-provisioning');
    await panel.getByRole('button', { name: 'Copiar dirección IP 198.51.100.10' }).click();
    await expect(panel.getByText('No pudimos copiar')).toBeVisible();
    await expect(panel.getByText('Selecciona el texto y cópialo manualmente.')).toBeVisible();
  });
});

test.describe('Formulario de reserva en la consola de la orden: reflujo', () => {
  for (const width of [375, 320]) {
    test(`a ${width} px ningún control de la consola se sale de su caja`, async ({ page }) => {
      // Sin servicio y con la orden en curso, la consola pinta «Reservar dirección IP».
      await installMocks(page);
      await page.route(`**/api/v1/network/provisioning/orders/${ORDER_ID}/context`, (route) =>
        route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify({
            ...orderContext,
            executionOrder: { ...orderContext.executionOrder, status: 'IN_PROGRESS' },
          }),
        }),
      );
      await page.setViewportSize({ width, height: 812 });
      await page.goto(`/dashboard/operations/execution-orders?executionOrderId=${ORDER_ID}`);
      const panel = page.locator('#execution-order-provisioning');
      await expect(panel.getByRole('heading', { name: 'Reservar dirección IP' })).toBeVisible();
      await expect(panel.getByRole('combobox', { name: 'Red IPv4' })).toContainText(
        '198.51.100.0/24',
      );

      const dialog = page.getByRole('dialog');
      await expect(dialog.getByRole('button', { name: 'Revisar aprovisionamiento' })).toBeVisible();

      // Cada control del diálogo contra todas sus cajas, no solo contra el diálogo: un botón
      // puede salirse de su aviso o de su tarjeta sin salirse de la consola.
      const outside = await dialog.evaluate((root) =>
        Array.from(root.querySelectorAll<HTMLElement>('[role="combobox"], input, button, a[href]'))
          .filter((element) => {
            const { right, width } = element.getBoundingClientRect();
            if (width <= 1 || element.closest('[aria-hidden="true"], .sr-only')) return false;
            for (let box = element.parentElement; box; box = box.parentElement) {
              const { display } = getComputedStyle(box);
              if (display === 'inline' || display === 'contents') continue;
              if (right > box.getBoundingClientRect().right + 1) return true;
              if (box === root) break;
            }
            return false;
          })
          .map((element) => element.textContent || element.id),
      );
      expect(outside).toEqual([]);
    });
  }
});

// ---------------------------------------------------------------------------------------------
// 390 px con puntero grueso (CA-RD-16, CA-RG-15)
// ---------------------------------------------------------------------------------------------

test.describe('390 px con puntero grueso', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  // Los segmentos de `SegmentedControl` miden 40 px dentro de un grupo de 44 (`pointer-coarse:h-10` más el
  // relleno del grupo): se mide el grupo, que es el control que la persona ve y toca.
  const smallControls = (scope: Locator) =>
    scope.evaluate((root) => {
      const selector =
        'button, a[href], input:not([type="checkbox"]):not([type="hidden"]), select, textarea, [role="combobox"], [role="radiogroup"]';
      return Array.from(root.querySelectorAll<HTMLElement>(selector))
        .filter((element) => {
          const rect = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          return (
            element.getAttribute('role') !== 'radio' &&
            rect.width > 1 &&
            rect.height > 1 &&
            style.visibility !== 'hidden' &&
            !element.closest('[aria-hidden="true"]') &&
            !element.classList.contains('sr-only')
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

  /** El h1 (PageHeader, text-2xl) cabe en 390 px: ni se corta ni sale del lienzo. */
  const headingFits = async (heading: Locator) => {
    const fits = await heading.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return (
        el.scrollWidth <= el.clientWidth + 1 && rect.left >= 0 && rect.right <= window.innerWidth
      );
    });
    expect(fits).toBe(true);
  };

  const noOverflow = (page: Page) =>
    page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

  const actionBarPinned = async (page: Page) => {
    const bar = page.locator('[data-form-action-bar]');
    await expect(bar).toHaveAttribute('data-stuck', 'true');
    const box = await bar.boundingBox();
    expect(box?.width).toBe(390);
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeGreaterThanOrEqual(843);
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(844.5);
  };

  test('CA-RD-16: «Nueva red IPv4» no desborda, la barra queda fija y los controles miden 44 px o más', async ({
    page,
  }) => {
    await installMocks(page);
    await page.goto(NEW_NETWORK_FORM.url);
    const heading = page.getByRole('heading', { level: 1, name: 'Nueva red IPv4' });
    await expect(heading).toBeVisible();
    await headingFits(heading);
    await expect(page.getByRole('button', { name: 'Guardar red' })).toBeVisible();
    await actionBarPinned(page);
    expect(await smallControls(page.locator('main#main'))).toEqual([]);
    expect(await noOverflow(page)).toBe(true);
    // La barra: «Guardar red» y «Cancelar» ocupan el ancho (flex-1).
    const save = await page.getByRole('button', { name: 'Guardar red' }).boundingBox();
    expect(save?.width).toBeGreaterThan(120);
  });

  test('CA-RG-15: «Regularizar» y su diálogo no desbordan y todos los controles miden 44 px o más', async ({
    page,
  }) => {
    await installMocks(page);
    await page.goto(REGULARIZE_FORM.url);
    const heading = page.getByRole('heading', { level: 1, name: 'Regularizar OT-RED-PAGINAS' });
    await expect(heading).toBeVisible();
    // Foco de llegada (§3.3): al h1, y cabe en 390 px.
    await expect(heading).toBeFocused();
    await headingFits(heading);
    await expect(page.getByRole('button', { name: 'Regularizar servicio' })).toBeVisible();
    await actionBarPinned(page);
    expect(await smallControls(page.locator('main#main'))).toEqual([]);
    expect(await noOverflow(page)).toBe(true);

    const dialog = await openReason(page);
    expect(await smallControls(dialog)).toEqual([]);
    expect(await noOverflow(page)).toBe(true);
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    const box = await dialog.boundingBox();
    expect(box?.x).toBeGreaterThanOrEqual(15.5);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390 - 15.5);
  });
});
