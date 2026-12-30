# Spec — Privacidad · Datos vencidos (decisión por caso)

**Versión:** 1.0  
**Fecha:** 2026-12-30  
**Estado:** Congelada para implementar (AI-EM-ARCH, 2026-12-30)  
**Autor:** AI-PROD-UX  
**Alcance:** entrega 2 de «que decida una persona»: lista y acción por caso. Sin migración, sin permiso nuevo, sin acción por lote y sin «Conservar».

**Fuentes:** [spec H-EXP v1.2](2026-11-07-privacy-h-exp-retencion-spec.md), [ADR-094](../adrs/ADR-094-Frontera-Privacidad-Modulith.md) enmienda 1.4, [ADR-104](../adrs/ADR-104-Encargado-Plataforma-Reloj-PQR.md) enmienda 1.2, [UX fase 1](2026-10-14-privacy-fase-1-ux-spec.md) y el diseño aprobado por el dueño el 2026-12-29. Los puntos **RD-n** se resolvieron en §8.

## 1. Ubicación y acceso

- Pestaña **Datos vencidos** en `/dashboard/privacy`, después de «Solicitudes». Estado en la URL: `?view=expired&section=pending|review&type=&page=`.
- La ve quien tiene `privacy.read` (hoy sin `privacy.manage` solo se muestran «Solicitudes» y «Textos legales»; se agrega esta). La acción exige `privacy.manage`.
- Sin `privacy.read` rige el aviso actual «No tienes acceso a privacidad».

## 2. Pantalla

Orden vertical: encabezado del panel, avisos (§2.3), secciones, filtro, lista, paginación. Se compone con lo existente: `Tabs`, `Panel`, `SegmentedControl`, `Select`, `Table`, `TablePager`, `Badge`, `Button`, `Alert`, `EmptyState`, `SkeletonBlock`, `Dialog`, `RadioCardGroup`, `Checkbox`, `Toast`. No hay tokens ni primitives nuevos. No lleva tarjetas de métricas: los dos conteos van en las secciones.

### 2.1 Secciones, filtro y orden

| Sección | Estados del registro | Orden fijo |
| --- | --- | --- |
| Por decidir (n) | `PENDING` | `eligible_on` ascendente, luego `id` |
| En revisión (n) | `ATTENTION_REQUIRED`, `FAILED` | `started_at` ascendente, luego `id` |

`COMPLETE` no se lista. Único filtro: **Tipo** (todos, titular, oportunidad, solicitud). Cambiar sección o filtro vuelve a la página 1. Paginación de 20 con `TablePager`. Sin selección múltiple.

### 2.2 Columnas

| Columna | Por decidir | En revisión | Contenido |
| --- | --- | --- | --- |
| Tipo | sí | sí | Titular, Oportunidad descartada o Solicitud cerrada |
| Referencia | sí | sí | Primeros 8 caracteres del identificador, nunca nombre ni documento |
| Plazo cumplido al | sí | no | `eligibleOn`. No se rotula «venció el»: un titular sin reloj de contrato ni fiscal guarda la fecha de la revisión |
| En la lista desde | no | sí | `listedAt` |
| Motivo de revisión | no | sí | Etiqueta del §5.2; con `FAILED`, además el distintivo «Intento fallido» |
| Acciones | sí | sí | «Abrir …»; con `privacy.manage`, el botón de acción en `PENDING` y «Reintentar» en `FAILED`. `ATTENTION_REQUIRED` no tiene acción: primero se corrige el dato |

En una solicitud con traslado sin clasificar, el distintivo «Traslado sin clasificar» acompaña al tipo.

**Enlaces:** solicitud → `/dashboard/privacy?requestId={id}` (lateral existente); oportunidad → `/dashboard/crm/expedientes/{id}`; titular → ficha del suscriptor `/dashboard/crm/subscribers/{subscriberId}` si existe y, si no, su solicitud de supresión. Si la persona no tiene acceso a la pantalla de destino, se enlaza la solicitud o no se muestra enlace.

En pantallas angostas la tabla sigue el patrón `max-md:sr-only` de `AssuranceTicketsTable` (filas apiladas con rótulo). Objetivos de 44 px.

### 2.3 Estados y avisos

