---
name: e2e-testing-patterns
description: "Playwright en e2e/: selectores, esperas, sesión con los helpers del repo, tenant, flaky, trazas, reparto en CI y depuración en VS Code/Windows. Usar cuando se escribe, ajusta o depura un test E2E o se verifica un flujo en el navegador. No usar para pruebas unitarias o de integración (→ testing-patterns)."
---

# E2E Testing Patterns — iWana neXt

## Propósito

Patrones de E2E con Playwright para el stack real del proyecto: validar interfaces web, flujos E2E, accesibilidad básica y regresiones funcionales; autenticación multi-tenant, helpers de sesión, trazas y reparto por manifiesto en CI.

El entorno habitual es Windows + PowerShell, VS Code, Next.js App Router y Playwright como herramienta E2E oficial. No se asumen entornos Unix ni rutas tipo `/tmp` como convención primaria.

## Usar este skill cuando

- Se verifique una pantalla o flujo del frontend en el navegador.
- Se escriban o ajusten pruebas E2E con Playwright (formularios, navegación, filtros, tablas, estados vacíos).
- Se implementen flujos E2E críticos (login, MFA, dashboard, gestión de tenants).
- Se depuren tests flaky o con timeouts en CI.
- Se añada un spec a una suite que el CI reparte por manifiesto.
- Se necesite una sesión reutilizable entre tests (helpers de `e2e/tests/helpers/`).
- Se investiguen regresiones visuales o funcionales reproducibles en navegador.

## No usar este skill cuando

- La tarea sea de tests unitarios o de integración (usar `testing-patterns`).
- Se use Cypress u otra herramienta — el stack solo soporta Playwright.

## Selectores: prioridad semántica primero

```typescript
// ✅ Prioridad 1: roles ARIA (más resiliente)
await page.getByRole('button', { name: 'Ingresar' }).click();
await expect(page.getByRole('heading', { name: 'Centro de control' })).toBeVisible();

// ✅ Prioridad 2: labels y placeholders
await page.getByLabel('Buscar empresa').fill('Empresa de prueba');

// ✅ Prioridad 3: texto visible
await expect(page.getByText('Directorio de empresas')).toBeVisible();

// ⚠️ Solo si no hay alternativa semántica: data-testid
await page.getByTestId('<id-del-componente>').click();

// ❌ Nunca: selectores CSS internos o clases de Tailwind
await page.locator('.bg-iwana-primary button').click(); // Frágil
```

## Dónde vive cada cosa

- Specs en `e2e/tests/`. El prefijo del archivo decide qué config lo corre: `web-*.spec.ts` (o `web/`) → `e2e/playwright.web.config.ts`; `portal-*.spec.ts` → `e2e/playwright.portal.config.ts`. Un spec sin el prefijo de su suite no se descubre.
- Cada config fija su `baseURL` y levanta su `webServer`: los tests navegan con **rutas relativas** (`page.goto('/dashboard')`) y nunca escriben host ni puerto.
- Las variables de entorno las carga `e2e/load-env.ts` antes de leer `process.env`. Las credenciales de plataforma para suites contra API real son `E2E_PLATFORM_EMAIL` y `E2E_PLATFORM_PASSWORD`; el código de test las lee de `process.env` y nunca las escribe ni las imprime.

## Sesión: helpers del repo

Las sesiones se arman con los helpers de `e2e/tests/helpers/`; el repo no usa `storageState`, fixtures de `e2e/fixtures/` ni Page Object Model. Un flujo repetido se extrae como función a esa carpeta, junto a los existentes, en vez de crear una estructura paralela. Ningún token se guarda en `localStorage`: lo prohíbe el gate `c3-no-token-storage.arch.spec.ts` de cada app (ADR-081).

Consola de plataforma, con la API simulada (`helpers/web-api-mocks.ts`):

