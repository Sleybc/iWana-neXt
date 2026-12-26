# Spec — MOD05 Cierre de oportunidad coherente con la instalación y el suscriptor

**Versión:** 1.0
**Estado:** Aprobado (G0) por el dueño en sesión el 2026-12-21, con las recomendaciones P1 a P5
**Fecha:** 2026-12-21 · **Última actualización:** 2026-12-22
**Emisor:** AI-EM-ARCH (modo Product Architect)
**Módulos:** MOD05 CRM (dueño) · MOD13 aprovisionamiento (bandeja y estado comercial) · WFM y MOD11 (solo lectura y señales existentes)
**ADR:** [ADR-027](../adrs/ADR-027-Conversion-Expediente-Subscriber-Two-Stage.md) (enmienda del 2026-12-21, aprobada por el dueño) · [ADR-098](../adrs/ADR-098-IPAM-y-Aprovisionamiento-Certificado-MOD13.md) D7 · [ADR-114](../adrs/ADR-114-Uso-por-Empresa-en-la-Consola-de-Plataforma.md) (cupo; no cambia) · [ADR-077](../adrs/ADR-077-Ciclo-Vida-Visita-No-Realizada.md) (visita no realizada; no cambia)
**Plan:** [2026-12-21-mod05-cierre-de-oportunidad](../plans/2026-12-21-mod05-cierre-de-oportunidad.md)

---

## 1. Problema

Caso real del 2026-12-21 en el estable: una oportunidad quedó en «Cliente activo» con su suscriptor todavía en prospecto, la orden de trabajo sin ejecutar y un aviso genérico de «conversión pendiente». El suscriptor no aparecía en Suscriptores y los datos fiscales que faltaban no se podían llenar desde ninguna pantalla alcanzable.

La corrección `82e1f29c` cerró lo urgente: el cierre manual rechaza datos fiscales incompletos y el aviso enlaza al suscriptor. Esta spec cierra las causas de fondo.

## 2. Hechos verificados (2026-12-21, `main` en `82e1f29c`)

| # | Hecho | Fuente |
| --- | --- | --- |
| H1 | El suscriptor nace como prospecto al pasar a «Listo para instalación»; la oportunidad no tiene campos de responsabilidad de IVA, RUT ni representante legal | `subscriber-creation.service.ts:60`, `:267` |
| H2 | Lista, búsqueda, conteos y cupo de Suscriptores excluyen al prospecto sin servicio activado | `packages/database/src/crm/listed-subscribers.ts:14-21` |
| H3 | El enlace «Ir al suscriptor» solo aparece desde «Instalación agendada» y lo reemplaza el aviso de fallo | `ExpedienteConversionBanner.tsx:14` |
| H4 | No hay matriz de transiciones: cualquier etapa destino es válida si cumple sus campos; retroceder está permitido | `status-transition.service.ts:63-80` |
| H5 | El paso a «Instalación agendada» lo dispara el portal al guardar la visita, no la API | `scheduling-expediente-sync.ts:72` |
| H6 | El cierre manual a «Cliente activo» no mira la instalación: exige secciones al 100 %, contacto y, desde `82e1f29c`, datos fiscales | `status-transition.service.ts:156`; `expediente.service.ts:1218-1236` |
| H7 | El cierre automático cierra la oportunidad aunque falten datos fiscales y luego registra el bloqueo | `service-provisioning-activation.listener.ts:48-100` |
| H8 | No hay reintento al completar datos fiscales o contacto; el reintento manual no actualiza el estado comercial del aprovisionamiento | `subscribers.service.ts:1300-1321`; `expediente.service.ts:1456-1508` |
| H9 | «Activación comercial pendiente» se ve en la ficha del suscriptor y del contrato, no en la bandeja de aprovisionamiento | `SubscriberTechnicalServiceSection.tsx:121`; `network.dtos.ts:261-275` |
| H10 | Activar al suscriptor desde su ficha no resuelve el fallo registrado en la oportunidad | sin referencias a `crm_conversion_failures` en `crm/subscribers` |
| H11 | WFM no emite señales; la orden de WFM nunca pasa sola a hecha. La señal durable de cierre, cancelación o no realización es el outbox de la orden de ejecución de MOD11 | `work-orders.service.ts:231-272`; `execution-orders.service.ts:1919`, `:2681` |
| H12 | Al descartar solo se cancela el prospecto: el contrato en borrador, la visita, la orden y la reserva de red quedan vivos | `subscriber-cancellation.listener.ts:12-26` |
| H13 | No existe un puerto para que otro módulo cree tareas, ni responsable por rol | `tasks.module.ts:128-134` |
| H14 | CRM no lee el estado real de la orden: su puerto es un stub sin registrar. WFM exporta un puerto de lectura que nadie consume | `stub-work-order-reference.adapter.ts:8-12`; `wfm-work-order-read.port.ts:4-26` |

