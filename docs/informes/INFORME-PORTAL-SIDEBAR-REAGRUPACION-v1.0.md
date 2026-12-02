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

- **Despliegue al estable:** commit `8389a461`. Solo se actualizó el portal (`886124c2` → `8389a461`). API, worker y web siguen en `b1f4f095`. Backup y acta en `/var/backups/iwana/pre-8389a461/`.
- **Despliegue de `1215d995` (2026-12-01):** api, worker, web, portal y migrador pasan a `1215d995`. El estable corría `1325c205`, de otra sesión. Sin migraciones pendientes. Backup y acta en `/var/backups/iwana/pre-1215d995/`. CA-11: 93/93. En Chrome, el menú de la fase 2 se mantiene y la búsqueda global responde.
- **Revisión en el navegador** (ADMIN):
  - Ningún ítem muestra contador, porque el estable no tiene pendientes «En riesgo». Es el comportamiento esperado con 0.
  - Con el menú colapsado, el tooltip aparece al pasar el ratón.
- **Sin verificar:**
  - Badge y punto con datos reales, porque el estable no tiene pendientes.
  - El enlace de `cases-breached` en el navegador.
  - Contraste del punto en modo oscuro, E2E y lector de pantalla real.
- **Dependencia:** se instaló la 1.2.8 y no la 1.4.1, para no traer 21 paquetes Radix nuevos. Revisarlo cuando se actualice la familia Radix.
- **Pendiente:** el `NavItem` compartido con `apps/web` (requiere ADR) y la migración de los tooltips hechos a mano de `Select` y `DailyTimelineHoverHint`.

## Enmienda 2026-12-01 — Grupos plegables y aside sin borde

[Spec §5](../specs/2026-11-30-portal-sidebar-reagrupacion-ux.md). Pedida por el operador al revisar el estable.

- **Aside:** vuelve a `border-transparent`. La fase 1 lo había dejado en `border-gray-200`.
- **Grupos plegables:**
  - Opción «abierto solo el actual». El encabezado es un `button` con `aria-expanded`.
  - La preferencia se guarda en `localStorage` con la clave `iwana-portal-sidebar-groups`.
  - El grupo de la ruta activa se abre al cargar y al navegar. El usuario puede recogerlo a mano.
  - Si un grupo recogido tiene pendientes, muestra el punto.
  - Con el menú colapsado no hay plegado.
- **Ids de grupo:** `portal-nav.ts` añade un `id` estable a cada grupo. Es solo una adición.

| Gate | Resultado |
| --- | --- |
| Lint y typecheck de `@iwana/portal` | 0 errores (42 avisos previos, ninguno en `layout/`) |
| Pruebas de `@iwana/portal`, sin caché | 471/5528 → 472/5603, 1 skipped (línea base). Después, +2 pruebas en `Sidebar.spec` |
| `test-change-reviewer` | Sin regresión. Los 4 refuerzos pedidos están aplicados; la regla del grupo actual quedó decidida en la spec |
| E2E | Ninguno navega por los grupos del menú; no se ejecutaron |

**Despliegue:** solo se actualizó el portal, que pasó de `1215d995` a `a849b8e2`. api, worker, web y migrador recibieron también el tag `a849b8e2` sobre la misma imagen. En Chrome (ADMIN, `/dashboard/network/routers`):

- solo «Red» abierto;
- borde derecho `rgba(0, 0, 0, 0)`;
- «Campo» se abre y se recoge con un clic, y la preferencia se guarda.

**Sin verificar y riesgo:**
- Falta un E2E que mida la ocultación y el borde; hoy solo están verificados en Chrome a mano. Tampoco se verificó el punto de un grupo recogido con datos reales.
- Al recargar con una preferencia guardada, el grupo se abre un instante después de hidratar. Así se evita el desajuste de hidratación.
- **G6.5 de `38fcad31`: rojo.** Run CI `46682037533`; E2E Web Admin Smoke `46682037540` en success. Fallan 8 capturas `toHaveScreenshot` de `portal-settings-access-ui` y `portal-settings-organization-ui` (tablet y desktop, claro y oscuro), con ~840 px distintos, todos en la columna del aside. Es el cambio visual aprobado del menú; la revisión de pruebas no había incluido las capturas. Corrección: baselines Linux tomados de los artefactos del CI, igual que en `01384b7c`. En local pasan 22/22 dos veces con la configuración del CI.
- **G6.5 de `529c40b2`: verde.** Run CI `46686278480`, 12 jobs en success; E2E Web Admin Smoke `46686278470` en success. Incluye `d6a44d58` (`next-env.d.ts` fuera de git).
- **Despliegue de `529c40b2`:** portal y web se reconstruyeron desde un clon limpio, sin `next-env.d.ts`; api, worker y migrador solo se reetiquetaron. API sana y CA-11 93/93. En Chrome, en `/dashboard/settings` solo está abierto «Administración» y el borde es transparente. `stable.env` queda en `IMAGE_TAG=529c40b2`.
- **Pendiente:** las 8 referencias `-chromium-win32` equivalentes se regeneran en el puesto Windows.

La barra superior adopta el mismo aviso con el proveedor del menú lateral. [Contrato de avisos del portal](../specs/2026-11-30-portal-sidebar-contadores-tooltip-ux.md#6-avisos-en-la-barra-superior-2026-12-02).