```typescript
import { expect, test } from '@playwright/test';
import { DASHBOARD_TENANTS, loginToDashboard, setupWebApiMocks } from './helpers/web-api-mocks';

test.describe('centro de control', () => {
  // Registra las rutas simuladas de /api/v1 antes de cada test.
  test.beforeEach(setupWebApiMocks({ tenants: DASHBOARD_TENANTS, onUnhandledApiRoute: '404' }));

  test('carga la portada tras iniciar sesión', async ({ page }) => {
    await loginToDashboard(page); // login por la UI contra la API simulada
    await expect(page.getByRole('region', { name: 'Pulso de plataforma' })).toBeVisible();
  });
});
```

## Verificación de contexto de tenant

En el portal, la sesión y el tenant se siembran con `seedPortalSession` (`helpers/portal-session.ts`): cookie httpOnly de sesión con un token sintético y el slug del tenant de prueba, que debe quedar explícito en el test.

`buildAccessToken` no es un helper compartido: cada spec define el suyo (JWT sintético, firma falsa, sin PII). Copia la definición de `e2e/tests/portal-branding-upload.spec.ts` (`buildAccessToken` y `setAuthSession`, líneas 23-45) en tu spec; el ejemplo la da por definida.

```typescript
import { expect, test } from '@playwright/test';
import { seedPortalSession } from './helpers/portal-session';

// function buildAccessToken(role: string): string { … }  ← copiada de portal-branding-upload.spec.ts

test('el portal abre con el tenant sembrado', async ({ page }) => {
  await seedPortalSession(page, { token: buildAccessToken('ADMIN'), tenantSlug: 'tenant-test' });
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/dashboard/);
});
```

Un spec de portal con red simulada también registra sus rutas `page.route` de `/api/v1`; mira un spec vecino `portal-*.spec.ts` del mismo módulo antes de escribir las tuyas.

## Depuración de tests flaky

```bash
# Comprobar que un spec se descubre, sin abrir navegador ni servidor
pnpm exec playwright test --config e2e/playwright.web.config.ts e2e/tests/web-auth-dashboard.spec.ts --list

# Correr un solo spec (portal: --config e2e/playwright.portal.config.ts)
pnpm exec playwright test --config e2e/playwright.web.config.ts e2e/tests/web-auth-dashboard.spec.ts

# Ejecutar con trazas siempre activas (para depuración)
pnpm test:e2e --trace=on

# Ver la traza de un test fallido
pnpm exec playwright show-trace test-results/<carpeta-del-test>/trace.zip

# Ejecutar en modo headed para ver qué pasa
pnpm test:e2e:headed

# Repetir un test N veces para detectar flakiness
pnpm exec playwright test --config e2e/playwright.web.config.ts <spec> --repeat-each=5 --workers=1
```

## Causas comunes de flakiness y soluciones

| Causa | Solución |
|---|---|
| Race condition en carga de datos | `await expect(locator).toBeVisible()` antes de interactuar |
| Animación o transición en curso | Aserción sobre el estado final (`toBeVisible`, `toHaveText`); Playwright espera a que el elemento esté estable antes de actuar |
| Navegación que aún no terminó | `await page.waitForURL(...)` o `await expect(page).toHaveURL(...)` cuando cambie la ruta |
| Sesión ausente o vencida entre tests | Sembrar la sesión en cada test con el helper (`loginToDashboard`, `seedPortalSession`) |
| Puerto ocupado o servidor equivocado | Revisar el `webServer` de la config: la web reutiliza un servidor existente, el portal no; `E2E_PORTAL_PORT` mueve el puerto del portal |
| Test dependiente de orden | Aislar estado — cada test debe poder correr solo |

## Reparto en CI

El CI no usa `--shard`. Cada prueba del portal corre una vez (ADR-122):

- **Red simulada:** «E2E portal» corre la suite completa en partes que se reparten solas. Un spec nuevo solo sube `portal.specs` en `e2e/r41-shards.json`.
- **API real** (nombre `-live`, variables `E2E_*` o ayudantes como `disposable-tenant`): además se asigna a una parte en `files` del mismo archivo, y corre en el E2E operativo R4.1.

