# INFORME-MOD10-ASSURANCE-FIX-COMENTARIO-INTERNO-v1.0

**Versión:** 1.0
**Fecha:** 2026-12-11
**Identificador:** AI-EM-ARCH (modo Orquestador + ejecución delegada)
**Módulo:** MOD10 — Service Assurance
**Tipo:** Fix de privacidad (riesgo 218 del contrato `docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md`)

---

## 1. Contexto y causa

El redactor de comentarios del caso (`AssuranceTicketDetail.tsx`) arrancaba con «Interno» desmarcado y volvía a desmarcarse tras enviar y tras cada recarga del caso. El servidor también tomaba la ausencia de `isInternal` como visible (`.default(false)` en el DTO, `?? false` en el servicio, `DEFAULT FALSE` en la columna). Un clic omitido dejaba una nota interna visible.

Alcance real (sec-eng, solo lectura): hoy ningún suscriptor ve comentarios, porque no hay canal hacia el cliente (PRD-MOD10 lo deja fuera de alcance). «Visible» significa legible por técnicos y contratistas asignados. Severidad: **Alta, latente Crítica**, porque los comentarios no se editan y todos los guardados como visibles se publicarían el día que exista ese canal. El texto del riesgo 218 en el contrato exagera el alcance actual y debe corregirse por el cauce de la ola visual.

## 2. Decisión

Corrección separada de la ola visual, aprobada por el usuario el 2026-12-11. Falla cerrado en servidor y pantalla:

- **Servidor:** `isInternal` obligatorio en JSON y multipart (ausente o inválido → 400 `VALIDATION_ERROR`). Crear `isInternal: true` sin `ASSURANCE_TICKETS_INTERNAL_COMMENTS_READ` → 403 `INTERNAL_COMMENTS_FORBIDDEN` (`comment-visibility.ts`, `assertCanCreateInternal`). OpenAPI actualizado.
- **Portal:** el redactor arranca y vuelve a «Interno»; se reinicia solo al cambiar de caso, así que una recarga ya no borra el borrador. El destino escrito va enlazado por `aria-describedby`. Sin el permiso de leer internos, con permisos ya resueltos, no hay casilla y se envía `false`. Con permisos cargando o degradados se envía `true` y el servidor decide.
- **E2E:** SUPPORT recibe `internal_comments.read`, como en su plantilla real; los simuladores responden 400 si falta el campo.

Fuera de alcance: el selector «Nota interna / Respuesta al cliente» y el color del canal (ola visual, §3.22/§3.36); la confirmación o ventana de deshacer (riesgo 61), obligatoria antes de construir cualquier canal hacia el cliente, junto con tratar como internos los comentarios guardados antes; la migración `DEFAULT TRUE` de la columna, opcional porque ningún camino depende ya de ese valor.

**Requiere ADR:** No · **Requiere CTO:** No.

## 3. Revisiones

| Revisión | Veredicto |
| --- | --- |
| sec-eng | Aprobado con observaciones. M-1, B-1, B-2 e I-1 quedaron corregidos en la segunda ronda |
| test-change-reviewer | Sin aserciones borradas ni debilitadas. H1 (permisos sin cargar fallaban abierto), H2, H3, H4 y H5 quedaron corregidos en la tercera ronda |

M-1 solo aplica a perfiles personalizados: la plantilla estándar de técnico no tiene `manage_assigned` y el guard la rechaza antes (`SUSPENSION_CEILINGS` es un techo, no una concesión).

## 4. Evidencia de gates

| Gate | Estado | Evidencia |
| --- | --- | --- |
| G6 — calidad | **GO** | Ver §5 (gate del commit sobre el índice aislado) |
| G6.5 | **GO** | Push `9069e6d1..77fb0d29` (merge de `22713d69` con la release v0.1.1). CI `48819245222` success: 12 jobs, incluidos E2E portal e Integration; E2E Web Admin Smoke `48819245171` success |

## 5. Gate del commit

Caso C de ADR-107 D6: la API, sin cambios ajenos, se verificó en el árbol; el portal se verificó con stash `--keep-index`, porque había cambios ajenos en `portal-ui.tsx`, que assurance importa. El pop fue limpio, sin archivos parcialmente en el índice.

| Paquete | Lint | Typecheck | Tests (Turbo `--force`) |
| --- | --- | --- | --- |
| `@iwana/api` | 0 errores, 6 avisos previos | OK | 748/748 suites · 10 874 pasan · 11 omitidas |
| `@iwana/portal` | 0 errores, 42 avisos previos | OK | 498/498 suites · 6 113 pasan · 1 omitida |

Integración Postgres de assurance y `text-erasure-sweep`: 14 suites · 136 tests pasan. Documentos: `audit:adr-citations` BLOQUEANTE: 0, `audit:doc-locations` sin hallazgos. `pnpm install --frozen-lockfile` OK.

## 6. Atajos y deuda

- E2E `portal-assurance.spec.ts` y `portal-assurance-adjuntos.spec.ts`: no se ejecutaron en local; pasaron en el CI del tren (job «E2E portal» de `48819245222`).
- El spec de integración HTTP usa la matriz real de permisos con los guards simulados; el guard de producción no se ejerce.
- No se midió cuántos comentarios ya están guardados como visibles por tenant. Hace falta antes de abrir un canal hacia el cliente.
