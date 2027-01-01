# INFORME — MOD12 Unidades móviles

**Versión:** 1.0 · **Fecha:** 2026-12-31 · **Autor:** AI-EM-ARCH
**Estado:** Cerrada. G6 y G6.5 GO, versión 0.2.2 publicada e instalada en el entorno estable el 2026-12-31.
**Decisión:** [ADR-123](../adrs/ADR-123-Unidades-Moviles-Responsable-Integrantes-y-Confirmaciones.md) · **Plan:** [2026-12-30](../plans/2026-12-30-mod12-unidades-moviles.md) · **Diseño:** [spec](../specs/2026-12-30-mod12-unidades-moviles-design.md)

## 1. Qué quedó construido

| Parte                         | Resultado                                                                                        |
| ----------------------------- | ------------------------------------------------------------------------------------------------ |
| Unidades                      | Responsable y auxiliares con vigencias, vehículo opcional, lista con filtros y detalle           |
| Entregas                      | Cada integrante confirma o reporta una diferencia; el material se usa mientras tanto             |
| Relevo                        | Cuenta todo, espera las confirmaciones y pide la baja de lo que falta a cargo de quienes estaban |
| Apoyo y «Fuera temporalmente» | Con inicio, cierre y anulación; sin texto sobre el motivo de la ausencia                         |
| «Mi unidad»                   | Pantalla del técnico en el celular, con permiso propio                                           |
| Bajas en una unidad           | Fecha obligatoria y copia inmutable de quienes la integraban                                     |

Decisiones del dueño del 2026-12-31: la ampliación de ADR-123 D11.

## 2. Evidencia

| Comprobación                                                   | Resultado                         |
| -------------------------------------------------------------- | --------------------------------- |
| E2E `portal-unidades-moviles-live`, sesión real por persona    | 2/2                               |
| E2E `mod12-inventario-live`                                    | 2/2, 66 pasos                     |
| E2E perfil de almacén y primer cobro                           | 4/4                               |
| E2E reverso MOD11↔MOD12, sin RA-11 ni RA-14                    | 15/15                             |
| E2E simulados del portal                                       | 315/315                           |
| Suite completa del portal                                      | 617 suites, 8804 pasan, 1 omitida |
| Accesibilidad (axe, WCAG 2.2 AA) de «Mi unidad», relevo y baja | Sin violaciones, claro y oscuro   |

**Matriz de motivos MOD11↔MOD12**, cadena completa hasta `REJECTED` en la orden, en `inventory-execution-rejection-projection.postgres.integration.spec.ts` (6/6): `CUSTODY_INSUFFICIENT`, `SERIAL_NOT_IN_CUSTODY`, `SUBSCRIBER_REQUIRED` e `ITEM_INACTIVE`. Un motivo nuevo sin caso rompe la prueba. Cierra un hueco anterior a esta fase.

**Gates (`gate-verifier`, 2026-12-31, sin caché).** Línea base: CI de `3c1d3e2e`.

| Gate                                                  | Resultado                                                                                         |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Lint, typecheck y build del monorepo                  | 8/8, 8/8 y 7/7; 0 errores                                                                         |
| Unitarias de la API                                   | 12735 pasan, 11 omitidas (base 12739 en total, ahora 12746)                                       |
| Unitarias de `shared`, `db` y worker                  | 1185, 498 y 379 pasan (base 1177, 498 y 379)                                                      |
| Integración de la API                                 | 1554 pasan, 31 omitidas; las que exigen Redis, corridas aparte en verde                           |
| `pnpm test:tooling`                                   | 488 pasan, 2 omitidas                                                                             |
| Migración tenant 255                                  | 29/29, reversible y registrada                                                                    |
| Consumo de órdenes (`ola3d`) y proyección de rechazos | 23/23 en una base desechable migrada hasta la 255                                                 |
| Cobertura de los diez servicios                       | Líneas entre 90,06 % y 100 %. `cycle-count` queda en 79,72 % de ramas; lo no cubierto es anterior |
| Superficies, foto de rutas, OpenAPI y logs sin PII    | Cumplen                                                                                           |

