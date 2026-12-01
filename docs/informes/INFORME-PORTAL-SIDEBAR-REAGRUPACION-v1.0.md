# INFORME — Menú lateral del portal: reagrupación por área de trabajo (fase 1)

| Campo | Valor |
| --- | --- |
| **Fecha** | 2026-11-30 |
| **Spec** | [2026-11-30-portal-sidebar-reagrupacion-ux](../specs/2026-11-30-portal-sidebar-reagrupacion-ux.md) |
| **Plan** | [2026-11-30-portal-sidebar-reagrupacion-fase1](../plans/2026-11-30-portal-sidebar-reagrupacion-fase1.md) |
| **Estado** | G6 en GO · desplegado en el estable LAN (`b1f4f095`) y revisado en el navegador · sin push |

## Entrega

- **Grupos nuevos:** Inicio, Ventas y atención, Campo, Red, Facturación y Administración. Privacidad pasa a Administración.
- **Sin cambios:** rutas, permisos y techos de rol.
- **Iconos:** ninguno se repite. Suscriptores `UserRound`, Usuarios `UserCog`, Pagos `Wallet`, Comercial `Tags`.
- **Ítem activo:** texto en semibold e icono `iwana-secondary-700`, con contraste de 4,53:1.
- **Iconos inactivos:** pasan de `gray-400` (2,54:1) a `gray-500` (4,83:1).
- **Aside y colapsado:** borde derecho visible y separador entre grupos al colapsar.
- **Lista común:** `apps/portal/src/components/layout/portal-nav.ts` contiene la lista del menú y la única copia de la lógica de visibilidad. Los atajos de la búsqueda global salen de ella y solo muestran lo que el rol ve (UX-NAV-01).
- **Código retirado:** `badge` y `disabled` de `NavItem`, que ningún ítem usaba.

## Evidencia

| Gate | Resultado |
| --- | --- |
| Lint `@iwana/portal` | 0 errores (42 avisos previos, ninguno en archivos tocados) |
| Typecheck `@iwana/portal` | Sin errores |
| Pruebas `@iwana/portal`, sin caché de Turbo | Suites 468 → 468 · Tests 5452 → 5460 · Skipped 1 → 1 |
| Specs afectadas repetidas tras el incidente del stash | 2 suites, 40/40 |
| `test-change-reviewer` | Sin regresión. Cerró dos huecos: rol con solo Privacidad y color del icono inactivo |
| OpenAPI y migraciones | No aplican: sin backend |

Líneas en `apps/portal`, sin contar `next-env.d.ts`:

| | Añadidas | Quitadas |
| --- | --- | --- |
| Producción | 282 | 280 |
| Specs | 172 | 2 |

Incidente: `gate-verifier` hizo un `git stash` por error y lo revirtió en unos 2 s. El árbol quedó idéntico, así que repetí las suites afectadas.

## Omitido, sin verificar y riesgo

- **Despliegue al estable** (runbook §1.3, paso 8, a cargo de plat-ops):
  - api, worker, portal y migrador pasan de `7f0e31a2` a `b1f4f095`; web, de `a34b2ce7` a `b1f4f095`. nginx no cambia.
  - Se arrastran las migraciones tenant 223 y 224 (PQR/CUN) de commits anteriores.
  - Backup y acta en `/var/backups/iwana/pre-b1f4f095/`. CA-11: 93/93.
- **Revisión en el navegador** (estable, rol ADMIN), con resultado correcto:
  - Menú expandido y colapsado: grupos en el orden de §2 de la spec, separadores e iconos únicos.
  - Modo oscuro.
  - Los 17 atajos de búsqueda, en el orden del menú y legibles en 5 filas.
  - La base de desarrollo local no tiene empresas (`public.tenants` vacía), por eso la revisión se hizo en el estable.
- **Sin verificar:** drawer móvil, roles distintos de ADMIN en el navegador (solo cubiertos por pruebas) y la API `7f0e31a2` contra el esquema nuevo, que importa para revertir.
- **Riesgo:** la sesión de búsqueda global ([plan](../plans/2026-11-30-portal-busqueda-global.md)) reescribirá `GlobalSearch*` sobre `portal-nav.ts`. Esa sesión espera este commit (su gate G-A).

## Fase 2 — Contadores y Tooltip

[Spec](../specs/2026-11-30-portal-sidebar-contadores-tooltip-ux.md) · [Plan](../plans/2026-11-30-portal-sidebar-fase2.md)

### Entrega

- **Contadores en el menú:**
  - Ítems y filas de la cola «En riesgo» que los alimentan:

    | Ítem | Fila de la cola |
    | --- | --- |
    | Mesa de ayuda | `cases-breached` |
    | Programación | `visits-overdue` |
    | Aprovisionamiento | `provisioning-failed` |
    | Comercial | `offers-at-risk` |

  - La cola y el menú comparten la función `attentionCounts`.
  - `nav-counters.tsx` solo pide las fuentes del rol: ADMIN 4, SUPPORT 2, TECHNICIAN/CONTRACTOR/AUDITOR 0. En `/dashboard` reutiliza la caché del inicio y hace 0 peticiones.
  - Revalida al volver a la pestaña si pasaron más de 60 s.
- **`Tooltip` en `@iwana/ui`:**
  - Usa `@radix-ui/react-tooltip` 1.2.8, aprobada por el operador. Reutiliza los Radix que ya trae el popover y es MIT.
  - En el menú colapsado sustituye al `title` nativo, sin descripción duplicada.
- **Corrección:** la fila `cases-breached` enlazaba a `slaBreachStatus=AT_RISK`; ahora enlaza a `?queue=breached`. Es el mismo predicado que `breachedCount` (`assurance-dashboard.service.ts:107` y `tickets.service.ts:555`).

### Evidencia

| Gate | Resultado |
| --- | --- |
| Lint y typecheck de `@iwana/ui` y `@iwana/portal` | Sin errores |
| Pruebas de `@iwana/ui` | 16/184 → 17/188 |
| Pruebas de `@iwana/portal` | 469/5452 → 471/5528. Fallan 4 suites, ninguna de esta fase (detalle abajo) |
| `test-change-reviewer` | Sin regresión. Se cerraron dos huecos: el layout monta los providers, y CA-3 para NOC y SALES |
| `pnpm audit --prod` | Ninguna vulnerabilidad en los paquetes añadidos. Hay 3 altas previas en Zod y joi |
| Lockfile | Coherente (`--frozen-lockfile`) |

Detalle de las 4 suites rojas del portal:

- **De la sesión de búsqueda, código sin commitear:** `search/GlobalSearchResultItem`, `search/search-model` y `jest-context-mocks-stable` (por `TopHeader.search.spec`).
- **Sin relación con el diff:** `operations/use-execution-order-custody`. Falla solo bajo carga; aislada pasa 21/21.

### Omitido, sin verificar y riesgo

- **Sin verificar:** contraste del punto en modo oscuro en el navegador, E2E y lector de pantalla real.
- **Dependencia:** se instaló la 1.2.8 y no la 1.4.1, para no traer 21 paquetes Radix nuevos. Revisarlo cuando se actualice la familia Radix.
- **Pendiente:** el `NavItem` compartido con `apps/web` (requiere ADR) y la migración de los tooltips hechos a mano de `Select` y `DailyTimelineHoverHint`.