| Estado | Comportamiento |
| --- | --- |
| Carga | `SkeletonBlock` con forma de 5 filas, `role="status"`. Al recargar, se conservan las filas con `aria-busy` |
| Vacío sin filtros | Uno por sección (§5.1) |
| Vacío por filtro | «No hay casos de este tipo» y «Quitar filtro» |
| Error de carga | `Alert error` con «Reintentar» |
| Solo lectura | `Alert primary` sobre la lista; sin botones de acción |
| Última revisión | Línea bajo el título: fecha y hora de la última revisión diaria |
| Revisión en curso | `Alert primary`; los botones de acción quedan deshabilitados con ese texto como descripción accesible; «Actualizar» recarga |
| Revisión fallida | `Alert warning`: la lista puede estar desactualizada. Las acciones siguen: cada una vuelve a comprobar |
| Sin registro de revisión | Línea «No hay registro reciente de la revisión diaria» (**RD-1**) |
| Traslados sin clasificar (n > 0) | `Alert warning` con el conteo y «Ver solicitudes», que filtra por tipo solicitud |

## 3. Diálogo de un solo caso

`Dialog` con `role="alertdialog"`, compuesto como los diálogos de Privacidad (el `ConfirmDialog` solo admite motivo en texto libre). Contiene, en orden: título, consecuencia, «No se puede deshacer», motivo, casilla de confirmación, error, «Cancelar» y el botón destructivo.

### 3.1 Efecto por tipo (comprobado en el código)

| Tipo | Qué hace hoy el motor | Diferencia visible |
| --- | --- | --- |
| Titular | `processTitular`: anonimiza la ficha y los registros que alcanza su documento, y cierra la marca de datos restringidos | Alcance: toda la persona |
| Oportunidad | Solo el expediente indicado y lo que cuelga de él; no amplía por documento ni toca otra ficha | Alcance: esa oportunidad |
| Solicitud | `processSolicitud`: quita nombre, documento, contacto, vínculo a la evidencia de identidad, respuesta, vínculo al titular y contratos, notas de tareas y motivos libres. Conserva fechas, estado y motivos codificados | No es anonimizar a la persona: no toca su ficha. El archivo de evidencia no se borra físicamente (fase 2 de H-EXP): el texto no lo afirma |

### 3.2 Motivo (obligatorio, lista cerrada, sin texto libre)

| Código | Etiqueta | Tipos | Por qué existe |
| --- | --- | --- | --- |
| `RETENTION_PERIOD_ENDED` | Se cumplió el plazo y no hay otra razón para conservarlos | los tres | Es la causa de que el caso esté en la lista (ADR-094 §D7) |
| `DEFERRED_ERASURE` | Completa una eliminación que se había aplazado | solo titular | El titular está en la lista porque se le negó eliminar mientras había un deber |

Ningún documento vigente exige texto libre; no se ofrece, para que no entren datos personales en la auditoría. Sin opción preseleccionada, aunque haya una sola.

### 3.3 Foco, teclado y envío

- Foco inicial en «Cancelar». Orden: motivo, casilla, Cancelar, confirmar. Flechas dentro del grupo de motivos, Espacio en la casilla, Escape cancela, el velo no cierra.
- El botón destructivo no se deshabilita por campos faltantes: al activarlo se muestra el error junto al campo y se le lleva el foco.
- Enviando: `busy`, «Anonimizando…» o «Eliminando…», segundo envío ignorado, Escape inactivo.
- Éxito: se cierra, `Toast`, se recarga la página actual (si queda vacía, la anterior) y el foco va a la fila siguiente o al título de la sección.
- Cancelar devuelve el foco al botón que abrió.

### 3.4 Errores

Con 404 o 409 el diálogo reemplaza el formulario por el mensaje del §4.3 y un único botón «Entendido» (foco ahí, mensaje en `role="alert"`); la lista ya está recargada. Con `RETENTION_CASE_IN_USE`, `RETENTION_REVIEW_RUNNING` o error de red se conserva lo diligenciado y se puede reintentar.

## 4. Contrato

