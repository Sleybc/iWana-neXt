# Plan — MOD00 Centro de configuración

**Versión:** 1.0 · **Fecha:** 2026-12-26 · **Estado:** Aprobado por el dueño el 2026-12-26 («Aprobar el plan») · **Emitido por:** AI-EM-ARCH (modo Orquestador)
**Definición:** [spec del centro de configuración](../specs/2026-12-26-mod00-centro-de-configuracion.md) (citada como CA y §) · [prototipo final](../prototipo/prototipo_configuracion_final.html)
**Rector:** [ADR-040](../adrs/ADR-040-Configuracion-Control-Plane-Organizacion-Acceso.md): Configuración reúne la experiencia y no es dueña de los datos.

## Objetivo

Que quien administra encuentre cualquier ajuste, vea su valor sin entrar, sepa qué falta por configurar y entienda el efecto de un cambio antes de guardarlo.

## Decisiones de arquitectura

| #   | Decisión                                                                                                                                 | Razón                                                                            |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| D1  | El portal compone los valores de las filas con endpoints existentes; no hay endpoint de resumen                                          | Cada endpoint aplica ya su permiso; el agregado pediría unos ocho puertos nuevos |
| D2  | Sin permiso no se hace la petición. Caché de 60 s por sección, invalidada al guardar y vaciada al cambiar de sesión o de empresa         | Límite global de 100 peticiones por minuto; no mezclar datos entre empresas      |
| D3  | Áreas, filas y sinónimos viven en un solo mapa tipado del portal. `GET configuration/settings-sections` se conserva sin consumidor nuevo | El texto visible ya vive en el portal; retirar el endpoint es otra decisión      |
| D4  | `SettingsPriorityResponse` gana `items`; `item` queda como `items[0] ?? null`, marcado obsoleto                                          | Compatible con el portal desplegado                                              |
| D5  | Sin migraciones ni permisos nuevos en las olas 1 y 2                                                                                     | —                                                                                |

## Olas

Cada ola cierra con commits locales y despliegue al estable; el push sale por tren (ADR-107). Despacha esta misma sesión, sin launcher (ADR-107 D8).

| Ola                         | Entrega                                                                                                                                                       | Criterios                        | Condición de arranque                                                 |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- | --------------------------------------------------------------------- |
| **1 Encontrar y ver**       | Inicio nuevo con buscador, valores, «Por resolver» completo; raíl y retorno en las subpantallas; anclas y redirección                                         | CA-1 a CA-6, CA-8, CA-10 a CA-13 | Plan aprobado y los cambios sin commit de la otra sesión ya en `main` |
| **2 Cambiar con confianza** | «Antes → Después» en los formularios de reglas y frase viva en facturación                                                                                    | CA-7, CA-9                       | Ola 1 en G6                                                           |
| **3 Lo que faltaba**        | Pantallas para capacidades que el servidor ya tiene: tiempos de atención, plantillas de órdenes de trabajo, conservación de datos y exportación del historial | Los fija 3U                      | Olas 1 y 2 cerradas y visto bueno del dueño a 3U                      |

**Cierre (2026-12-27):** las tres olas están entregadas; estado y evidencia en el [informe](../informes/INFORME-MOD00-CONFIGURACION-CONTROL-PLANE-v1.0.md). La edición simultánea (spec §15) se añadió fuera de las olas.

### Ola 1, detalle

- **1A Pendientes.** `settings-priority.contract.ts`, `settings-priority-evaluator.ts:24-80` (acumula en vez de retornar la primera regla), DTO y OpenAPI. Mismo orden, mismas reglas, sin cantidades. Prueba de tres pendientes a la vez, de una fuente caída y de `item === items[0]`.
- **1B Piezas.** `packages/ui`: `SettingsLayout` según la spec §13, e integra su enmienda en §3.18 del contrato visual.
- **1C Inicio.** La fila con valor y el área plegable son piezas locales del portal (§13). `SettingsClient.tsx` pasa a usar el mapa de D3 y las fuentes de D1. Salen `SettingsSectionGrid`, `SettingsAccessShortcuts` y `FieldOperationsSettingsClient` con sus specs, tras comprobar que nadie más los importa.
- **1D Subpantallas.** `settings/layout.tsx` con el raíl; `field-operations` redirige a `calendar`; `id="sedes"` e `id="horario-base"` con foco. Los enlaces que salen de `/settings` (Usuarios, Comercial, Privacidad, Historial, Red) conservan su pantalla y no llevan raíl.
- **1E Ancho (añadido el 2026-12-26).** Con el raíl, la columna baja de 1136 a 768 px a 1440: Marca, Horarios y Perfiles se descuadran y las tablas de Reglas esconden acciones. Variante ancha y container queries según la spec §13.
- **Orden:** 1A y 1B en paralelo; después 1C y 1D en serie, porque comparten el mapa.

### Ola 2, detalle

- **2F Efectos (sin código).** Confirma contra el servidor, con archivo y línea, el texto de efecto de cada formulario (§6). El que no se confirme no se publica. Busca también el consumidor de `minimumUnpaidForCutoff`: si no existe, el campo lo dice.
- **2A Piezas.** `ChangeSummary` y las props `summary` y `pinned` de `FormActionBar` (§13). Quien ya usa la barra no cambia.
- **Heredado de la ola 1.** El motivo visible de «Guardar cambios» inhabilitado (CA-13) entra con el pie nuevo, y el título de cada subpantalla pasa a coincidir con el de su fila («Datos de la empresa», «Política de facturación»).
- **2B Facturación.** `BillingPolicySettingsClient.tsx`: frase viva por panel y resumen. No cambian la concurrencia (`expectedUpdatedAt`) ni las validaciones.
- **2C Resto.** Resumen de cambios en horarios, verificación en dos pasos y marca. En los diálogos y tablas de sedes, etiquetas e impuestos no aplica.

