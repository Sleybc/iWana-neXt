# INFORME — MOD05 Ficha de oportunidad

**Versión:** 1.0 · **Fecha:** 2026-12-24 · **Estado:** Vista general y Gestión desplegadas en el estable (`247b31f3`); Seguimiento en commit local, sin desplegar · **Emitido por:** AI-EM-ARCH
**Definición:** [spec de Vista general](../specs/2026-12-22-mod05-ficha-oportunidad-vista-general.md) · [spec de Gestión](../specs/2026-12-23-mod05-ficha-oportunidad-gestion.md), aprobada por el dueño el 2026-12-23 · [spec de Seguimiento](../specs/2026-12-24-mod05-ficha-oportunidad-seguimiento.md), aprobada el 2026-12-24

## 1. Entregado

| Commit     | Alcance                                                                                                                                                              |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `a5721fee` | Vista general en una sola pantalla. Publicada y desplegada en el estable                                                                                             |
| `3e999554` | Gestión con tarjetas que se editan en su sitio, guardado parcial y avisos por importancia; autorización registrada y `NOT_AUTHORIZED` en la preparación del servicio |
| `247b31f3` | Volver a autorizar el tratamiento quita el bloqueo; una persona no reabre una etapa cerrada (409 `EXPEDIENTE_STAGE_CLOSED`, ADR-026)                                 |

Vista general y Gestión no traen migraciones ni endpoints.

**Seguimiento** (commit `feat(crm)` del 2026-12-24): contacto e historial en una pantalla, próximo contacto, páginas de 8 líneas contadas en la API, y autorizaciones, visitas y revocación del origen en el historial. Trae la migración tenant 243 (`next_contact_at`, aditiva y reversible) y `PATCH /crm/expedientes/:id/next-contact`. El estable necesita el migrador antes de la API.

## 2. Evidencia de Gestión

Informada por la sesión que la construyó, sobre `247b31f3`; no repetida al redactar este informe.

| Prueba                                   | Resultado                                                              |
| ---------------------------------------- | ---------------------------------------------------------------------- |
| Unitarias del módulo comercial en la API | 2190 pasan                                                             |
| Integración con PostgreSQL real          | 35 pasan; incluyen revocar y volver a autorizar, y las etapas cerradas |
| Portal, oportunidades                    | 499 pasan                                                              |
| E2E con respuestas simuladas             | 41 pasan (174 sobre `3e999554`)                                        |
| Sin los arreglos de la API               | Fallan las pruebas nuevas, como se espera                              |

La prueba de contacto alterno era inestable: recargaba mientras la guardia de salida retiraba su entrada del historial. Se corrigió la prueba.

## 3. Evidencia de Seguimiento

| Prueba                                                     | Resultado                                                                                                                 |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| API: CRM, WFM, tareas, privacidad, control de acceso y CLI | 5.076 pasan; tras el último ajuste, CRM y control de acceso: 2.776                                                        |
| Integración con PostgreSQL real                            | 732 pasan y 7 omitidas; 4 fallaron por faltar el rol `iwana_app` en la base desechable y pasan con él                     |
| Portal y `@iwana/ui`                                       | 7.380 pasan y 1 omitida; 1.524 pasan                                                                                      |
| E2E con respuestas simuladas                               | Ficha 44, sobre la versión final; expedientes, contacto y gestión comercial 28, antes del último ajuste de «Reprogramado» |
| E2E con API, base y portal reales                          | `portal-crm-seguimiento-live` 9 de 9, antes de ese ajuste; `portal-privacy-fase-1b-live` 5 de 5                           |
| Alto a 1440 / 390, con los datos de la prueba              | 1.126 / 1.832 px (antes 1.619 / 2.296)                                                                                    |

Revisión independiente de boundaries, seguridad y pruebas ajustadas: sin hallazgos críticos ni altos; corregido lo que tocaba a este cambio.

Límites del historial: una hora de visita editada sin «reagendar» no deja registro, y tampoco tienen fecha fiable la visita vencida por el barrido ni la reemplazada al reagendar desde pendientes. No salen.

## 4. Pendiente y sin verificar

- Hallazgos preexistentes, a decisión del dueño: (1) cambiar responsable u origen no respeta el bloqueo del titular, y el origen tampoco la supresión; (2) la nota del origen queda en claro en la auditoría; (3) el resumen del historial sin parámetros entrega las notas de responsable sin `personal.read`.
- Seguimiento sin CI, sin despliegue y sin lector de pantalla a mano.
- `next_contact_at` no está en el catálogo del disparador de la migración 178: incluirla cuando se vuelva a tocar.

- Registro de G6.5 de `3e999554` y `247b31f3`: publicados en `main`; la corrida de `d28c660b`, que los contiene, terminó en verde.
- Mapa real sin comprobar.
- No se comprobó si otros E2E que guardan y recargan de inmediato tienen la misma carrera.
- Sin la autorización de tratamiento ni soportes, el avance llega como máximo al 71 % y «Listo para instalación» pide 75 %.