Controlador `@Controller('privacy/retention-expiry')`, mismo prefijo, guards (`JwtAuthGuard`, `AudienceGuard`, `PermissionsGuard`), `@TenantAudience()` y envoltura `{ data }` que `privacy/retention-policies`. Esquemas Zod en `packages/shared`; OpenAPI actualizado.

### 4.1 `GET /privacy/retention-expiry` — `privacy.read`

Consulta: `section` (`pending` por defecto, `review`), `type` (`TITULAR`, `PROSPECT`, `REQUEST`, opcional), `page` (≥1), `limit` (1 a 50, por defecto 20).

| Campo de `data.items[]` | Tipo | Origen |
| --- | --- | --- |
| `id` | uuid | registro |
| `type` | `TITULAR` \| `PROSPECT` \| `REQUEST` | `tipo`; `TITULAR` con `request_id` nulo es `PROSPECT` |
| `targetId` | uuid | `target_id` |
| `requestId` | uuid \| null | `request_id`; en `REQUEST`, igual a `targetId` |
| `subscriberId` | uuid \| null | solo titular, por el puerto de lectura de CRM (**RD-4**) |
| `eligibleOn` | `YYYY-MM-DD` | `eligible_on` |
| `listedAt` | fecha y hora ISO | `started_at` |
| `status` | `PENDING` \| `ATTENTION_REQUIRED` \| `FAILED` | `estado` |
| `reviewReason` | código del §5.2 \| null | `reason_code` |
| `transferUnclassified` | boolean | solicitud con destino de traslado sin clasificar |

`data` incluye además `page`, `limit`, `total`, `counts: { pending, review, unclassifiedTransfers }` (sin filtro de tipo) y `dailyReview: { state: 'IDLE'|'RUNNING'|'FAILED'|'UNKNOWN', lastRunAt: string|null }` (**RD-1**). La respuesta no lleva nombres, documentos, contacto ni texto libre.

Errores: 400 (consulta inválida), 401, 403.

### 4.2 `POST /privacy/retention-expiry/:id/anonymize` — `privacy.manage`

Cuerpo estricto: `{ "reason": "RETENTION_PERIOD_ENDED" | "DEFERRED_ERASURE", "confirm": true }`. `:id` con `ParseUUIDPipe`. Respuesta 200: `{ data: { id, status: 'COMPLETE', transferClassificationPending: boolean } }`.

Reglas:

1. Entrada propia por caso. No usa `runTenantBatch` con `apply`.
2. Misma exclusión por empresa que la tarea diaria, sin esperar (`pg_try_advisory_xact_lock`), plazos bloqueados y `lock_timeout` corto.
3. Solo admite filas `PENDING` o `FAILED`, leídas con bloqueo.
4. Revalida con los registros tomados. Titular: `processTitular`. Oportunidad: la secuencia de `expireProspects` (tomar, volver a decidir, anonimizar), no `anonymizeProspect` solo. Solicitud: `processSolicitud` más estado terminal y plazo cumplido con la fila tomada.
5. Los errores se responden **después** de confirmar la transacción que actualiza el registro: lanzar dentro la revertiría. Los cambios de datos del intento sí se revierten (`SAVEPOINT`).
6. `processSolicitud` devuelve un motivo tras minimizar un traslado sin clasificar: es éxito con `transferClassificationPending: true`, no error.
7. Auditoría en la misma transacción: actor, `RetentionExpiryRun`, identificador interno, operación, código de motivo, resultado y filas cambiadas. Sin datos personales. Sin puerto de auditoría o si falla, no se ejecuta. Una sola entrada (sin la automática). Los intentos rechazados también se auditan con su código.
8. Un intento fallido queda `FAILED` con su `reason_code`, y la tarea diaria no modifica filas `FAILED` (solo las retira si el caso deja de aplicar). Cambio de código, sin migración.
9. Los archivos adjuntos se borran en un solo paso, el último antes de confirmar: después de los datos, la comprobación de residuos, el registro y la constancia. Rige también al resolver una solicitud. Si algo falla antes, no se borra ninguno; si falla el borrado, se revierte lo demás. **Límite aceptado:** un archivo borrado no se recupera si después falla la confirmación o el borrado de otro archivo.

### 4.3 Errores del `POST`

