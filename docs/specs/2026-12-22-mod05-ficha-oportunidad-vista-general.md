# Spec — MOD05 Ficha de oportunidad: cabecera y «Vista general»

**Versión:** 1.0 · **Estado:** Aprobado (dirección del dueño del 2026-12-22) · **Fecha:** 2026-12-22 · **Emisor:** AI-PROD-UX · **Construye:** AI-FE-PLATFORM

**Fuentes:** [cierre de oportunidad](2026-12-21-mod05-cierre-de-oportunidad.md) (R3 a R6 no cambian) · [contrato DS](2026-12-08-lenguaje-visual-unico-ds-contrato.md) §3.14, §3.16 y §3.24 «Ficha». Ante diferencia con la receta «Vista general» de §3.24, manda esta spec (el recorrido va bajo la cabecera, sin tarjeta).

**Tarea principal:** saber qué sigue y hacerlo, sin repetir datos, en una pantalla de 1440×900. Sin API, permisos ni tokens nuevos.

## 1. Estructura

Orden: cabecera → recorrido → avisos propios → [pestañas | «Datos del caso»]. «Vista general»: «Siguiente paso» → «Pendientes» → «Avance por sección». Separación vertical de 16 px.

- **Cabecera** (`EntityHeader`): migas, `h1`, etapa (`Badge`), marca de anonimizada, «Creada el {fecha} por {nombre}» (sin nombre: «Creada el {fecha}») y en `actions` el botón secundario «Cambiar etapa».
- **Recorrido** (`StageProgress`, §3.24): solo lectura, una línea en escritorio, envuelve si no cabe. En «Descartado», octava píldora y completadas hasta `previousStatus`.
- **Avisos propios**, en este orden, sobre las pestañas y visibles desde cualquiera: mensaje de cambio de etapa o reactivación · conversión (E7; E8 sin pendientes, con «Reintentar conversión»; E4) · «La instalación quedó pendiente» · reactivación bloqueada. Textos y tonos vigentes. Los mensajes de guardado de secciones siguen en «Gestión»; ninguno se pinta dos veces.

## 2. Qué se quita, mueve o une

| Pieza actual                                                                          | Destino                                                                                                                                                                                |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Subtítulo «Gestión progresiva comercial y operativa.»                                 | Se quita                                                                                                                                                                               |
| Medidor de avance de la cabecera y «Resumen de la oportunidad»                        | Se unen en «Avance por sección» (§6)                                                                                                                                                   |
| Canal en la cabecera                                                                  | «Datos del caso» → Origen                                                                                                                                                              |
| Aviso E2/E3 del suscriptor                                                            | E2: filas de Pendientes. E3: línea en «Siguiente paso». Estado y enlace: «Datos del caso» → Suscriptor                                                                                 |
| Aviso E5 («ya fue convertida»)                                                        | «Datos del caso» → Suscriptor y «Siguiente paso» de «Cliente activo»                                                                                                                   |
| «Acción recomendada ahora», «Aplicar sugerencia», `recommendationReason`              | «Siguiente paso» (§4), con textos propios                                                                                                                                              |
| `installationReadiness`                                                               | Solo en «Siguiente paso» y en el diálogo, antes de «Instalación agendada»                                                                                                              |
| «Bloqueantes para avanzar», «Pendientes principales», «Recomendado para cerrar mejor» | «Pendientes» (§5)                                                                                                                                                                      |
| `ExpedienteSchedulingActions` y el botón de visita de «Acciones de estado»            | Uno solo, dentro de «Siguiente paso», sin tarjeta anidada. «Coordinar otra visita» conserva su motivo                                                                                  |
| Error de coordinación de visita                                                       | Dentro de «Siguiente paso»                                                                                                                                                             |
| «Acciones de estado» (estado, motivo, ayuda, guardas, cierre por excepción)           | Diálogo «Cambiar etapa» (§3)                                                                                                                                                           |
| «Reactivar oportunidad»                                                               | Acción principal de «Siguiente paso» en «Descartado»                                                                                                                                   |
| «Datos del caso»: Estado actual, Ubicación                                            | Se quitan (cabecera; Pendientes → Dirección)                                                                                                                                           |
| Fuente, Asesor responsable                                                            | «Origen», «Responsable»                                                                                                                                                                |
| Aviso de consentimiento revocado (`FormStatus`)                                       | Fila de Pendientes y resumen de Autorizaciones                                                                                                                                         |
| `ConsentsPanel` en «Vista general»                                                    | Panel lateral (`OperationalSidePeek`, `lg`) «Autorizaciones», abierto desde «Datos del caso» o desde Pendientes. Conserva registro, revocación, textos legales y enlace a cumplimiento |

