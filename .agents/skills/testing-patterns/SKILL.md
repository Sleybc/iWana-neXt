---
name: testing-patterns
description: "Pruebas unitarias y de integración con Jest y Supertest: pirámide, estructura, prueba primero (TDD) y cobertura. Usar cuando se escribe un spec que no es E2E, se corrige un bug o el plan pide TDD. No usar para Playwright (→ e2e-testing-patterns) ni para contar pruebas verdes (→ iwana-test-evidence)."
---

# Testing Patterns

## Proposito

Este skill aterriza las pruebas unitarias y de integracion del proyecto sobre Jest y Supertest. Su objetivo es producir pruebas utiles para el stack real de iWana neXt: backend NestJS y componentes web. Los E2E con Playwright van en `e2e-testing-patterns`.

## Usar este skill cuando

- se escriban unit tests en TypeScript
- se implementen integration tests de NestJS
- se corrija un bug y se necesite reproducirlo antes del fix

## No usar este skill cuando

- la tarea sea solo exploracion sin necesidad de pruebas
- la validacion requerida sea exclusivamente manual

## Piramide de pruebas del proyecto

1. Unit tests con Jest para logica aislada.
2. Integration tests con Jest + Supertest para contratos HTTP y modulos backend.
3. E2E con Playwright para flujos de usuario criticos.

## Reglas base

- testear comportamiento, no implementacion interna
- escribir nombres de prueba que describan el resultado esperado
- usar factories o builders para datos repetidos
- limpiar mocks entre pruebas
- mantener una responsabilidad por test
- en bugfixes, primero reproducir el fallo y despues corregir: [`references/prueba-primero.md`](references/prueba-primero.md) (TDD y mocks que engañan)

## Patrones recomendados

### Factory de datos

```ts
interface AuthUser {
  id: string;
  email: string;
  role: "admin" | "agent";
}

export const buildAuthUser = (overrides: Partial<AuthUser> = {}): AuthUser => ({
  id: "user-001",
  email: "agent@example.test",
  role: "agent",
  ...overrides,
});
```

### Unit test de servicio

```ts
describe("PasswordPolicy", () => {
  it("rejects passwords shorter than the minimum length", () => {
    expect(() => validatePassword("short")).toThrow("PASSWORD_TOO_SHORT");
  });
});
```

### Test de componente web

```ts
import { render, screen } from '@testing-library/react';

describe('CustomerStatusBadge', () => {
  it('renders the active label', () => {
    render(<CustomerStatusBadge status="active" />);

    expect(screen.getByText('Activo')).toBeInTheDocument();
  });
});
```

### E2E con Playwright

Los tests E2E se escriben con `e2e-testing-patterns` (selectores, sesión, tenant, flaky, reparto en CI).

## Mocking

- mockear integraciones externas, no la logica que se quiere validar
- preferir doubles pequenos y explicitos
- no convertir un unit test en una simulacion de toda la app
- en integration tests, mockear solo dependencias externas inevitables

## Anti-patrones

- testear solo que un mock fue llamado si el comportamiento visible importa mas
- snapshots masivos sin criterio
- fixtures duplicados e inconsistentes entre archivos
- pruebas E2E que dependan de datos inestables o del azar

## Ejecucion recomendada

```bash
pnpm test                                          # monorepo completo (Turbo; un verde puede venir de cache → iwana-test-evidence)
pnpm --filter <paquete> test                       # un paquete, p. ej. @iwana/api
pnpm --filter <paquete> exec jest <ruta>.spec.ts   # un archivo, ruta relativa al paquete
pnpm test:coverage                                 # cobertura por paquete; evalua los umbrales de Jest
```

Los E2E se ejecutan con sus propios comandos y configuracion: `e2e-testing-patterns`.

## Integracion con otras skills

- `nestjs-expert` para pruebas de modulos y controladores
- `frontend-dev-guidelines` para componentes y pantallas web
- `e2e-testing-patterns` para automatizacion y validacion de flujos reales

## Cobertura: gate y umbrales

Son dos controles distintos y ninguno sustituye al otro:

- **Gate de merge:** ≥ 80 % en modulos core (`AGENTS.md` → «Gates Before Merge»; protocolo §4, gate 4). No lo hace cumplir Jest: la evidencia la reune `gate-verifier` desde `coverage/coverage-summary.json` y decide AI-EM-ARCH.
- **Umbrales de Jest:** el `coverageThreshold` del `jest.config.js` de cada paquete, global en unos y por ruta en otros. Es un piso por paquete que impide retroceder y puede estar por debajo del gate donde la cobertura global aun no llega. El CI lo evalua con `pnpm test:coverage`. Los valores viven solo en esos archivos: no se copian aqui ni se bajan para hacer pasar un cambio.

Un paquete que pasa su umbral de Jest no cumple por eso el gate de modulos core. El conteo real y la cobertura se obtienen con `iwana-test-evidence`.

## Integración en `apps/api`

| Sufijo | Qué prueba | Con qué corre |
| --- | --- | --- |
| `*.http.spec.ts` | Contrato HTTP con guards y pipes, servicio simulado | `pnpm --filter @iwana/api test` |
| `*.postgres.integration.spec.ts` | Servicio contra PostgreSQL real | `pnpm --filter @iwana/api test:integration` |

- **HTTP:** monta la app con `createAppWithGlobalPipes` (`apps/api/src/common/testing/`): usa la misma validación y el mismo prefijo `api/v1` que `main.ts`. Cubre también 401, 403 y el cuerpo inválido. Modelo: `apps/api/src/modules/inventory/tests/asset-review.http.spec.ts`.
- **PostgreSQL:** `describe.skip` si `IWANA_DB_INTEGRATION_AVAILABLE` no es `true`. El schema se crea con `ephemeralSchemaName` (`packages/database/test/ephemeral-schema.js`) y `applyTenantMigrationsInOrder`, nunca con un DDL a mano ni copiando `tenant_iwana`, y se borra en `afterAll`.
- Una guarda bloquea registrar empresas fuera de `test` o de un clon `iwana_it_*`.
- Modelo: `apps/api/src/modules/organization/organization-site-code.postgres.integration.spec.ts`.