| HTTP | `code` | Efecto en el registro | Texto visible |
| --- | --- | --- | --- |
| 400 | `RETENTION_REASON_NOT_ALLOWED` | ninguno | Ese motivo no aplica a este caso. Elige otro. |
| 400 | validación | ninguno | Revisa el motivo y la confirmación. |
| 403 | permiso | ninguno | No tienes permiso para realizar esta acción. |
| 404 | `RETENTION_CASE_NOT_FOUND` | ninguno | Este caso ya no está en la lista. No se cambió ningún dato. |
| 409 | `RETENTION_ALREADY_DONE` | ninguno | Otra persona ya resolvió este caso. |
| 409 | `RETENTION_DUTY_APPEARED` | se retira | Ahora hay un deber de conservación vigente. No se borró nada. El caso salió de la lista. |
| 409 | `RETENTION_NOT_DUE` | se retira | El caso cambió y ya no cumple el plazo. No se borró nada. |
| 409 | `RETENTION_REVIEW_REQUIRED` | `FAILED` con motivo | Apareció una duda. No se borró nada. El caso pasó a «En revisión»: {etiqueta del motivo}. |
| 409 | `RETENTION_CASE_IN_USE` | ninguno | Otra persona está usando estos registros. Inténtalo en unos minutos. |
| 409 | `RETENTION_REVIEW_RUNNING` | ninguno | La revisión diaria está en ejecución. Inténtalo en unos minutos. |
| 500 | `RETENTION_ATTEMPT_FAILED` | `FAILED` con motivo | No se completó la operación y el caso quedó en «En revisión». Es posible que algún archivo adjunto ya se haya eliminado. Vuelve a intentarlo. |
| 503 | `RETENTION_AUDIT_UNAVAILABLE` | ninguno | No fue posible dejar constancia de la acción, así que no se ejecutó. |

«Deber» son `OPEN_CONTRACT` y los tres `*_RETENTION`. «No cumple el plazo» cubre `REQUEST_CHANGED`, `MARK_NOT_ACTIVE`, solicitud reabierta, plazo ampliado y oportunidad reactivada.

## 5. Textos

### 5.1 Pantalla y diálogo

| Lugar | Texto |
| --- | --- |
| Pestaña y título del panel | Datos vencidos |
| Descripción | Estos datos cumplieron su plazo de conservación. Nada se borra hasta que una persona lo decida. |
| Secciones | Por decidir (n) · En revisión (n) |
| Filtro | Tipo: Todos los tipos · Titulares · Oportunidades · Solicitudes |
| Columnas | Tipo · Referencia · Plazo cumplido al · En la lista desde · Motivo de revisión · Acciones |
| Tipos en fila | Titular · Oportunidad descartada · Solicitud cerrada |
| Distintivos | Intento fallido · Traslado sin clasificar |
| Enlaces | Abrir ficha · Abrir oportunidad · Abrir solicitud |
| Botones de fila | Anonimizar (titular y oportunidad) · Eliminar datos (solicitud) · Reintentar |
| Vacío «Por decidir» | No hay datos por decidir. Cuando un plazo se cumpla, el caso aparecerá aquí después de la revisión diaria. |
| Vacío «En revisión» | No hay casos en revisión. |
| Vacío filtrado | No hay casos de este tipo · Quitar filtro |
| Error de carga | No fue posible cargar los datos vencidos · Reintentar |
| Solo lectura | Puedes consultar los casos. Para decidirlos se necesita el permiso de gestión de privacidad. |
| Revisión | Última revisión diaria: {fecha y hora} · No hay registro reciente de la revisión diaria |
| En curso | La revisión diaria está en ejecución. Podrás decidir cuando termine. · Actualizar |
| Fallida | La última revisión diaria no terminó. La lista puede estar desactualizada. |
| Traslados | n solicitudes tienen un traslado sin clasificar. Al eliminar sus datos, el destino se conserva y se crea una tarea para clasificarlo. · Ver solicitudes |
| Título, titular | ¿Anonimizar este titular? |
| Consecuencia, titular | Se eliminarán los datos que identifican a esta persona en su ficha y en los registros relacionados. |
| Título, oportunidad | ¿Anonimizar esta oportunidad? |
| Consecuencia, oportunidad | Se eliminarán los datos personales de esta oportunidad y de sus registros. No cambia otras fichas. |
| Título, solicitud | ¿Eliminar los datos personales de esta solicitud? |
| Consecuencia, solicitud | Se quitarán los datos de quien solicitó, la respuesta y los textos libres. Se conservan las fechas, el estado y el recorrido. No cambia la ficha de la persona. |
| Traslado en diálogo | El destino del traslado no está clasificado: se conservará y se creará una tarea para clasificarlo. |
| Advertencia | No se puede deshacer. |
| Motivo | Motivo · error: Elige un motivo. |
| Casilla | Entiendo que no se puede deshacer · error: Confirma que entiendes que no se puede deshacer. |
| Botones | Cancelar · Anonimizar titular · Anonimizar oportunidad · Eliminar datos · Entendido |
| Éxito | Titular anonimizado · Oportunidad anonimizada · Datos de la solicitud eliminados |
| Éxito con traslado | Datos eliminados. Falta clasificar el destino del traslado. |
| Detalle de una solicitud sin datos de quien solicitó (con permiso de verlos) | Los datos personales de esta solicitud se eliminaron. |

