# INFORME — Menú lateral del portal: reagrupación por área de trabajo (fase 1)

| Campo | Valor |
| --- | --- |
| **Fecha** | 2026-11-30 |
| **Spec** | [2026-11-30-portal-sidebar-reagrupacion-ux](../specs/2026-11-30-portal-sidebar-reagrupacion-ux.md) |
| **Plan** | [2026-11-30-portal-sidebar-reagrupacion-fase1](../plans/2026-11-30-portal-sidebar-reagrupacion-fase1.md) |
| **Estado** | G6 en GO; captura visual pendiente |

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

- **Captura en navegador:** sin hacer. La base de desarrollo no tiene ninguna empresa (`public.tenants` vacía), así que el portal no admite inicio de sesión.
- **Sin verificar:** modo oscuro, drawer móvil y densidad de los 17 atajos de búsqueda.
- **Fase 2:** contadores de pendientes, `Tooltip` para el menú colapsado y `NavItem` compartido con `apps/web` (este último requiere ADR).
- **Riesgo:** la sesión de búsqueda global ([plan](../plans/2026-11-30-portal-busqueda-global.md)) reescribirá `GlobalSearch*` sobre `portal-nav.ts`. Esa sesión espera este commit (su gate G-A).
