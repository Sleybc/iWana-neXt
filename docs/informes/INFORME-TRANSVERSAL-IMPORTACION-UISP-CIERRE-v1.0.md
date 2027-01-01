# INFORME — Transversal · Importación desde UISP · Cierre v1.0

**Fecha:** 2026-11-12
**Spec:** [2026-11-10-transversal-exportacion-importacion-suscriptor-uisp](../specs/2026-11-10-transversal-exportacion-importacion-suscriptor-uisp.md) v1.1 (G0 2026-11-12) · **ADR:** [ADR-110](../adrs/ADR-110-Importacion-por-Lotes-desde-UISP-y-Portabilidad.md) · **Plan:** [2026-11-12-transversal-importacion-uisp](../plans/2026-11-12-transversal-importacion-uisp.md)
**Publicación:** un solo commit al terminar las 5 olas (decisión del usuario)
**Estado:** G6 ✅ · G6.5 ✅ 2026-11-12 (CI de `4b0a5971`, run 43238683376; E2E `portal-importacion-uisp-live` verde con API y worker reales)

## 1. Entregado

| Ola | Resultado |
|---|---|
| 1 | W0 (línea base); migraciones 194–198: lotes, intermedias cifradas, equivalencias, etiquetas, `external_id` + `import_batch_id`, estado `IMPORTADO`, permiso `migration.import.manage` |
| 2 | Etiquetas manuales (API, ficha, Ajustes, filtro); módulo `migration`: subida segura de ZIP, job, simulación e informe |
| 3 | Promoción idempotente (titulares, contratos, etiquetas, facturas `IMPORTADO` con PDF, pagos, tickets, soportes en `subscriber_documents`, migración 199), conciliación y reversión por lote |
| 4 | Portal Ajustes → Importaciones y pestaña Documentos; simulación anticipa rechazos de promoción; supresión borra soportes |
| 5 | E2E `portal-importacion-uisp-live`; revisiones boundary, sec-eng y contract-drift con todos sus hallazgos corregidos; migración 200 (D14 deuda importada cobrable) |

## 2. Evidencia

| Corrida | Resultado |
|---|---|
| API unit completa (sin caché) | 533 suites · 7131 tests |
| Portal unit completa | 381 suites · 3810 passed · 1 skipped (último ajuste: 45/45 focal) |
| Shared · Database unit | 586 · 429 tests |
| Integración `DB_NAME=test` (migración, cobro IMPORTADO, pagos, supresión, cli, reloj fiscal) | En verde; 5 fallos preexistentes en HEAD (4 `close-by-result` por plantilla INSTALACION_ESTANDAR v3, 1 MOD13 CA-NET-11) |

Revisiones: boundary (1 bloqueante, 2 mayores) y sec-eng (H1 alto) corregidos; contract-drift (6 mayores) corregido.

## 3. Decisiones de ejecución

D13 soportes en `subscriber_documents`; D14 deuda `IMPORTADO` cobrable y en el reloj fiscal; titular importado entra `PROSPECT`; contrato importado sigue «sin cobros» hasta «Generar primer cobro»; processor en `apps/api` (precedente); claves de storage deterministas y cifradas (`IWE1`); Parties expone `removeOrphanImportedParties`.

## 4. No verificado, deudas y riesgos

- Muestra real de UISP no contrastada (campos según la API pública); enlace PDF–factura por id o número.
- Conector por API de UISP y exportación (§2): fases siguientes.
- Titular creado a mano, anonimizado y luego importado: no se detecta (el HMAC se borra al anonimizar).
- Bloqueos de reversión: solo `PAGO_POSTERIOR` probado contra Postgres real.

## 5. Siguiente

1. Arreglos tras el commit único: `9c498701` (conteo de tareas), `4151ec8c` (re-simulación antes de promover), `87bb3281` (contexto de tenant en la promoción), `b70e03e5` y `4b0a5971` (E2E).
2. Exportación del paquete del suscriptor (ADR-110 D12).

## 6. Retención de los archivos del lote (2026-12-30)

El usuario pidió conservar el borrado automático de los ZIP, con avisos los últimos días, borrado manual y aplazamiento con motivo, y fijó un tope de 90 días («Sí, pon el tope de 90 días»). Regla: [ADR-110](../adrs/ADR-110-Importacion-por-Lotes-desde-UISP-y-Portabilidad.md) D10 v1.6 y [spec](../specs/2026-11-10-transversal-exportacion-importacion-suscriptor-uisp.md) §3.4. Sin migración.