## 3. Diálogo «Cambiar etapa»

`Dialog` `sm`. Descripción: «Etapa actual: {etapa}. El cambio queda en el historial.» Campos: «Nueva etapa» y «Motivo (opcional)» (texto de ejemplo «Registra el contexto del cambio»). Pie: «Cancelar» · «Aplicar cambio» (`loading` al enviar).

- Mismas opciones que hoy: sin la etapa actual y sin «Cliente activo» si falta el permiso de cierre por excepción. Ayuda fija vigente sin ese permiso en «Listo para instalación» e «Instalación agendada»: «El cierre como cliente activo ocurre solo al terminar la instalación.»
- Preselección: la etapa siguiente. **Nunca** «Cliente activo» ni «Descartado»; en esos casos, vacío. Vacío al aplicar: «Elige la nueva etapa.» en el campo.
- Destino «Listo para instalación»: aviso neutro de `installationReadiness`; si `canTransition` es `false`, «Aplicar cambio» queda deshabilitado.
- Destino «Cliente activo»: se oculta el motivo; «Aplicar cambio» cierra este diálogo y abre el de cierre por excepción (spec del 21, §5-bis.2, sin cambios de contenido).
- Errores: dentro del diálogo, que sigue abierto y conserva lo escrito, con título «No fue posible cambiar la etapa» (mensajes vigentes; el de autorización dice «en Autorizaciones»). Descarte bloqueado: `DiscardBlockedAlert` ahí mismo.
- Si el error es de vínculos operativos para «Instalación agendada»: se cierra y corre la coordinación de visita (vigente).
- Éxito: se cierra y avisa «La etapa cambió a {etapa}.»; si la API trae advertencia, se muestra su título y mensaje.
- Sin permiso de transición: no hay botón. «Siguiente paso» agrega «Tu perfil no permite cambiar la etapa de la oportunidad.»

## 4. «Siguiente paso»

`Panel` con `h2` «Siguiente paso», un texto de máximo dos líneas, una acción `primary` y, como mucho, una secundaria. **Nunca propone «Cliente activo».**

**Antes de «Listo para instalación»** (Nuevo, Precalificado, Validando cobertura, En cotización). `S` = `suggestedStatus`, ignorando «Instalación agendada» y «Cliente activo». Se evalúa en este orden:

| Situación                                                                       | Texto exacto                                                                                    | Acción                                                                       |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `S` es «Listo para instalación» y `canTransition` es `false`                    | `installationReadiness.title`                                                                   | «Completar datos»                                                            |
| `S` es «Listo para instalación» y falta la autorización de tratamiento de datos | «Registra la autorización de tratamiento de datos para pasar a Listo para instalación.»         | «Registrar autorización» (sin permiso de gestionarlas: «Ver autorizaciones») |
| Hay `S`                                                                         | «Ya cumple para pasar a {S}.» En «Listo para instalación», además `installationReadiness.title` | «Pasar a {S}» (aplica directo, como hoy)                                     |
| Sin `S`, «Nuevo»                                                                | «Completa la identificación, el contacto y la dirección del cliente.»                           | «Completar datos»                                                            |
| Sin `S`, «Precalificado»                                                        | «Completa la dirección para validar la cobertura.»                                              | «Completar datos»                                                            |
| Sin `S`, «Validando cobertura»                                                  | «Revisa la viabilidad técnica y elige el plan de interés.»                                      | «Completar datos»                                                            |
| Sin `S`, «En cotización»                                                        | «Completa los datos pendientes para pasar a instalación.»                                       | «Completar datos»                                                            |
| Sin `S` y sin pendientes                                                        | «Cambia la etapa cuando corresponda.»                                                           | Ninguna (está «Cambiar etapa»)                                               |

«Completar datos» abre «Gestión» en la sección de la primera fila de Pendientes; sin `crm.expedientes.manage` se llama «Ver datos».

**Desde «Listo para instalación»:**