### 5.2 Motivos de revisión

Archivo: `apps/api/src/modules/privacy/retention/retention-expiry.service.ts`. Un código sin etiqueta muestra «Motivo por identificar» y rompe la prueba de cobertura (CA-05).

| Código | Línea | Texto visible |
| --- | --- | --- |
| `OPEN_CONTRACT` | 66 | Tiene un contrato abierto |
| `CONTRACT_RETENTION` | 67 | El contrato aún está en plazo de conservación |
| `FISCAL_RETENTION` | 68 | Hay documentos contables en plazo de conservación |
| `PQR_RETENTION` | 69 | Tiene una PQR pendiente o en plazo de conservación |
| `PROSPECT_UNRECONCILED` | 70 | La oportunidad no tiene una fecha de descarte verificable |
| `REQUEST_ACTIVE_HOLD` | 71 | Hay otra solicitud o una tarea sin cerrar |
| `REQUEST_CHANGED` | 72 | La solicitud cambió desde la revisión |
| `MARK_NOT_ACTIVE` | 73 | Los datos ya no están restringidos |
| `MISSING_REQUEST_CLOSURE` | 74 | La solicitud no tiene fecha de cierre |
| `MISSING_POLICY` | 75 | Falta definir un periodo de conservación |
| `PORT_UNAVAILABLE` | 76 | No se pudo consultar otra parte del sistema |
| `UNRECONCILED_SCOPE` | 77 | No se pudo confirmar que todos los datos sean de la misma persona |
| `ACTIVE_ACCOUNT` | 78 | La persona tiene una cuenta de usuario activa |
| `SUPPLIER_LINKED` | 79 | La persona también es proveedor |
| `TOO_MANY_CANDIDATES` | 80 | Hay demasiadas oportunidades relacionadas |
| `PARTICIPANT_ERROR` | 81 | Ocurrió un error al revisar el caso |
| `RESIDUAL_MISMATCH` | 82 | La comprobación encontró datos sin eliminar; no se aplicaron cambios |
| `CLASSIFICATION_INVALID` | 83 | La clasificación del traslado no es válida |
| `SCHEMA_INCOMPATIBLE` | 84 | Hay una actualización del sistema pendiente |
| `CONTRACT_UNRECONCILED` | 85 | Un contrato terminado no tiene fecha de terminación válida |
| `FISCAL_UNRECONCILED` | 86 | Un documento contable no tiene fecha de emisión válida |

## 6. Accesibilidad

WCAG 2.2 AA: estado y motivo siempre en texto (no solo color); tabla con encabezados y nombre accesible; cada botón de fila incluye tipo y referencia en su nombre accesible («Anonimizar titular 1a2b3c4d»); conteos y resultado anunciados con `role="status"`; texto secundario con las clases de contraste ya usadas en `PrivacyWorkspace`, en claro y oscuro.

## 7. Criterios de aceptación

U = unitaria, I = integración con Postgres, E = E2E (`e2e/tests/portal-privacy.spec.ts`, con respuestas simuladas).