| Evidencia | Resultado |
|---|---|
| Unitarias | shared 88 suites / 1177 (antes 1166); api `migration` 38 / 660 (antes 626); portal `migration` + inicio 22 / 414 (antes 380) |
| Integración Postgres (base `test`) | 41 suites, 749 pasan, 4 omitidas (piden Redis; quedan para CI) |
| Arquitectura | api 23 / 208; portal 11 / 177 |
| E2E con API, Redis y MinIO reales | `portal-importacion-uisp-live` 4 de 4; el ZIP desaparece del almacenamiento. Después solo cambiaron textos y fecha sin hora, no repetido |
| Revisiones | sec-eng GO (segunda pasada); boundary sin violaciones; contract-drift sin deriva bloqueante; hallazgos corregidos o abajo |

Cambio de alcance por seguridad: la supresión de un titular llega ahora a todos los lotes sin purgar donde aparezca, no solo al que lo creó.

| Deuda o riesgo | Gravedad |
|---|---|
| Un lote que se está simulando durante una supresión no se alcanza | Baja |
| Al borrar una empresa de pruebas sus archivos quedaron en el almacenamiento; sin investigar | Por valorar |
| El borrado diario real no se disparó en el E2E, solo en integración | Baja |
| `packages/storage` no tiene pruebas propias | Baja |

Publicación (G6.5 GO en `08165429`; en el estable con `9b32065f`, v0.2.2, desde el 2026-12-31):

| Commit | Corrida de CI | Resultado |
|---|---|---|
| `cf974542` | 52892701075 | Rojo: `MigrationPurgeNotice.spec.tsx` devolvía un mock nuevo en cada llamada y lo detuvo la guarda de mocks estables. Corregido en `9b328ddc` |
| `9b328ddc` | 52898583277 | Rojo: `portal-importacion-uisp-live` en R4.1 parte 1/3. Causa deducida del código y la captura, no reproducida en CI: la ficha del lote leía a la vez el informe y las equivalencias pendientes, y podía decir que no faltaba ninguna. Defecto anterior a esta entrega. Corregido leyendo los pendientes después del informe, con prueba unitaria del orden |
| `3c1d3e2e` | 52915054784 | Rojo ajeno a esta entrega: `portal-billing-flow` en R4.1 parte 3/3 consultaba la agenda de un corte ya pasado, y el día 31 el periodo recién generado quedaba fuera. Corregido en `08165429` |
| `08165429` | 52946146613 | Verde |
| `9b32065f` | 52951809959 | Verde en el segundo intento; es el commit instalado. En el estable, las dos rutas nuevas están mapeadas. Sin probar allí con sesión: aviso, aplazamiento y borrado manual |

`pnpm prepush` no corre las guardas estructurales del portal: antes de publicar cambios de pruebas del portal hay que pasar su suite completa.

## 7. Revertir un lote sin archivos (2026-12-31)

Revertir un lote purgado retira ya lo mismo que con archivos: la purga conserva un registro mínimo por titular creado o complementado, sin fecha final (usuario: «Sí, sin fecha fija»). Regla: ADR-110 D7 y D10 v1.7 y spec §3.4. Sin migración.

| Hallazgo de las revisiones | Resultado |
|---|---|
| Un tercero con autorización de datos hacía fallar la reversión entera (previo) | Corregido: se conserva el tercero |
| Revertir borraba un contacto del lote corregido a mano (previo) | Corregido: bloquea |
| Una edición simultánea de un dato completado se perdía (previo) | Corregido: bloqueo de fila |
| Revertir con un trámite de privacidad abierto | Bloquea con `PRIVACIDAD_EN_TRAMITE` |
| Revertir borraba facturas de un titular ya suprimido o de otro lote (previo) | Corregido: también esos titulares pasan por el bloqueo de privacidad |