## 3. Conflicto entre artefactos

ADR-027 dice en su decisión que la transición «no se revierte» si falla la activación, y en su enmienda de 2026-10-22 que «no se fuerza». ADR-098 D7 solo exige dejar visible el pendiente. El código siguió la lectura laxa (H7). Se resuelve con la enmienda de ADR-027 del 2026-12-21, aprobada por el dueño ese día (P5).

## 4. Regla de fondo

**Una oportunidad solo queda en «Cliente activo» cuando su suscriptor queda activo.** Si algo lo impide, la oportunidad permanece en «Instalación agendada», el pendiente se muestra donde se resuelve y el cierre ocurre solo al resolverlo.

## 5. Requisitos

### R1. Cierre automático sin cierres a medias

- Con el servicio aprovisionado, CRM comprueba contacto y datos fiscales **antes** de mover la oportunidad. Si falta algo, registra «activación comercial pendiente» con su causa y la oportunidad no cambia de etapa.
- El servicio de red queda activo igual (ADR-098 D7 no cambia).

### R2. Reintento al completar los datos

- Al guardar datos fiscales o de contacto de un suscriptor con activación pendiente, el sistema reintenta: activa al suscriptor, cierra la oportunidad y marca el estado comercial como hecho.
- Cubre también las oportunidades que ya quedaron cerradas con el suscriptor en prospecto (caso del 2026-12-21).
- Cuando el suscriptor queda activo por cualquier vía, el fallo de conversión pendiente de su oportunidad se resuelve.

### R3. Cierre manual como excepción

- El paso manual a «Cliente activo» exige un permiso propio y un motivo, y queda en auditoría. Es para ventas sin instalación física o para regularizar.
- Mantiene las guardas de contacto y datos fiscales.

### R4. El prospecto se puede alcanzar

- Desde «Listo para instalación», la oportunidad muestra el acceso a su suscriptor y los datos que faltan para activarlo, sin bloquear el avance.
- Suscriptores tiene una bandeja «Por activar» con los prospectos que tienen una oportunidad en instalación o un pendiente de activación. No cuentan para el cupo de uso (ADR-114 no cambia).
- La bandeja de aprovisionamiento muestra «Activación comercial pendiente» con su causa, como exige ADR-027. Es una cola propia (`COMMERCIAL_PENDING`): las demás excluyen los servicios ya activados.
- «Por activar» lista solo suscriptores en prospecto. Uno ya activo con un pendiente comercial se ve en la lista general y en la cola de red, no en esta bandeja (decisión de AI-EM-ARCH, 2026-12-21).

### R5. Avisos en el lugar correcto

- En una oportunidad cuya causa pendiente vive en el suscriptor, el aviso es informativo y lleva a la ficha; el aviso de error con reintento queda para fallos de la propia conversión.

### R6. Instalación que no se logra

- Si la visita de instalación queda cancelada o no realizada, la oportunidad vuelve a «Listo para instalación» con la causa en su historial y visible en el detalle. Reagendar la devuelve a «Instalación agendada».
- El paso a «Instalación agendada» y su regreso los decide la API a partir de la señal de MOD11, no el portal. El portal queda solo como segundo disparador al agendar (plan, adenda 2026-12-22).
- No se puede descartar una oportunidad con una visita de instalación vigente: primero se cancela la visita en Programación.
- Al descartar, el contrato en borrador del prospecto se anula.