| CA | Criterio | Nivel |
| --- | --- | --- |
| 01 | `GET` pagina, filtra y ordena según §2.1, excluye `COMPLETE`, separa oportunidad de titular y sus conteos coinciden | I |
| 02 | La respuesta de `GET` contiene solo los campos del §4.1; ninguno personal ni de texto libre | I |
| 03 | `GET` exige `privacy.read` y `POST` `privacy.manage`; audiencia de empresa; un caso de otra empresa responde 404 | I |
| 04 | La pestaña muestra ambas secciones, columnas y enlaces; sección, tipo y página persisten en la URL | U, E |
| 05 | Los 21 códigos de `RETENTION_EXPIRY_REASONS` tienen etiqueta | U |
| 06 | Carga, los dos vacíos, vacío filtrado, error, solo lectura, en curso, fallida, sin registro y traslados se ven con su texto | U |
| 07 | Sin motivo o sin casilla no se envía; foco, teclado, Escape y retorno del foco cumplen §3.3 | U, E |
| 08 | Cada tipo muestra su consecuencia y el motivo aplazado solo aparece en titular; el servidor rechaza lo mismo | U, I |
| 09 | Confirmar un caso cambia solo ese caso: los demás vencidos quedan intactos | I |
| 10 | Deber aparecido (contrato, fiscal, PQR) da 409, no cambia datos personales y retira la fila; duda da 409 y la deja `FAILED` con motivo | I, E |
| 11 | Solicitud reabierta, plazo ampliado u oportunidad reactivada entre la lista y la confirmación dan 409 sin borrar | I |
| 12 | Dos confirmaciones simultáneas, fila tomada o tarea diaria en curso: un solo efecto y 409 en la otra, sin esperar | I |
| 13 | La auditoría tiene actor, caso, motivo y resultado sin datos personales; si falla, no cambia nada | I |
| 14 | Una fila `FAILED` sigue igual tras la tarea diaria y se puede reintentar; si el caso deja de aplicar, se retira | I |
| 15 | Traslado sin clasificar: se avisa antes, el éxito es 200, se conserva el destino y se crea la tarea | I, E |
| 16 | La duda por número ilegible también deja en revisión a la oportunidad cuando la PQR es de otra oportunidad de esa persona | I |
| 17 | `--verify-only` informa la última clasificación y cuenta aparte lo que no se pudo evaluar por estar en uso | I |
| 18 | Suscriptor identificado con cédula, sin ficha ni contrato (hoy probado solo con NIT): con una PQR vigente la oportunidad se conserva; sin ningún deber, vence | I |
| 19 | El recorrido listar → confirmar → éxito funciona con teclado y la fila desaparece | E |
| 20 | Oportunidad: la confirmación no modifica fichas ni suscriptores ajenos a ese expediente | I |

## 8. Decisiones técnicas y límites

AI-EM-ARCH adoptó las cuatro opciones siguientes: ninguna cambia lo aprobado por el dueño ni pide migración, permiso o enmienda.

| RD | Asunto | Opción adoptada |
| --- | --- | --- |
| 1 | El registro no guarda corridas: `completed_at` no existe en `PENDING` y no hay estado «en ejecución» | Leer de la cola el trabajo diario de la empresa. Es de mejor esfuerzo (la cola retiene pocos completados) y por eso existe `UNKNOWN`. Guardar un historial fiable pide migración |
| 2 | La tarea diaria hoy reescribe las filas fallidas | §4.2, regla 8. La fila no distingue un fallo de un intento humano de uno de la tarea; quién lo intentó queda en la auditoría |
| 3 | El aviso diario no cuenta los casos por decidir | No incluido. Sumarlo es solo código, pero amplía el alcance |
| 4 | El registro guarda la ficha del titular, no la del suscriptor | Resolver `subscriberId` por puerto de lectura; si no hay suscriptor, se enlaza la solicitud |

Fuera de la pantalla: bloqueados sin solicitud utilizable no tienen fila en el registro (siguen en `--verify-only`); las «Supresiones por revisar» siguen en «Solicitudes».

**Riesgo vigente:** sin decisión los datos se conservan más allá del plazo (ADR-094 enmienda 1.4, pendiente de dictamen). La pantalla no fija ni muestra un plazo para decidir.