| Comprobación | Resultado |
|---|---|
| Suites completas: shared · api · portal | 89 / 1185 · 814 / 12735 · 617 / 8826, 0 fallan |
| Integración Postgres de los módulos tocados | 31 suites / 580, 0 fallan |
| Omitidas por falta de Redis | Pasan con un Redis desechable |
| Omitida en el portal | 1, previa |
| Cobertura del portal | 86,47 % líneas, 80,73 % ramas |
| Seguridad · boundaries | GO · sin violaciones |
| E2E con API real (`-uisp-live` y `-usuarios-live`) | 5 de 5; CA-7 borra los archivos y después revierte desde el portal |
| G6.5 de `a107e066` | GO, corrida 52992912551 (23/23) |
| Estable | `a107e066` desde el 2026-12-31, sin migraciones, 21,8 s de corte, CA-11 93/93. Sin probar allí con sesión real |

| Deuda o riesgo | Gravedad |
|---|---|
| Si la purga automática coincide con una promoción en curso, el lote queda `PROMOVIDO` incompleto y sin conciliar; revertir sí retira lo creado (previo) | Baja |
| Una solicitud de privacidad radicada sin ficha asignada no bloquea la reversión | Baja |
| Una reversión simultánea con una supresión o una cortesía puede abortarse; no deja estado parcial y se reintenta | Baja |
| Volver a guardar un contacto con el mismo valor cuenta como edición y bloquea | Baja |
| Los lotes purgados con una versión anterior no conservan el registro. En el estable: 2 lotes, 0 purgados al 2026-12-31 | Baja |

## 8. No volver a crear a un titular suprimido (2026-12-31)

Volver a subir su ZIP ya no lo crea: se reconoce por la huella del documento que conserva su solicitud. Causa: el rechazo previo buscaba el `external_id`, que la supresión borra. Regla: ADR-110 D11 v1.8, ADR-094 §D7 v1.5 y spec §3.4 y CA-8. Sin migración. En el estable, al 2026-12-31: 0 suscriptores anonimizados y 0 solicitudes.

| Hallazgo de las revisiones | Resultado |
|---|---|
| Promover y suprimir a la vez podía abortar la supresión | Corregido: ambas toman la solicitud antes que el lote |
| La equivalencia `TITULAR` y las referencias en el informe del lote sobrevivían a la supresión (previo) | Corregido |
| El ZIP con un suprimido se podía aplazar | Corregido: `409 MIGRATION_BATCH_ERASURE_PENDING` |
| Rotar `PII_HASH_KEY` sin recalcular la huella apagaría el rechazo | Añadido al runbook de rotación |

| Comprobación | Resultado |
|---|---|
| Suites completas: shared · api · portal | 89 / 1185 · 817 / 12752 · 617 / 8830, 0 fallan |
| Integración Postgres de los módulos tocados | 84 suites / 1144, 0 fallan; las omitidas pasan con Redis desechable |
| Concurrencia con conexiones reales | Supresión y promoción cruzadas, sin interbloqueo ni recreación |
| Seguridad · boundaries · pruebas ajustadas | GO en segunda pasada · sin violaciones · sin regresiones |
| E2E con API real: importación y supresión (4 specs) | 13 de 13 en `0d6ae9b3` |
| CI de `0d6ae9b3` (53018838105) | Rojo ajeno a esta entrega: `useOfferActivation.spec.ts` dependía del plazo de `waitFor`. Corregido en el commit siguiente |
| G6.5 en `442f1cb7` | GO: CI 53022848991 (23/23) y smoke 53022848919 |
| Estable | `442f1cb7` desde el 2026-12-31 14:28, corte de unos 20 s, CA-11 93/93, sin migraciones |
| Sin verificar | Recorrido en navegador de este caso, y el caso con datos en el estable |

| Deuda o riesgo aceptado | Gravedad |
|---|---|
| No detecta: solicitud de un representante, prospecto anonimizado sin solicitud, solicitud minimizada o cliente sin documento en UISP | Por dictamen |
| Mismo número con otro tipo de documento se rechaza; la salida es el alta manual | Baja |
| Quien importa clientes puede deducir del motivo que la persona pidió la supresión | Baja |
| Revertir y suprimir a la vez puede abortar una de las dos; sin estado parcial, se repite (previo) | Baja |
| Un lote simulado mientras se confirma la supresión conserva datos cifrados hasta promover o purgar, y la referencia del pendiente queda en `counts` (previo) | Baja |
| Un titular sin ficha que solo está en un lote simulado no limpia sus intermedias al suprimir; al promover se rechaza (previo) | Baja |