## 5-bis. Flujo y textos de la ola 1

_Enmienda del 2026-12-22: la cabecera y «Vista general» de la ficha las rige [2026-12-22-mod05-ficha-oportunidad-vista-general](2026-12-22-mod05-ficha-oportunidad-vista-general.md); su §10 lista las filas de esta sección que quedan sustituidas._

_Enmienda 1U (prod-ux, 2026-12-21) a R3, R4 (primer punto) y R5. Aprobada por el orquestador; la consumió 1B. Solo flujo, estados y textos: la maqueta usa las primitives y los tokens que ya existen (`Alert`, `Panel`, `Dialog`, `Select`; contrato DS §3.4 y §3.16)._

### 5-bis.1 Una sola pieza: el aviso del suscriptor

El aviso informativo y el acceso al suscriptor son **la misma pieza**. Reemplaza el aviso «ya fue convertida» de `ExpedienteConversionBanner` y ocupa su lugar, sobre «Datos del caso». No hay tarjeta aparte ni se repite en una pestaña.

- **Cuándo se ve:** oportunidad en «Listo para instalación», «Instalación agendada» o «Cliente activo» (la última, solo si el suscriptor sigue sin activar o ya está activo). En las demás etapas no hay aviso.
- **Qué falta lo lista el suscriptor.** El dato llega en el resumen del suscriptor del detalle: faltantes fiscales (`SubscriberFiscalMissingField`) y si falta contacto. Lo define sr-backend en 1A; la pantalla no calcula completitud.
- **Elementos de la lista:** una fila por faltante, con el rótulo de `FISCAL_MISSING_FIELD_LABELS`, el patrón de enlace vigente («{rótulo} — ficha del suscriptor, pestaña {Tributario|Datos}») y el destino de `FISCAL_MISSING_FIELD_TABS`. El contacto es una fila más: «Teléfono o correo de contacto — ficha del suscriptor, pestaña Datos».
- **No bloquea:** ninguna fila ni el botón impide cambiar de etapa.

| # | Estado | Tono y lectura | Texto exacto | Destino |
| --- | --- | --- | --- | --- |
| E1 | Etapa anterior a «Listo para instalación», o «Descartado» | Sin aviso | — | — |
| E2 | Suscriptor en prospecto, con pendientes, y la oportunidad no está cerrada | `primary` (informativo), `live="off"` | Título: «El suscriptor aún no está activo». Cuerpo: «Se activa solo cuando termina la instalación. Para que no se detenga, completa estos datos en su ficha:» + lista | Cada fila: ficha `?tab=tributario` o `?tab=datos`. Botón «Ir al suscriptor»: ficha sin pestaña |
| E3 | Suscriptor en prospecto, sin pendientes, oportunidad no cerrada | `primary`, `live="off"` | Título: «El suscriptor aún no está activo». Cuerpo: «No le falta ningún dato. Se activa solo cuando termina la instalación.» | Botón «Ir al suscriptor» |
| E4 | Oportunidad en «Cliente activo» con el suscriptor aún en prospecto (caso del 2026-12-21; R2) | `warning`, `role="status"` | Título: «La oportunidad está cerrada, pero el suscriptor sigue sin activar». Cuerpo con pendientes: «Completa estos datos en su ficha y se activará solo:» + lista. Sin pendientes: «Abre la ficha del suscriptor para revisarlo.» | Igual que E2 |
| E5 | Suscriptor activo, oportunidad en «Instalación agendada» o «Cliente activo» | `primary`, `live="off"` | Título: «Esta oportunidad ya fue convertida a suscriptor.» Cuerpo: «La operación posterior se gestiona desde Suscriptores.» (textos vigentes) | Botón «Ir al suscriptor» |
| E6 | Sin acceso a Suscriptores (`CRM_SUBSCRIBERS_READ`) | Mismo tono y título que E2, E3 o E4 | Igual, pero la lista va como texto, sin enlaces y sin botón; se agrega la línea «Pide a quien administra suscriptores que los complete.» (en E3 y E5 no se agrega) | Ninguno |
| E7 | Fallo propio de la conversión: autorización de datos, texto legal sin publicar, estrato o error inesperado | `error`, `role="alert"` (vigente) | Título y textos vigentes de `getExpedienteConversionFailureMessage` («Hay una conversión pendiente») | Botón «Reintentar conversión» con `CRM_EXPEDIENTES_RETRY_CONVERSION`; sin él, «Pide a un administrador que reintente la conversión.» (vigente) |
| E8 | Fallo cuya causa vive en el suscriptor (`causeInSubscriber` del detalle): datos fiscales o contacto (`SUBSCRIBER_FISCAL_DATA_INCOMPLETE`, `SUBSCRIBER_CONTACT_REQUIRED`), o error inesperado mientras el suscriptor tiene pendientes | Se trata como E2 o E4 | Los de E2 o E4; desaparece «Hay una conversión pendiente». Con pendientes no hay «Reintentar conversión» | Los de E2. Sin pendientes por completar, además «Reintentar conversión» (mismo permiso que E7) |

