# MOD05 — Requisitos para pasar a «Listo para instalación»

**Estado:** aprobada por el dueño el 2026-12-29 · **Fecha:** 2026-12-29 · **Emitido por:** AI-EM-ARCH
Enmienda ADR-026 (transición `EN_COTIZACION → LISTO_PARA_INSTALACION` y nota correctiva
2026-05-05, punto 2), el §7.1 y la tabla de etapas de `PRD-MOD05-CRM-DEFINICION-v2.0.md`,
`HLD-MOD05-ARQUITECTURA-v2.0.md` (umbral del 75 %), RF-CRM-INST-01 de
`2026-05-11-crm-agendamiento-instalacion-design.md` y el §6.2 de
`2026-12-23-mod05-ficha-oportunidad-gestion.md`.

## 1. Por qué

La etapa se permite con un 75 % de avance promedio entre siete secciones. Leído en el código:

- **Propone y luego rechaza.** La sugerencia promedia seis secciones, sin soportes
  (`pipeline-recommendation.service.ts`); el permiso promedia siete
  (`expediente-section-completeness.service.ts`). Con las seis al 80 % y sin soportes, el promedio
  completo es 69 %.
- **Deja pasar lo imprescindible.** Sin ningún dato de dirección y lo demás completo, el promedio es
  86 % y se permite.
- **«No viable» cuenta como dato completo.** Solo se mira que la viabilidad tenga un valor.
- **El paso crea el suscriptor** (`subscriber-creation.service.ts`). Sin dirección la guarda en
  blanco; sin documento registra al titular con un número provisional; sin estrato en uso residencial
  la creación falla cuando la etapa ya cambió.

## 2. Regla

Se puede pasar cuando se cumplen **todos** los requisitos. El porcentaje no decide nada.

| Requisito                            | Se cumple con                                                                      | Texto si falta                                      |
| ------------------------------------ | ---------------------------------------------------------------------------------- | --------------------------------------------------- |
| Titular                              | Tipo de persona y nombre completo o razón social                                   | «Tipo de persona», «Nombre completo o razón social» |
| Documento                            | Tipo y número                                                                      | «Tipo de documento», «Documento»                    |
| Contacto                             | Teléfono principal o correo principal                                              | «Teléfono o correo»                                 |
| Dirección                            | Dirección principal y municipio                                                    | «Dirección principal», «Municipio»                  |
| Estrato                              | Valor de 1 a 6 con uso residencial; en otro uso puede faltar, pero no ser inválido | «Estrato»                                           |
| Plan                                 | Plan de interés seleccionado                                                       | «Plan de interés»                                   |
| Viabilidad técnica                   | «Viable» o «Validación técnica requerida» (§3)                                     | «Resultado de viabilidad»                           |
| Autorización de tratamiento de datos | Vigente, con la regla actual (`hasCurrentDataAuthorization`, ADR-094)              | «Autorización de tratamiento de datos»              |

- **«No viable» bloquea** con texto propio: «La viabilidad técnica es «No viable»». No es un dato que
  falte: se corrige la evaluación o se descarta la oportunidad.
- **Solo avisan** los demás datos: verificación de identidad, departamento, código postal, barrio,
  coordenadas, contacto alternativo, canal, opciones, fuente y certeza de la evaluación, y soportes.
- **Las coordenadas no sustituyen la dirección**: el suscriptor la necesita escrita. En zona rural
  vale una referencia, como vereda y finca.

## 3. Decisión del dueño (2026-12-29)

**«Validación técnica requerida» permite avanzar**, con el aviso «La viabilidad está por validar en
sitio»: la validación puede hacerse en la propia visita. Se descartó exigir «Viable».

## 4. Qué ve el usuario

- **Siguiente paso.** Con todo cumplido: «Ya cumple para pasar a Listo para instalación». Si no, en
  «En cotización»: «Para pasar a Listo para instalación falta: dirección principal y estrato», con
  «Completar datos». Si solo falta la autorización, el botón lleva a registrarla, como hoy.
- **Pendientes.** En «En cotización» y «Listo para instalación», «Bloquea» solo lo del §2 y el resto
  es recomendado. La autorización contractual y los datos del suscriptor conservan su nivel. En las
  etapas anteriores no cambia.
- **Avance por sección.** Conserva el porcentaje como información.
- **Coordinar la visita** desde la ficha y Programación exige el §2, sin mínimo de avance. El aviso
  dice qué falta y no menciona el 75 %.

## 5. API

Sin rutas nuevas ni migración.

1. Una sola función evalúa el §2. La usan el avance (`installationReadiness`), la sugerencia de etapa
   y la validación del paso.