| Etapa y situación                                      | Texto exacto                                                                                         | Acción principal · secundaria                   |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| Listo · se puede coordinar (`canScheduleInstallation`) | «Coordina la visita de instalación.» y `installationReadiness.title`                                 | «Agendar ahora» · «Enviar a pendientes»         |
| Listo · no se puede coordinar                          | «Completa los datos antes de coordinar la visita.»                                                   | «Completar datos»                               |
| Listo · solicitud sin fecha                            | «La solicitud de instalación está en pendientes.»                                                    | «Abrir en pendientes» · «Coordinar otra visita» |
| Listo o Agendada · visita con fecha                    | «Visita agendada para el {día} de {mes} de {año} a las {hora}.» y, si se conoce, «Técnico: {nombre}» | «Ver visita» · «Coordinar otra visita»          |
| Listo o Agendada · visita en curso                     | «Visita en progreso, programada para el {fecha} a las {hora}.» y el técnico                             | «Ver visita»                                    |
| Listo o Agendada · visita sin fecha disponible         | «Hay una visita de instalación registrada, sin fecha para mostrar.»                                  | «Ver visita»                                    |
| Agendada · solicitud sin fecha                         | «La visita aún no tiene fecha. La solicitud está en pendientes.»                                     | «Abrir en pendientes»                           |
| Agendada · sin visita vigente (p. ej., vencida)        | «No encontramos una visita de instalación vigente. Revísala en Programación.»                        | «Ir a Programación»                             |
| Cliente activo · suscriptor en prospecto               | Sin tarjeta: el paso es el aviso E4                                                                  | —                                               |
| Cliente activo · con suscriptor                        | «La operación posterior se gestiona desde Suscriptores.»                                             | «Ir al suscriptor»                              |
| Cliente activo · sin suscriptor informado              | «La oportunidad quedó como cliente activo.»                                                          | Ninguna                                         |
| Descartado                                             | «La oportunidad está descartada. Reactívala para retomar el trabajo.»                                | «Reactivar oportunidad»                         |

Con suscriptor en prospecto, en «Listo» y «Agendada» se añade una línea: sin pendientes, «No le falta ningún dato al suscriptor. Se activa solo cuando termina la instalación.»; con ellos, «El suscriptor se activa solo cuando termina la instalación. Completa lo marcado en Pendientes.»

«Ver visita» usa `fieldWork.href`; si es nulo, `/dashboard/scheduling/agenda`. «Ir a Programación» lleva a esa ruta. Se conserva la regla vigente de no duplicar trabajo activo.

**Sin permiso**

| Falta                                      | Qué pasa                                                                                                                                           |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Transición                                 | Sin «Cambiar etapa», «Pasar a…» ni «Reactivar». Texto: el de la situación más la línea de §3. Las acciones de visita siguen como hoy               |
| Cierre por excepción                       | «Cliente activo» no se ofrece; ayuda fija de §3                                                                                                    |
| Lectura de suscriptores                    | Sin enlaces ni «Ir al suscriptor»; textos de §5                                                                                                    |
| Privacidad (`privacy.read`) con suscriptor | Autorizaciones: «Tu perfil no permite consultarlas.» Sin filas de autorización                                                                     |
| Lectura de agenda (`wfm.schedule.read`)    | No se consulta. «Listo»: se ofrece coordinar como hoy. «Agendada»: «La instalación está agendada. Tu perfil no permite ver la agenda.», sin acción |
| Sin abrir pendientes de visita             | «Abrir en pendientes» no se ofrece; queda el texto                                                                                                 |

## 5. «Pendientes»

`Panel` con `h2` «Pendientes» y una lista (`ul` de `ListRow`). Cada fila: rótulo en texto (`Badge`), descripción y acción. Una fila por sección o destino; no se calcula completitud nueva.

| Rótulo (orden)        | Tono      | Qué entra                                                                                                                                                                                                                             |
| --------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| «Bloquea avanzar»     | `error`   | `blockingRequirements`, sin `operational` (lo resuelve la visita). Antes de «Listo»: autorización de tratamiento de datos ausente o revocada. Si `canTransition` es `false` y `S` o la etapa es «Listo»: todo faltante salvo soportes |
| «Frena la activación» | `warning` | En «Listo» y «Agendada»: datos de `activationRequirements` del prospecto. Sin suscriptor: autorización de tratamiento ausente o revocada                                                                                              |
| «Por completar»       | `neutral` | Antes de «Listo» y sin `S`: faltantes que no son soportes (no se sabe si bloquean). Con suscriptor: autorización contractual ausente o revocada. Prospecto sin `activationRequirements` informado                                     |
| «Recomendado»         | `neutral` | Los demás faltantes, soportes documentales y autorizaciones de contacto ausentes o revocadas                                                                                                                                          |

Dentro de cada rótulo: Autorizaciones, Identificación, Dirección, Contacto, Viabilidad técnica, Interés del cliente, Cumplimiento legal, Soportes documentales, Suscriptor. Un dato no se repite. Se muestran 5 filas; el resto, con `Disclosure` «Ver {n} pendientes más».