Los agregadores `e2e-portal-gate` y `e2e-operativo-gate` fallan si una prueba falta, se repite o se omite sin correr en el otro trabajo. Reglas y reequilibrio: `docs/runbooks/RUNBOOK-E2E-R41-OPERATIONS-v1.0.md`.

## Datos y seguridad

- No usar PII real en pruebas.
- No embutir secretos ni tokens en codigo de test.
- Si hace falta autenticacion, usar los helpers de `e2e/tests/helpers/`.
- Si un flujo es multi-tenant, el tenant de prueba debe quedar explicito.

## Estructura sugerida de un test

Ilustrativa: la ruta y los textos son de ejemplo; la forma (ruta relativa, selectores semánticos, aserción del resultado visible) es la que se pide.

```ts
import { expect, test } from "@playwright/test";

test("permite crear un registro y ver confirmacion", async ({ page }) => {
  await page.goto("/registros/nuevo");

  await page.getByLabel("Nombre").fill("Cliente de prueba");
  await page.getByRole("button", { name: "Guardar" }).click();

  await expect(page.getByText("Registro creado")).toBeVisible();
  await expect(page).toHaveURL(/registros/);
});
```

Si la tarea no es solo exploratoria, deja la prueba en `e2e/tests/` con el prefijo de su suite (`web-` o `portal-`) y mantenla coherente con Jest y Supertest como parte de la estrategia total de calidad.

## Casos prioritarios

En iWana neXt, Playwright debería priorizar:

- Flujos críticos del portal o backoffice.
- Autenticación y navegación protegida.
- Formularios con validaciones relevantes.
- Escenarios de tenant visible en UI cuando aplique.
- Regresiones de accesibilidad o responsive en vistas clave.

## Depuración en VS Code / Windows

Cuando una prueba falle:

- Confirma si es problema del flujo, del dato o del entorno.
- Revisa si el selector representa la intención del usuario.
- Inspecciona errores de consola o red si la interfaz depende de fetch/API.
- Reduce el caso al mínimo reproducible antes de ampliar cobertura.

Para trazas, modo headed y `--repeat-each` ver «Depuración de tests flaky». La referencia completa de la API de Playwright (selectores, esperas, red, sesión, visual, móvil, rendimiento, paralelismo) vive en [`references/playwright-skill/API_REFERENCE.md`](references/playwright-skill/API_REFERENCE.md).

## Checklist de test E2E

- [ ] Usa selectores semánticos (getByRole, getByLabel) como primera opción
- [ ] El test puede correr de forma aislada (sin depender de otros tests)
- [ ] Arma la sesión con los helpers de `e2e/tests/helpers/`, sin repetir a mano los pasos de login
- [ ] Navega con rutas relativas al `baseURL` de su config y se descubre con `--list`
- [ ] Tiene assertion explícito — no solo navega, verifica resultado
- [ ] Pasa en CI con `--reporter=list` y genera trazas en fallo

## Anti-patrones

- Usar Cypress — no está en el stack del proyecto
- Selectores CSS de clases Tailwind — frágiles ante cambios de estilo
- Repetir a mano los pasos de login en cada test en vez de usar el helper de sesión
- Escribir host o puerto en `page.goto(...)`: la web y el portal sirven en orígenes distintos y cada config fija el suyo
- Tests que dependen del orden de ejecución — cada test debe ser idempotente
- `page.waitForTimeout(2000)` — síntoma de race condition, usar assertions de Playwright
- Scripts temporales con rutas Unix hardcodeadas como /tmp.
- Mezclar demasiados objetivos en un solo test largo.
- Automatizar flujos que no tienen datos o estado controlado.
- Reproducir validaciones internas del backend en vez de verificar el resultado visible para el usuario.
