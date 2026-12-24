# INFORME — MOD05 Ficha de oportunidad

**Versión:** 1.0 · **Fecha:** 2026-12-24 · **Estado:** Vista general publicada (`a5721fee`); Gestión en commits locales, G6.5 pendiente del push · **Emitido por:** AI-EM-ARCH
**Definición:** [spec de Vista general](../specs/2026-12-22-mod05-ficha-oportunidad-vista-general.md) · [spec de Gestión](../specs/2026-12-23-mod05-ficha-oportunidad-gestion.md), aprobada por el dueño el 2026-12-23

## 1. Entregado

| Commit     | Alcance                                                                                                                                                              |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `a5721fee` | Vista general en una sola pantalla. Publicada y desplegada en el estable                                                                                             |
| `3e999554` | Gestión con tarjetas que se editan en su sitio, guardado parcial y avisos por importancia; autorización registrada y `NOT_AUTHORIZED` en la preparación del servicio |
| `247b31f3` | Volver a autorizar el tratamiento quita el bloqueo; una persona no reabre una etapa cerrada (409 `EXPEDIENTE_STAGE_CLOSED`, ADR-026)                                 |

Sin migraciones ni endpoints nuevos.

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

## 3. Pendiente y sin verificar

- Verificación previa al push y G6.5 de `3e999554` y `247b31f3`.
- Portal contra la API real y mapa real: los E2E `*-live` están actualizados, sin corrida al redactar.
- Despliegue en el estable, a decisión del dueño.
- No se comprobó si otros E2E que guardan y recargan de inmediato tienen la misma carrera.
- Sin la autorización de tratamiento ni soportes, el avance llega como máximo al 71 % y «Listo para instalación» pide 75 %.