| Fila                       | Texto exacto                                                                          | Destino                                                 |
| -------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Sección de la oportunidad  | «{Sección}: falta {campo}, {campo}»                                                   | «Completar» → «Gestión», sección                        |
| Autorización               | «Autorizaciones: falta {finalidad}» o «… se revocó {finalidad}»                       | «Revisar» → panel de autorizaciones                     |
| Dato fiscal del suscriptor | `FISCAL_MISSING_FIELD_LABELS` + «— ficha del suscriptor, pestaña {Tributario\|Datos}» | `/dashboard/crm/subscribers/{id}?tab=tributario\|datos` |
| Contacto del suscriptor    | «Teléfono o correo de contacto — ficha del suscriptor, pestaña Datos»                 | `?tab=datos`                                            |
| Prospecto sin detalle      | «Suscriptor: revisa en su ficha si falta algo»                                        | Ficha del suscriptor                                    |

- Sin acceso a Suscriptores: filas sin enlace y, una vez al pie, «Pide a quien administra suscriptores que los complete.»
- Vacío: «No hay datos pendientes.» Solo si las autorizaciones ya cargaron; no celebra ni ocupa más de una línea.
- En «Descartado» y anonimizada no hay tarjeta. En «Cliente activo» las filas del suscriptor viven solo en E4.
- **Enlace a sección (nuevo, solo portal):** `ExpedienteTabsContainer` debe admitir pestaña controlada y `ExpedienteSections` una prop de sección a enfocar (desplaza, abre el acordeón si aplica y enfoca su encabezado). Claves: `identification`, `address`→`location`, `contact`, `technicalFeasibility`→`technical_feasibility`, `customerInterest`→`commercial_interest`, `legalCompliance`→`legal_consent`, `documentSupport`→soportes. No se crea ruta ni parámetro de URL.

## 6. «Avance por sección» y «Datos del caso»

**Avance:** una línea, «{n} de 7 secciones completas», con `Disclosure` «Ver detalle» (avance general y cada sección con su porcentaje, `ProgressMeter`). No aparece en otro sitio de esta pestaña.

**Datos del caso** (`KeyFactsPanel`), en este orden:

| Campo          | Contenido                                                                                                                                 |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Responsable    | Nombre y rol; «Sin asesor asignado»                                                                                                       |
| Origen         | Persona (o canal si no hay persona); debajo rol y canal, sin repetirlo                                                                    |
| Suscriptor     | Estado (`SUBSCRIBER_STATUS_META`) e «Ir al suscriptor»; sin suscriptor: «Aún no se ha creado»                                             |
| Autorizaciones | Una línea por finalidad: «Vigente», «Revocada», «Sin registrar» (con suscriptor, los rótulos vigentes de su panel) y «Ver autorizaciones» |

## 7. Carga, error y casos límite

| Caso                                   | Comportamiento                                                                                                                                                                                |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Carga de la ficha                      | Esqueletos con forma de cabecera, recorrido, tarjeta, lista y columna. Error de carga vigente                                                                                                 |
| Visita cargando                        | Se consulta al entrar en «Listo» y «Agendada» y al volver a la pestaña. «Consultando la visita de instalación…» (`role="status"`), alto reservado, sin botones de visita                      |
| Visita con error                       | «No pudimos consultar la visita.» y «Reintentar». **Nunca se muestra como «sin visita».** Hoy `resolveCrmInstallationFieldWork` oculta los fallos con `allSettled`: debe informarlos          |
| Autorizaciones cargando o con error    | «Consultando autorizaciones…» / «No pudimos consultarlas.» y «Reintentar»                                                                                                                     |
| Datos bloqueados (`privacyRestricted`) | Como hoy: cabecera sin metadatos y aviso «Datos bloqueados». Sin recorrido, «Cambiar etapa», columna ni pestañas                                                                              |
| Anonimizada                            | Cabecera con su marca y recorrido. Sin «Cambiar etapa», acciones ni Pendientes. «Siguiente paso»: «Los datos personales de esta oportunidad fueron anonimizados. No admite cambios de etapa.» |

## 8. Celular (390 px) y accesibilidad

- Orden: cabecera («Cambiar etapa» a lo ancho) → recorrido (envuelve, sin chevrones) → avisos → «Datos del caso» **plegado** (conducta de `KeyFactsPanel`) → pestañas → «Siguiente paso» → «Pendientes» → «Avance por sección». Botones a lo ancho, filas apiladas (rótulo, texto, acción), sin desplazamiento horizontal. «Coordinar otra visita» y «Ver detalle» arrancan plegados.
- Encabezados: un `h1`; `h2` para «Siguiente paso», «Pendientes», «Avance por sección» y «Datos del caso». Los avisos usan `AlertTitle as="p"`.
- Diálogo (§3.16): foco inicial en «Nueva etapa», atrapado; Escape cierra salvo mientras envía; al cerrar o tener éxito vuelve a «Cambiar etapa» (también tras el diálogo de cierre por excepción). El panel de autorizaciones devuelve el foco a quien lo abrió.
- Regiones vivas: avisos presentes al cargar no anuncian (`live="off"`); éxito de una acción, `status`; errores, `alert`. Pendientes y el recorrido no son regiones vivas.
- Enlaces con nombre único («Completar Dirección»); rótulos con texto, nunca solo color; objetivos táctiles de 44 px.