### Ola 3, detalle

- **3U.** Enmienda a la spec con los flujos y textos de las cuatro pantallas y sus criterios.
- **3A.** Validación con Zod de crear plantilla y crear versión: hoy `execution-order-templates.controller.ts` recibe interfaces de TypeScript, así que el cuerpo **no se valida**. Es requisito de su pantalla. Tiempos de atención: editar y desactivar, y evitar duplicados; si exige unicidad en base de datos, lleva migración tenant y G6.5 antes de seguir.
- **3B.** Las cuatro pantallas. Conservación solo permite alargar plazos (ADR-094 D7). La exportación avisa cuando el archivo llega cortado (5.000 filas).

## Dispatch de agentes y skills

Skills comprobadas en disco el 2026-12-26. **FE** = `frontend-dev-guidelines`, `system-vocabulary-review`, `testing-patterns`. **BE** = `nestjs-expert`, `openapi-spec-generation`, `testing-patterns`.

| Bloque | Subagente     | Skills obligatorias                          | Apoyo (condición)                            | Gate ejecutable                                      |
| ------ | ------------- | -------------------------------------------- | -------------------------------------------- | ---------------------------------------------------- |
| 1A     | `sr-backend`  | BE                                           | —                                            | Jest de `modules/configuration` y de `@iwana/shared` |
| 1B, 2A | `fe-platform` | `core-components`, `testing-patterns`        | `wcag-audit-patterns` (foco y plegables)     | Jest de `@iwana/ui`                                  |
| 1C, 1D | `fe-platform` | FE                                           | `wcag-audit-patterns` (buscador con teclado) | Jest de `components/settings` del portal             |
| 2F     | `sr-backend`  | `nestjs-expert`                              | —                                            | —                                                    |
| 2B, 2C | `fe-platform` | FE                                           | —                                            | Jest de `components/settings` del portal             |
| 3U     | `prod-ux`     | `system-vocabulary-review`, `docs-architect` | —                                            | —                                                    |
| 3A     | `sr-backend`  | BE, `backend-security-coder`                 | `iwana-tenant-migration` (solo con unicidad) | Jest de `modules/tasks` y `modules/assurance`        |
| 3B     | `fe-platform` | FE                                           | `core-components` (si falta una pieza)       | Jest de las pantallas nuevas                         |

**Cierre de cada ola:** `sr-qa` (trazabilidad CA ↔ prueba y E2E) → `test-change-reviewer` → `contract-drift-reviewer` (olas 1 y 3) → `boundary-reviewer` (olas 1 y 3) → `sec-eng` (ola 1: permisos y caché entre empresas; ola 3) → `regulatory-reviewer` (ola 3: PQR y conservación) → `gate-verifier`.

**Modelo y esfuerzo:** los del frontmatter de cada subagente (informe de roles §19). Excepción: `fe-platform` en 1C con esfuerzo `high`, por permisos, caché y fallos parciales.

## Pruebas que cambian de expectativa

- API: `settings-priority-evaluator.spec.ts`, `settings-priority.service.spec.ts` y `configuration.controller.http.spec.ts`. La captura de rutas no cambia.
- Portal: specs de `SettingsClient`, `settings-priority`, `settings-inventory-section` y `mod00-settings-labels`. Se borran los de las tres piezas retiradas.
- E2E: `portal-settings-federated-shell`, `portal-settings-empresa`, `portal-settings-calendar`, `portal-settings-wfm-organization-sites` y sus capturas de referencia.

**Línea base:** la toma 1A antes de tocar código (`iwana-test-evidence`), en serie y con `--maxWorkers=2`, o se sustituye por la corrida de CI del último SHA publicado. Los retiros de pruebas se justifican por archivo en el informe.

## Gates y documentos

- Informe: sección nueva en [INFORME-MOD00](../informes/INFORME-MOD00-CONFIGURACION-CONTROL-PLANE-v1.0.md); no se crea otro.
- `docs-governance` y `pnpm release patch` una vez, al cierre de la fase.
- El contrato visual se enmienda en 1B, cuando la otra sesión haya publicado su versión.

## Riesgos y lo no verificado

| #   | Riesgo                                                                                   | Mitigación                                                                                  |
| --- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| 1   | Choque con la otra sesión en `api-client.ts`, `mod00-settings-labels.ts` y `packages/ui` | La ola 1 no arranca hasta que esos cambios estén en `main`                                  |
| 2   | El inicio hace muchas peticiones y roza el límite                                        | Solo las filas con permiso y valor; caché de 60 s; 1C mide el total y lo deja en el informe |
| 3   | «Unit tests (portal)» está cerca de su tope de 15 minutos en CI                          | Specs nuevos pequeños; si se supera, avisar a `plat-ops` antes de subir el tope             |
| 4   | La primera entrega pinta seis de las diez áreas y las columnas pueden quedar desparejas  | 1C revisa el equilibrio a 768 y 1440 px con todos los permisos                              |
| 5   | Un texto de efecto promete algo que el sistema no hace                                   | 2F lo confirma antes de publicar                                                            |

No verificado: la spec §12 y el comportamiento con datos reales.

## Fuera de este plan

Cada uno necesita decisión propia: Inventario en Configuración (ADR-084: validación con 5 operadores y 3 administradores); logo de la empresa en facturas; remitente y plantillas de correo; causas de visita no realizada y duración de visitas; aprobación de compras por monto; política de sesión y contraseña.