Reglas de decisión (R5):

1. Si hay un fallo propio (E7), se muestra solo el aviso de error. El reintento por datos lo hace el sistema al guardarlos (R2); el botón solo se ofrece en E8 cuando ya no queda nada por completar y la activación sigue pendiente.
1-bis. Si el detalle no informa los pendientes de un prospecto (`activationRequirements` ausente), el aviso no afirma que no falta nada: invita a revisar la ficha.
2. En cualquier otro caso con suscriptor en prospecto, E2 a E4 según el estado de la oportunidad y los pendientes.
3. Con el suscriptor activo, E5.
4. El estado del suscriptor se dice con los rótulos de `SUBSCRIBER_STATUS_META` («Prospecto», «Activo»). En el aviso se explica con palabras de arriba; no se muestra la insignia.

### 5-bis.2 Cierre excepcional a «Cliente activo» (R3, CA4)

**Quién la ve.** «Cliente activo» solo aparece en «Nuevo estado» para quien tiene el permiso nuevo de 1A (clave y categoría las define sr-backend). Rótulo visible propuesto en el editor de perfiles: «Cerrar oportunidades como cliente activo».

| Estado | Qué ve | Texto exacto |
| --- | --- | --- |
| Sin el permiso, oportunidad en «Listo para instalación» o «Instalación agendada» | La opción no está en «Nuevo estado». Bajo el campo, ayuda fija | «El cierre como cliente activo ocurre solo al terminar la instalación.» |
| Sin el permiso, otras etapas | Sin ayuda | — |
| Con el permiso | La opción «Cliente activo» está en la lista; sin ayuda adicional | — |

La etapa sugerida por defecto no puede ser una opción que el perfil no tiene: sin permiso, el campo arranca vacío en lugar de sugerir «Cliente activo».

**Cuándo abre el diálogo.** Al pulsar «Aplicar transición» con «Cliente activo» elegido, no al elegir la opción (recorrer la lista con el teclado no debe abrir ventanas). Con ese destino se oculta el campo «Motivo (opcional)» de la tarjeta: el motivo se pide en el diálogo.

**Diálogo** (`Dialog` `sm`, un campo; cuerpo, pie y foco según contrato DS §3.16):

| Elemento | Texto exacto |
| --- | --- |
| Título | «Cerrar como cliente activo» |
| Descripción | «Lo normal es que la oportunidad pase a Cliente activo sola, cuando termina la instalación. Usa este cierre solo si no hay instalación, por ejemplo un servicio sin visita, o para regularizar un caso. Queda registrado en el historial.» |
| Campo (obligatorio, área de texto) | Etiqueta «Motivo del cierre»; ayuda «Explica por qué se cierra sin esperar la instalación.» |
| Pie | «Cancelar» (secundario) · «Cerrar como cliente activo» (primario, `loading` al enviar) |

