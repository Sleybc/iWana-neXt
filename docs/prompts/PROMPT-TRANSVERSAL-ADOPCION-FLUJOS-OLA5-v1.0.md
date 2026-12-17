# PROMPT — Adopción de flujos, ola 5: Tarea y visita como página

**Versión:** 1.0 · **Fecha:** 2026-12-16 · **Emitido por:** AI-EM-ARCH · **Plan:** [`2026-12-16-adopcion-de-flujos.md`](../plans/2026-12-16-adopcion-de-flujos.md) (aprobado)

Rige `AGENTS.md`. Cada agente lee antes las skills de su fila del dispatch. Otras sesiones escriben a la vez en la misma carpeta.

## Reglas para todos

- Sin commit, push, stash, reset, clean, ramas ni migraciones. Sin cambios en `apps/api`, `apps/worker`, `packages/shared` ni `packages/database`.
- **No tocar:** `apps/portal/src/lib/api-client.ts`, `components/commercial/`, `components/dashboard/DashboardClient*`, el contrato del design system, `core-components/SKILL.md`, `ListToolbar`, `AttentionQueue` y `packages/ui/src/index.ts`. Si hace falta uno, se pide en el retorno.
- Todo comando de pruebas, typecheck, lint, build o E2E corre con `flock <cerrojo> <comando>` y `--maxWorkers=2`. Solo los archivos afectados. Prettier antes de los gates. Los builds de Next van fuera de `apps/*/.next`.
- Contrato congelado: si un valor no compila o rompe AA, `[BLOQUEO]` y no se improvisa.
- Una expectativa existente solo cambia con motivo escrito. Al borrar un spec, cada caso que siga teniendo sentido pasa al nuevo.
- Retorno, de 25 líneas como máximo: archivos tocados, comandos con conteo real, criterios cubiertos, lo omitido y lo no verificado.

## Alcance

La [spec de diferidos](../specs/2026-12-13-lenguaje-visual-diferidos-red-tareas.md) §5, con D5-1 a D5-3: CA-TR-01 a CA-TR-18. Los payloads a la API no cambian. «Descripción» y «Vínculos» quedan fuera (D5-2).

**Precisiones sobre la spec**

| Punto                            | Regla                                                                                                                                                                                      |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Sin permiso (CA-TR-02, CA-TR-11) | Bloque y texto únicos de `PagePermissionGate`, como en la ola 4. Cada página `new` con su `layout.tsx`                                                                                     |
| Orden de trabajo (CA-TR-15)      | El interruptor solo existe con «Trabajo de campo»: el servidor rechaza la orden en otro modo                                                                                               |
| Alta desde un caso (D5-3)        | «Cancelar» vuelve al caso. El éxito abre la tarea en la bandeja, como hoy (D-A3): el caso no puede mostrarla abierta                                                                       |
| Dirección del caso               | Lista blanca por patrón: `/dashboard/assurance/tickets/{uuid}` y `/dashboard/assurance` con su query. Los dos emisores envían `returnTo`                                                   |
| Alta con avisos (CA-TR-16)       | Tras crear la tarea y la visita, la página se queda y no deja reenviar. Un fallo **antes** de completar conserva llave y progreso (`submitTaskWithAttempt`), y reenviar retoma donde quedó |
| Salir tras un fallo a medias     | Si la tarea ya existe, la guardia de salida pide confirmación aunque no haya cambios nuevos                                                                                                |
| Verificación de CRM              | Corre una sola vez por carga, también con Strict Mode: crea el caso de instalación si no existe                                                                                            |
| Datos personales (CA-TR-06)      | Tampoco el nombre visible cae en correo o documento: sin nombre, «Suscriptor» o «Prospecto» sin más datos                                                                                  |
| Foco de llegada                  | `arrival-focus.ts` pasa de `components/network/` a `components/shared/` y lo usan ambos dominios, sin copia                                                                                |
| Vacío de la agenda               | Su botón «Nueva solicitud» pasa a «Nueva visita» y lleva a la misma página. «Nueva solicitud» de Inventario no cambia                                                                      |

## Bloques

| Bloque                        | Encargo                                                                            | Archivos propios                                                                                                                                                                                                                                                                               |
| ----------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **5A** `fe-platform`          | Las dos páginas, el retiro de los dos diálogos y la limpieza de `SchedulingClient` | `components/operations/Task*`, `task-intake-schema*`, `OperationsCreateTaskAction*`, `components/scheduling/`, `app/dashboard/{operations/tasks,scheduling}/`, los dos emisores de `components/assurance/`, `components/dashboard/OnboardingAlerts*` y `arrival-focus.ts` con sus importadores |
| **5B** `sr-qa`, después de 5A | E2E de las dos páginas y ajuste de las existentes; trazabilidad CA↔prueba          | `e2e/tests/portal-operations-bandeja-ot.spec.ts`, `portal-wfm-scheduling.spec.ts`, un spec nuevo con sus helpers y `e2e/r41-shards.json`                                                                                                                                                       |

Orden: 5A → 5B → «Cierre común» del plan.
