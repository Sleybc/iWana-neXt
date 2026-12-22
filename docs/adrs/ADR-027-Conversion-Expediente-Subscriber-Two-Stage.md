# ADR-027 — Conversión Expediente → Subscriber en dos etapas

**Version:** 1.0  
**Estado:** Aprobado  
**Enmiendas vigentes:** «Enmienda (2026-10-22)», aprobada por el CTO el 2026-10-22, y «Enmienda (2026-12-21)», aprobada por el CTO (dueño del producto) el 2026-12-21; ambas al final.  
**Fecha:** 2026-04-17

## Contexto

MOD05 requiere desacoplar el cierre del expediente de la activación final del subscriber, manteniendo trazabilidad y operación multi-tenant por schema.

## Decisión

Se adopta una conversión **two-stage** por eventos de dominio intra-módulo CRM:

1. `LISTO_PARA_INSTALACION` emite `crm.expediente.ready-for-installation` y crea/reutiliza subscriber `PROSPECT` idempotente por `expedienteId`.
2. `CLIENTE_ACTIVO` emite `crm.expediente.activated` y promueve `PROSPECT → ACTIVE` asignando `activatedAt`.
3. `DESCARTADO` emite `crm.expediente.discarded` y cancela automáticamente subscriber `PROSPECT` vinculado.

La transición del expediente **no se revierte** si falla el downstream de subscriber; el fallo se registra para reintento operativo (acotado por la enmienda de 2026-12-21).

## Consecuencias

1. Se agrega trazabilidad en `subscribers`: `expediente_id`, `converted_at`, `activated_at`, `manual_override_reason`.
2. Se formaliza orquestación intra-módulo con `EventEmitter2` sin introducir BullMQ.
3. Se habilita contrato 360° con `expedienteSummary` y `timelineSeed`.

## Alternativas descartadas

1. Conversión directa en `CLIENTE_ACTIVO`: pierde visibilidad operacional de prospecto post-venta.
2. Llamadas directas servicio→servicio sin eventos: mayor acoplamiento y menor extensibilidad.

## Aclaración (2026-10-15, AI-EM-ARCH)

No cambia la decisión. Tras emitir un evento del pipeline, el emisor puede hacer una **lectura de postcondición** (por ejemplo, comprobar con `SubscribersService.findByExpedienteId` que exista el suscriptor esperado) para decidir si el fallo queda registrado para reintento. Esa lectura está permitida porque:
- es de **solo lectura** y no reemplaza la orquestación por eventos;
- ocurre dentro del mismo bounded context CRM, donde `ExpedienteService` ya depende de `SubscribersService`.

La alternativa descartada n.º 2 se refiere a **escrituras** directas en lugar de eventos. Origen: hallazgo SEC-G4-03 de E-3 ([prompt E-3 §8](../prompts/PROMPT-MOD05-E3-CONTACTO-PENDIENTE-v1.0.md)).

## Enmienda (2026-10-22, AI-EM-ARCH) — aprobada por el CTO el 2026-10-22

Introducida por [ADR-098](ADR-098-IPAM-y-Aprovisionamiento-Certificado-MOD13.md) D7 (Aprobado).

- La etapa 2 tiene un segundo disparador. Además del cambio manual del expediente a `CLIENTE_ACTIVO`, cuando MOD13 emite `network.service-provisioning.activated` (OT de instalación cerrada como ejecutada, con aprovisionamiento certificado), MOD05 lleva el expediente vinculado a `CLIENTE_ACTIVO` con actor de sistema.
- Desde ahí la cadena no cambia: `crm.expediente.activated` → `activateFromExpediente` → suscriptor `ACTIVE`.
- Se mantienen las guardas existentes: contacto real y completitud fiscal. Si una falla, se registra «activación comercial pendiente» con su causa, visible en la ficha y en la bandeja de aprovisionamiento, y la transición del expediente no se fuerza.
- El contrato no se activa por esta vía: su activación es la convención de firma (ADR-088).

## Enmienda (2026-12-21, AI-EM-ARCH) — aprobada por el CTO (dueño del producto) el 2026-12-21

Origen: caso del estable del 2026-12-21 y [spec de cierre de oportunidad](../specs/2026-12-21-mod05-cierre-de-oportunidad.md) §3.

Resuelve la contradicción entre «la transición no se revierte» (Decisión) y «la transición no se fuerza» (enmienda de 2026-10-22), que el código resolvió cerrando el expediente con el suscriptor en prospecto.

- **Etapa 2, regla única:** el expediente solo pasa a `CLIENTE_ACTIVO` cuando el suscriptor puede quedar `ACTIVE`. Las guardas de contacto real y completitud fiscal se evalúan **antes** de la transición, en el disparador manual y en el de MOD13. Si una falla, el expediente no cambia de etapa.
- **Disparador de MOD13:** con una guarda fallida registra «activación comercial pendiente» con su causa y no mueve el expediente. El servicio de red queda `ACTIVE` (ADR-098 D7 no cambia).
- **Reintento:** al completarse los datos del suscriptor, MOD05 reintenta la etapa 2 sin intervención y actualiza el estado comercial del aprovisionamiento.
- **Disparador manual:** pasa a ser una excepción con permiso propio y motivo auditado.
- **«No se revierte»** se conserva para la etapa 1 (`LISTO_PARA_INSTALACION`) y para fallos inesperados de la etapa 2, que siguen registrándose para reintento operativo.

## Referencias

- `docs/prds/PRD-MOD05-CRM-SUBSCRIBERS-FASE-03-v1.0.md`
- `docs/prompts/PROMPT-MOD05-SUBSCRIBERS-FASE-03-v1.0.md`
- `docs/hlds/HLD-MOD05-ARQUITECTURA-v2.0.md`