| Caso | Dónde se muestra | Texto exacto | Acción |
| --- | --- | --- | --- |
| Motivo vacío o solo espacios | Error del campo (`aria-invalid`), sin enviar | «Escribe el motivo del cierre.» | El foco pasa al campo |
| Faltan datos fiscales (422 fiscal) | Aviso de error dentro del diálogo, sobre el campo; el diálogo sigue abierto | Título «Faltan datos fiscales del suscriptor». Cuerpo «No se puede cerrar la oportunidad hasta completarlos:» + lista de faltantes con el patrón de enlace de E2 | Los enlaces llevan a la ficha y cierran el diálogo |
| Falta contacto (422 contacto) | Igual | Título «Falta un medio de contacto». Cuerpo «El suscriptor no tiene teléfono ni correo registrados. Agrégalo en su ficha y vuelve a intentarlo.» | Botón «Abrir ficha del suscriptor» (`?tab=datos`) |
| Sin acceso a Suscriptores | Igual que arriba | Misma lista y cuerpo, sin enlaces ni botón, más «Pide a quien administra suscriptores que los complete.» | — |
| Permiso retirado (403) | Aviso de error dentro del diálogo | «Tu perfil ya no permite cerrar oportunidades como cliente activo.» | Solo «Cancelar»; al cerrar se recarga el detalle |
| Error inesperado | Aviso de error dentro del diálogo | «No se pudo cerrar la oportunidad. Vuelve a intentarlo; si el problema continúa, contacta a soporte.» | El motivo escrito se conserva |
| Éxito | Mensaje de la pantalla (vigente `success`); si la API devuelve un aviso (soportes documentales pendientes), se muestra debajo y no lo reemplaza | «La oportunidad quedó como cliente activo.» | El foco vuelve a «Aplicar transición» |
| Reactivar una oportunidad descartada cuya etapa previa era «Cliente activo» | Mensaje de la pantalla | Sin el permiso, 403: explica que reactivarla la devuelve a «Cliente activo» y requiere el permiso «Cerrar oportunidades como cliente activo». Con él, los 422 fiscal y de contacto muestran qué falta y el acceso a la ficha | — |

Cada uno de estos errores sustituye al mensaje equivalente que hoy se muestra en la pestaña «Vista general» para el destino «Cliente activo»; los de los demás destinos no cambian.

### 5-bis.3 Accesibilidad

- E2 a E6 y E8 llevan `role="status"` y no anuncian al cargar (`live="off"`); E7 mantiene `role="alert"`. Ningún aviso es `role="alert"` por pendientes de datos.
- Un solo aviso del suscriptor por pantalla. Su título usa `AlertTitle as="p"` (no estructura la página; DS §3.4).
- Cada enlace tiene nombre accesible único y descriptivo (el patrón «{rótulo} — ficha del suscriptor, pestaña {X}»); «Ir al suscriptor» es un enlace con apariencia de botón secundario.
- El diálogo cumple DS §3.16: foco inicial en el campo de motivo, foco atrapado, Escape cierra la capa, el velo no cierra con el motivo tocado, Escape/velo/× no cierran mientras envía, el foco vuelve a «Aplicar transición». El nombre del × sigue el patrón «Cerrar {título}» de §3.16.
- Los errores del diálogo se anuncian con `role="alert"` al aparecer; el error del campo se asocia con `aria-describedby`.
- El tono (`primary`, `warning`, `error`) nunca es la única señal: cada aviso lleva título propio.

### 5-bis.4 Criterios de aceptación de UX (verificables por prueba)