**G6.5:** `9b32065f`, run 52951809959, 23 de 23 jobs en verde en el intento 2. El primero falló en `portal-network-provisioning-live.spec.ts:1203`, ajeno a esta fase: leía una sola vez la activación comercial, que el worker completa después de marcar el servicio como activo. El dueño autorizó relanzarlo.

**Despliegue:** de `230cc595` a `9b32065f`, 22 s de ventana, migración 255 aplicada, CA-11 93/93 y sin errores en los registros de las aplicaciones. Acta en la carpeta `iwana-release-9b32065f.8Bc7wK` del equipo. Punto 2 de §4 hecho por el Administrador el 2026-12-31.

**Después del cierre (2026-12-31):**

- `6e50c39b`, permisos más fáciles de encontrar en Perfiles de acceso: G6.5 GO, run 52969737990, 23 de 23.
- «Mi unidad» explica a quien gestiona unidades y no integra ninguna que la pantalla es personal, y enlaza a Unidades móviles. No cambia permisos. `90dd78ce`, con sus pruebas corregidas en `23a058ef` y `c2877cfc`: G6.5 GO sobre `c2877cfc`, run 53032048856, 23 de 23; instalado en el estable.

## 3. Revisiones independientes

| Revisión                                   | Resultado                                                                                                 |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| Seguridad (`sec-eng`)                      | Primera pasada, GO condicionado con cuatro hallazgos medios; segunda y tercera, GO. Detalle en el plan §4 |
| Boundaries y tenancy (`boundary-reviewer`) | Sin bloqueantes; un hallazgo mayor (reverso tras un relevo), corregido                                    |
| Contratos (`contract-drift-reviewer`)      | Un texto que decía lo contrario del servidor y un 403 mal explicado, corregidos                           |
| Pruebas ajustadas (`test-change-reviewer`) | Ningún ajuste oculta una regresión                                                                        |

El E2E encontró que `pnpm --filter @iwana/api build` fallaba por un ayudante de pruebas incluido en la compilación. Los ayudantes que importan `packages/*/src` se llaman `*.fixture.ts`.

## 4. Antes de desplegar

1. Leer en el entorno estable las bodegas móviles activas. La migración 255 se detiene si hay una `MOBILE_CREW` activa, o una unidad sin responsable, con uno eliminado o compartido. Revisar también responsables inactivos o que no sean Técnico ni Contratista: la migración los carga. **Hecho el 2026-12-31:** el estable no tiene ninguna bodega ni producto y su última migración es la 254.
2. Un Administrador añade «Crear unidades móviles y gestionar sus integrantes» (`inventory.mobile_units.manage`) al perfil propio «Compras y almacén»: la migración solo toca las plantillas.
3. API, portal y migración salen juntos: la baja desde una unidad exige la fecha, que el portal anterior no envía.
4. Si alguien de bodega integra una cuadrilla, otra persona registra las devoluciones de esa cuadrilla.

## 5. Límites y deuda

- Un ajuste con motivo «Corrección» puede ocultar una pérdida; queda su autor en el Kardex.
- El material gastado entre el conteo y el cierre de un relevo reduce el faltante, para no pedir una baja por material usado.
- Un equipo que salió de la unidad y volvió solo se da por perdido con fecha posterior a su último regreso.
- «Ir a Bajas» aparece ante cualquier 409 al cerrar el conteo de una unidad: el rechazo por faltante no lleva código propio.
- «Recibir de vuelta» traslada un producto a la vez.
- La base de datos no impide `DELETE` ni `TRUNCATE` sobre bajas ni líneas de relevo.
- El nombre buscado en la lista de unidades viaja en la URL, como en Usuarios y Proveedores, y puede quedar en el registro de nginx.
- `titular-erasure-locks` falla a veces con dos suites sobre la misma base; es anterior a esta fase.
- La baja no indica si el material llegó a la unidad sin una entrega confirmada; eso solo se ve en «Mi unidad».
- Atajos: `created_at` es el inicio de la transacción, no la hora del bloqueo (`mobile-unit-confirmation.service.ts:299`, `write-off-responders.service.ts:488`).

**Sin verificar:** lector de pantalla real; RA-11 (exige PowerShell) y RA-14 (exige autorización de una persona); los recorridos con sesión en el entorno estable.