## 9. Criterios de aceptación

1. A 1440×900 (zoom 100 %, menú lateral abierto), en «Listo» o «Agendada», sin avisos y con hasta 5 filas: el borde inferior de «Avance por sección» y de «Datos del caso» queda dentro de 900 px; el recorrido ocupa una línea.
2. Con un aviso propio, la acción principal y las 3 primeras filas siguen visibles sin desplazarse.
3. Etapa, canal, avance y cada faltante aparecen una sola vez fuera del recorrido y los desplegables; no existen «Acciones de estado», «Resumen de la oportunidad», «Estado actual» ni «Ubicación registrada».
4. Cada fila de §4 muestra su texto y como mucho un botón `primary`; en ninguna etapa se propone ni preselecciona «Cliente activo».
5. En «Agendada» se ven fecha y hora en la zona de la empresa y «Ver visita»; el técnico solo si se resolvió su nombre.
6. Si falla la consulta de la visita aparece el error con «Reintentar», no «No encontramos una visita».
7. Los avisos E4, E7, E8 sin pendientes, visita no realizada, descarte y reactivación bloqueados siguen apareciendo; E2, E3 y E5 ya no existen como aviso.
8. Cada faltante actual (requisitos, soportes, datos del suscriptor, autorizaciones) tiene una fila con destino que funciona.
9. Sin cada permiso de §4 se cumple su fila y no queda ningún botón que la API vaya a rechazar por ese permiso.
10. El diálogo cumple §3 y §8; el registro y la revocación de autorizaciones funcionan desde el panel lateral.
11. A 390 px se cumple el orden de §8 sin desplazamiento horizontal.
12. Textos en español, sentence case, sin claves internas, «expediente» ni «OT».

## 10. Datos, primitives y enmienda

| Dato                                                                                                                                            | Fuente (ya existe)                                                                                                                                                        |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Etapa, creación, `previousStatus`, completitud, `installationReadiness`, recomendación, suscriptor y sus faltantes, aviso de visita, conversión | Bootstrap del detalle                                                                                                                                                     |
| Visita y fecha                                                                                                                                  | `useCrmInstallationFieldWork` (eventos, solicitudes y zona horaria de agenda); debe exponer zona y fallos                                                                 |
| Técnico                                                                                                                                         | `GET /wfm/eligible-assignees` cruzado con `assignedUserId`; exige `wfm.planning.read`. Sin permiso, sin coincidencia (p. ej., inactivo) o con error: se omite en silencio |
| Autorizaciones                                                                                                                                  | Las consultas de `ConsentsPanel`; se comparten entre resumen, Pendientes y panel                                                                                          |

**Primitives:** falta `StageProgress` (contratado en §3.24, sin construir; `Stepper` no sirve). El resto existe: `EntityHeader`, `Panel`, `ListRow`, `Badge`, `Disclosure`, `ProgressMeter`, `KeyFactsPanel`, `OperationalSidePeek`, `Dialog`, `Alert`, `SkeletonBlock`.

**Sustituye de §5-bis de la spec del 21 de diciembre:**

| Parte                                                                                     | Cambio                                                  |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| 5-bis.1: «una sola pieza», «Cuándo se ve», elementos de la lista                          | §§1, 2 y 5                                              |
| E2, E3, E5 · regla 1-bis · E8 con pendientes                                              | Pendientes, «Siguiente paso» y «Datos del caso»         |
| E6                                                                                        | Solo sigue como aviso para E4; el resto, §5             |
| Regla 4 (sin insignia)                                                                    | El estado del suscriptor se muestra en «Datos del caso» |
| 5-bis.2: apertura, etapa sugerida, ubicación de la ayuda, foco de retorno, último párrafo | §3                                                      |
| 5-bis.3: «un solo aviso» y foco a «Aplicar transición»                                    | §8                                                      |
| UX1, UX2, UX4 (parcial), UX5, UX6, UX7, UX10                                              | §9                                                      |

E1, E4, E7, E8 sin pendientes, el diálogo de cierre y sus errores, 5-bis.5 y 5-bis.6 siguen vigentes.