| # | Criterio | CA de §6 |
| --- | --- | --- |
| UX1 | En «Listo para instalación» con suscriptor en prospecto y faltantes se ve E2 con una fila y un enlace por faltante, cada uno con su `?tab=` (`tributario` o `datos`) | R4 |
| UX2 | Con prospecto sin faltantes se ve E3; con suscriptor activo, E5; en etapas anteriores, nada | R4 |
| UX3 | «Cliente activo» con prospecto muestra E4 y no «Esta oportunidad ya fue convertida» | CA3 |
| UX4 | Con un fallo cuya causa vive en el suscriptor no aparece «Hay una conversión pendiente», y «Reintentar conversión» solo aparece si ya no hay pendientes por completar; con un fallo propio (autorización, texto legal, estrato o inesperado sin pendientes) sí aparecen ambos, sin lista de pendientes | CA1, R5 |
| UX5 | Sin `CRM_SUBSCRIBERS_READ` el aviso no contiene enlaces ni botón y agrega la línea de petición | R4 |
| UX6 | Sin el permiso de cierre excepcional, «Cliente activo» no está en «Nuevo estado», no es el destino sugerido y se ve la ayuda fija en las dos etapas de instalación | CA4 |
| UX7 | Con el permiso, elegir «Cliente activo» y pulsar «Aplicar transición» abre el diálogo; elegirlo no lo abre | CA4 |
| UX8 | Enviar sin motivo (o solo espacios) no llama a la API, muestra «Escribe el motivo del cierre.» y enfoca el campo | CA4 |
| UX9 | Con motivo, la API recibe el motivo recortado; un 422 fiscal o de contacto deja el diálogo abierto con su aviso y conserva lo escrito | CA4, R3 |
| UX10 | Al cerrar el diálogo con Escape o «Cancelar», el foco vuelve a «Aplicar transición» y no se cambia la etapa | accesibilidad |
| UX11 | Todos los textos de esta sección están en español, en sentence case, sin claves internas (`PROSPECT`, `SUBSCRIBER_*`) y los rótulos de etapa coinciden con `PIPELINE_STATUS_OPTIONS` | vocabulario |

### 5-bis.5 Dependencias y decisiones abiertas

- **Ola 3, factibilidad (2026-12-22):** el descarte rechazado y la anulación del borrador no exigen cola (hechos). «Visita vigente» = cita de instalación en agendada, reagendada, en camino o en curso, u orden de instalación abierta sin cita; borrador y vencida no cuentan. Reactivar desde «Instalación agendada» sin visita vuelve a «Listo para instalación». Que la etapa siga a la visita (R6, primera viñeta) exige una cola firmada y un cambio en `@iwana/shared`: aprobado por el dueño el 2026-12-22.
- **Etapa por señal de visita (2026-12-22):** MOD11 emite `VisitScheduledV1` y `VisitWindowChangedV1` al agendar y reagendar (contrato operativo v1.9, sin campos nuevos); el worker reenvía firmados esos eventos y los de cierre, cancelación y anulación a la cola `crm-installation-visit-events`, solo para órdenes de instalación de origen CRM y sin texto libre. El evento es disparador: la API relee la visita y decide. Visita vigente → «Instalación agendada»; cancelada o no realizada → «Listo para instalación» con motivo de plantilla («Visita cancelada.» o «Instalación no realizada: {causa del catálogo}.»); ejecutada, «Cliente activo» o «Descartado» → no se mueve. El autor del cambio es «Sistema». El detalle expone `installationVisitNotice: { reason, occurredAt } | null` mientras la etapa siga en «Listo para instalación» tras ese retroceso. Fuera de alcance: la visita vencida por el barrido (no emite señal).

- **1A:** el resumen del suscriptor del detalle debe traer los faltantes fiscales y si falta contacto, y el permiso nuevo debe llegar al portal por el catálogo de accesos. Sin ellos 1B no puede mostrar E2 ni E4.
- **Decisión de AI-EM-ARCH (2026-12-21, informada al dueño):** E8 retira «Reintentar conversión» mientras haya pendientes por completar y lo conserva cuando no queda ninguno. Un error inesperado con pendientes del suscriptor es E8.
- **Decisiones de AI-EM-ARCH tras las revisiones (2026-12-21):** un suscriptor ya activo no exige la guarda fiscal para cerrar la oportunidad; el cierre por reintento se atribuye a quien guardó los datos; reactivar hacia «Cliente activo» exige el permiso de cierre excepcional; el motivo del cierre excepcional se guarda en la misma transacción.
- **Confirmado por 1B:** el contacto se completa en la pestaña «Datos» de la ficha del suscriptor (`?tab=datos`).

### 5-bis.6 Cancelar visita desde Programación (2026-12-22)

_Ola 4D (prod-ux). Sobre `DELETE /wfm/events/:id` (`wfmApi.events.remove`), sin cambios de API. Primitives ya usadas en la agenda (`Dialog`, `Button` con `variant="destructive"`, `Alert`, toast)._