2. `installationReadiness` suma `blockingRequirements: MissingRequirement[]`. `canTransition` es
   verdadero si está vacía. Los tres estados se conservan: `READY_COMPLETE` si además no falta nada,
   `READY_WITH_PENDING` si quedan avisos.
3. `suggestedStatus` propone «Listo para instalación» solo si `canTransition` es verdadero.
4. El rechazo sigue siendo 400 `INVALID_STATUS_TRANSITION`, con solo los faltantes del §2 en
   `missingFields`. La falta de autorización conserva su 422 y su prioridad.
5. El §2 se vuelve a comprobar dentro de la transacción que guarda la etapa, junto a la autorización.

### 5.1 Programación también lo exige (aprobado por el dueño el 2026-12-30)

Dar fecha a una visita de **instalación** ligada a una oportunidad comprueba en el servidor su etapa y
el §2. Antes solo lo hacían las pantallas.

| Etapa de la oportunidad                           | Resultado                                                                                   |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| «Listo para instalación» o «Instalación agendada» | Exige el §2. La segunda cubre la visita adicional y el desfase del aviso que mueve la etapa |
| «Cliente activo»                                  | No aplica: la venta ya cumplió el paso                                                      |
| Las demás, incluida «Descartado»                  | Se rechaza                                                                                  |

- **Dónde:** al crear la visita, al agendar una solicitud y al ligar una visita de instalación a otra
  oportunidad. Vale el vínculo directo y el del origen comercial de la orden o de la solicitud.
- **Dónde no:** crear o completar una solicitud sin fecha, mover de hora o persona, repetir un alta ya
  guardada y volver a agendar la misma visita desde pendientes. Tampoco los demás tipos de trabajo.
- **Rechazo:** 400 `INSTALLATION_REQUIREMENTS_NOT_MET` con `missingFields` y un mensaje que se puede
  mostrar tal cual. Una oportunidad que no existe en la empresa da 404. No se guarda nada.
- **Límite entre módulos:** Programación pregunta por un puerto de lectura de CRM; no lee sus tablas ni
  repite la regla.

## 6. Qué no cambia

- Las oportunidades que ya están en «Listo para instalación» o después no retroceden. La reactivación
  y el retroceso automático por una visita cancelada tampoco aplican el §2; coordinar otra visita, sí.
- El cálculo del porcentaje, los requisitos de las demás etapas y los de «Cliente activo».
- En el estable (2026-12-29, conteo sin datos personales) hay 2 oportunidades, ambas posteriores a esta
  etapa: ninguna queda bloqueada al publicar.

## 7. Criterios de aceptación

| Id    | Criterio                                                                                                                                  |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| CA-1  | Con el §2 cumplido y todo lo demás vacío, la ficha propone el paso y el servidor lo acepta con aviso, aunque el avance sea menor que 75 % |
| CA-2  | Quitar cada requisito del §2, uno por uno, bloquea el paso y nombra ese requisito y ningún otro                                           |
| CA-3  | Con «No viable» y lo demás completo, no se propone ni se permite; se lee el texto propio                                                  |
| CA-4  | Con «Validación técnica requerida» se permite el paso y se lee el aviso del §3                                                            |
| CA-5  | Persona jurídica o uso no residencial no pide estrato; uso residencial sí                                                                 |
| CA-6  | En ninguna combinación de datos se propone el paso si el servidor lo rechaza                                                              |
| CA-7  | Si un requisito se borra entre la comprobación y el guardado, la etapa no cambia y no se crea el suscriptor                               |
| CA-8  | Desde la ficha y desde Programación se coordina la visita con la misma regla, y ningún texto visible menciona el 75 %                     |
| CA-9  | Tras el paso, el suscriptor nuevo tiene dirección y documento reales, sin número provisional                                              |
| CA-10 | Una petición directa a Programación que incumple el §5.1 se rechaza, nombra lo que falta y no deja visita, orden ni solicitud agendada    |
| CA-11 | Lo que el §5.1 excluye sigue funcionando igual                                                                                            |

## 8. Ejecución

| Orden | Bloque                                                                                                                    | Rol           |
| ----- | ------------------------------------------------------------------------------------------------------------------------- | ------------- |
| 1     | API: función única, contrato y pruebas, con PostgreSQL real para CA-7 y CA-9                                              | `sr-backend`  |
| 2     | Portal: siguiente paso, pendientes y visita; retirar `INSTALLATION_SCHEDULING_MIN_PROGRESS` en la ficha y en Programación | `fe-platform` |
| 3     | E2E de CA-1, CA-3 y CA-8, y ajuste de los simulados que usan el 75 %                                                      | `sr-qa`       |
| 4     | API de Programación (§5.1), con PostgreSQL real para CA-10 y CA-11                                                        | `sr-backend`  |

API y portal se publican juntos: el portal nuevo lee `blockingRequirements`.
