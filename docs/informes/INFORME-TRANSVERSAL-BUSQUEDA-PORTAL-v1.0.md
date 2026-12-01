# INFORME — Búsqueda global del portal

| Campo | Valor |
| --- | --- |
| **Fecha** | 2026-11-30 |
| **Decisión** | [ADR-119](../adrs/ADR-119-Busqueda-Global-del-Portal-sobre-PostgreSQL.md) (Aprobado 2026-11-30) |
| **Spec** | [2026-11-30-portal-busqueda-global-ux](../specs/2026-11-30-portal-busqueda-global-ux.md) v1.1 (Aprobada) |
| **Plan** | [2026-11-30-portal-busqueda-global](../plans/2026-11-30-portal-busqueda-global.md) |
| **Estado** | Ola 1 (capa 0) en G6 · sin commit · olas 2 y 3 pendientes |

## Ola 1 — capa 0

**Entrega** (CA-1 a CA-15 y CA-44, sin backend nuevo):

- Sin documento, teléfono ni correo en subtítulos, resaltados, `aria-label` ni URLs; el resaltado solo en el título y sin parsear HTML del título.
- Texto corrupto («M?dulos», separadores «?») retirado; «Ir a» sale de `portal-nav.ts` con el filtro de rol y permiso del menú. `PORTAL_SEARCH_MODULES`, `highlightMatch` y `withSearchFallback` retirados.
- Solo se consultan los listados que el rol ve; un 403 omite el grupo; 5xx, red o tiempo marcan error en ese grupo con «Reintentar»; el tiempo máximo se conserva al cancelar.
- Un combobox y un listbox según APG, con `aria-activedescendant`, región en vivo única, Enter diferido (DEC-1) y `scrollIntoView`.
- Móvil con `ShellSearchSheet`: diálogo modal, trampa de foco y retorno al botón «Buscar».
- 3 caracteres mínimos y 250 ms de espera. Etiquetas en español, sin enums crudos.
- DEC-4: el grupo Usuarios sale de la búsqueda hasta la capa 1 (la lista no abre por id); el módulo sigue en «Ir a».

**Evidencia**

| Gate | Resultado |
| --- | --- |
| Lint `@iwana/portal` | 0 errores (42 avisos previos, ninguno en archivos de la ola) |
| Typecheck `@iwana/portal` | Sin errores |
| Pruebas `@iwana/portal`, jest directo sin Turbo, `--maxWorkers=2` | Suites 468 → 472 · Tests 5460 → 5543 · Skipped 1 → 1. Única falla en la corrida completa: guardia `jest-context-mocks-stable` sobre el spec nuevo `TopHeader.search.spec.tsx`; corregida y repetida: guardia, búsqueda, `TopHeader` y arquitectura 8/8 suites, 84/84 tests |
| `c3-no-token-storage` | Verde |
| Sin PII en logs ni storage en `components/search/` | 0 coincidencias |
| `test-change-reviewer` | Sin ajuste que oculte regresión. Cerró 6 huecos, dos de ellos defectos: título con `<mark>` literal pintado como resaltado y 401 que dejaba `aria-busy` |
| OpenAPI y migraciones | No aplican: sin backend |

Los conteos del paquete incluyen pruebas nuevas de otras sesiones (`nav-counters`, Sidebar, Dashboard) que no son de esta ola.

**Líneas:** +1894 / −969 en archivos modificados y 949 en archivos nuevos (`search-model.ts`, `search-view.ts` y tres specs).

**Atajos:** el `<mark>` del título copia las clases de `SearchHighlight` porque ese componente solo acepta HTML; candidato a primitive de `@iwana/ui` (ds-owner). Popover con `rounded-[28px]` y sombra arbitrarios hasta que ds-owner resuelva §13 de la spec.

**Omitido y riesgo:** sin evidencia visual en navegador (requiere sesión de tenant); contraste verificado por clases, no medido; borde del campo en `gray-100` bajo 3:1 (fuera de los CA); el término de Oportunidades sigue en la URL del GET de su listado hasta la capa 1.