**Dónde y cuándo.** «Cancelar visita» está en el panel «Siguiente acción» del detalle (después de «Reagendar» y «Mover a pendientes») y en el menú «⋯» de la lista (última opción). Exige el permiso de gestión de despacho (`WFM_DISPATCH_MANAGE`, el `canManage` actual). Se ofrece con la visita en borrador, programada o reagendada y sin orden de trabajo en curso, bloqueada, cerrada ni anulada (misma regla de `getRescheduleBlock`, sin desincronizar ambas). La API no protege todos esos casos: la pantalla es la que decide.

| Cuándo no se ofrece | Qué se dice (panel «Siguiente acción») |
| --- | --- |
| Sin el permiso | Nada |
| En camino o en curso, u orden en curso o bloqueada | «La visita ya está en progreso y no se puede cancelar.» |
| Completada, cancelada o sin asistencia, u orden cerrada o anulada | El texto vigente de visita cerrada o de orden cerrada |
| Vencida | El texto y enlace vigentes a «Visitas sin realizar», donde se cierra el caso con su causa |

El texto del bloqueo por curso se suma al de reagendar, no lo reemplaza. Desde el menú, el estado de la orden solo se conoce al abrir: la pantalla carga el detalle (como «Mover a pendientes») y, si está bloqueada, no abre el diálogo y avisa con el texto de la tabla.

**Diálogo** (`Dialog` `sm`, sin campo de motivo):

| Elemento | Texto exacto |
| --- | --- |
| Título | «Cancelar visita» |
| Descripción | «La visita se quita de la agenda y esta acción no se puede deshacer.» |
| Cuerpo | Título y franja de la visita (bloque de «Mover a pendientes»), y la lista: «Si tiene orden de trabajo, también se cancela.» · «Si nació de una solicitud, la solicitud vuelve a pendientes para agendarla de nuevo.» · «Si es la instalación de una oportunidad, esta vuelve a «Listo para instalación».» |
| Ayuda | «Si solo cambia la fecha o la hora, usa «Reagendar». Si aún no hay nueva fecha y quieres conservar la orden de trabajo, usa «Mover a pendientes».» |
| Pie | «Volver» (secundario) · «Cancelar visita» (destructivo, `loading` al enviar) |

Al enviar: `busy`, «Volver», Escape y × deshabilitados, un solo envío. Foco inicial en «Volver». Al cerrar sin cancelar, el foco vuelve al botón que lo abrió (o al «⋯» de la fila) y se reabre el detalle si venía de allí. Tras el éxito se cierran diálogo y detalle, se recarga la agenda (conservando filtros) y el foco va al encabezado de la agenda.

**Mensajes.** El error va en un `Alert` `error` dentro del diálogo, con título «No fue posible cancelar la visita»; nunca se muestra el texto técnico de la API.

| Caso | Texto exacto |
| --- | --- |
| Éxito (toast) | Título «Visita cancelada»; descripción «{título de la visita} se quitó de la agenda.» |
| 409 `TERMINAL_EXECUTION_ORDER` | «La orden de trabajo ya está cerrada. Actualiza la agenda para ver su estado.» |
| 400 (visita ya cerrada) | «La visita ya está cerrada. Actualiza la agenda para ver su estado.» |
| 409 `EXECUTION_ORDER_EVENT_MISMATCH` | «La orden de trabajo cambió mientras tanto. Actualiza la agenda y vuelve a intentarlo.» |
| 409 `EXECUTION_ORDER_IN_EXECUTION` | «La visita ya está en progreso y no se puede cancelar.» |
| 409 `SCHEDULE_EVENT_EXPIRED` | «La visita está vencida y no se puede cancelar aquí. Decide qué hacer con ella en «Visitas sin realizar».», con enlace a esa pantalla y sin reintento |
| 404 | «La visita ya no está disponible.» |
| 403 | «Tu perfil no permite cancelar visitas.» |
| Otro | «No fue posible cancelar la visita. Vuelve a intentarlo.» |

En 400, 404 y 409 el pie deja solo «Volver» y al cerrar se recarga la agenda.

**Criterios de aceptación.**

1. Con permiso y visita programada, la acción aparece en detalle y menú; sin permiso, en ninguno.
2. En curso, cerrada o vencida no se ofrece y se ve el texto de la tabla; desde el menú, una orden en curso o cerrada no abre el diálogo.
3. Abrir y «Volver» (o Escape) no llama a la API y devuelve el foco al origen.
4. Confirmar llama una sola vez a `events.remove`, cierra diálogo y detalle, muestra «Visita cancelada» y recarga la agenda.
5. Cada error de la tabla muestra su texto, sin «OT», estados en mayúsculas ni códigos, y conserva el diálogo abierto.
6. Textos en español y sentence case; el botón destructivo se llama «Cancelar visita» y el de salida «Volver», nunca «Cancelar».

**Limitaciones de la API (no se resuelven aquí).** No recibe motivo: la orden queda con «Cancelado desde agenda» y la oportunidad con «Visita cancelada.». Desde la ola 4 rechaza con 409 las visitas en camino, en curso o vencidas y las órdenes en curso o bloqueadas, y no pisa una orden de trabajo de agenda ya terminada. No usa la causa del catálogo ni cuenta intento.

## 6. Criterios de aceptación

1. Con datos fiscales incompletos, el cierre de la orden deja la oportunidad en «Instalación agendada», el aprovisionamiento en «Activación comercial pendiente» con causa, y ningún fallo de conversión nuevo.
2. Al completar los datos del suscriptor, sin otra acción, el suscriptor queda activo, la oportunidad en «Cliente activo» y el estado comercial en hecho.
3. Una oportunidad ya cerrada con suscriptor en prospecto se regulariza con el criterio 2.
4. Sin el permiso de cierre excepcional, la etapa «Cliente activo» no se ofrece ni la API la acepta; con el permiso, exige motivo.
5. Un prospecto con oportunidad en instalación aparece en «Por activar» y no altera el conteo de uso por empresa.
6. La bandeja de aprovisionamiento lista la causa del pendiente comercial.
7. Tras una visita no realizada, la oportunidad está en «Listo para instalación» con la causa; tras reagendar, en «Instalación agendada».
8. Descartar con visita vigente responde con un rechazo que indica cancelar la visita; descartar sin visita anula el contrato en borrador.
9. Cada regla nueva tiene prueba unitaria; R1, R2 y R6 tienen además prueba de integración con Postgres.

## 7. Fuera de alcance

- Capturar los datos fiscales en la oportunidad (duplicaría el dato; R4 resuelve el acceso).
- Etapa nueva «Instalación en curso» (cambia el pipeline de ADR-026).
- Tareas automáticas para el asesor (H13: no hay puerto ni responsable por rol).
- Cancelar la visita o liberar la red desde CRM: lo hacen sus módulos con las señales que ya existen.

## 8. Decisiones del dueño (2026-12-21)

Aprobadas en bloque («Aprobar y lanzar») con la recomendación de cada una.

| # | Pregunta | Decisión | Bloqueaba |
| --- | --- | --- | --- |
| P1 | Cierre manual: ¿excepción con permiso y motivo, o se elimina? | Excepción con permiso y motivo | Ola 1 |
| P2 | ¿Quién recibe el permiso de cierre excepcional por defecto? | Solo el rol administrador | Ola 1 |
| P3 | Visita no realizada: ¿la oportunidad retrocede sola o solo se avisa? | Retrocede sola | Ola 3 |
| P4 | Descarte con visita vigente: ¿se bloquea o CRM pide cancelarla sola? | Se bloquea | Ola 3 |
| P5 | Aprobación de la enmienda de ADR-027 | Aprobar | Ola 1 |

## 9. No verificado

- Qué operación ejecuta hoy el aprovisionamiento y si existen ventas que se cierran sin orden de trabajo (pesa en P1).
- Si un contrato en borrador puede anularse sin efectos en facturación.
- El comportamiento del reconciliador de red ante una oportunidad que retrocede.
