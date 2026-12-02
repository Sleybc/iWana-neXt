# Spec UX — Menú lateral del portal: contadores de pendientes y Tooltip (fase 2)

| Campo           | Valor                                                                              |
| --------------- | ---------------------------------------------------------------------------------- |
| **Versión**     | 1.0                                                                                |
| **Estado**      | Aprobado (operador, 2026-11-30), incluida la dependencia `@radix-ui/react-tooltip` |
| **Autor**       | AI-EM-ARCH, con análisis de AI-PROD-UX, AI-DS-OWNER y AI-SR-FULL                   |
| **Antecedente** | [Fase 1](./2026-11-30-portal-sidebar-reagrupacion-ux.md) (`b1f4f095`)              |
| **Plan**        | [2026-11-30-portal-sidebar-fase2](../plans/2026-11-30-portal-sidebar-fase2.md)     |

## 1. Alcance

1. Contadores de pendientes en 4 ítems del menú.
2. `Tooltip` en `@iwana/ui` para el menú colapsado, que sustituye al `title` nativo.
3. Corrección del enlace de la fila `cases-breached` de la cola del inicio, que hoy apunta a `slaBreachStatus=AT_RISK`, el mismo filtro que «casos en riesgo».

**Fuera de alcance:**

- `NavItem` compartido con `apps/web`: requiere ADR.
- Contadores en Oportunidades y Operaciones: no tienen fila en la cola, así que su número no coincidiría con nada visible.
- Endpoint agregado de contadores.
- Migrar los demás tooltips hechos a mano.

## 2. Contadores

**Regla.** Un ítem lleva contador solo si tiene una fila de severidad «En riesgo» en la cola «Requiere tu atención» (`dashboard-attention-queue.ts`). El menú y la cola calculan el número con **la misma función**, así que el valor es idéntico.

| Ítem              | Fila de la cola       | Cuenta                                    | Roles (según la composición del inicio) |
| ----------------- | --------------------- | ----------------------------------------- | --------------------------------------- |
| Mesa de ayuda     | `cases-breached`      | Casos que superaron su tiempo de atención | ADMIN, NOC, SUPPORT                     |
| Programación      | `visits-overdue`      | Visitas vencidas sin cerrar               | ADMIN, NOC, SUPPORT                     |
| Aprovisionamiento | `provisioning-failed` | Servicios que quedaron sin aprovisionar   | ADMIN, NOC                              |
| Comercial         | `offers-at-risk`      | Ofertas en riesgo                         | ADMIN, SALES                            |

**Fuente.** Los resúmenes que cada módulo ya publica para el inicio, leídos desde un contexto compartido en el layout del dashboard.

- Se piden solo las fuentes de las filas que el rol tiene autorizadas y cuyo ítem es visible por permiso efectivo. Se usa el mismo criterio que `resolveDashboardDataSources`.
- Sin endpoint nuevo y sin ADR (HLD-MOD02 v3 §1).
- Cada endpoint aplica sus propios `@Roles` y `@Permissions`.

**Ciclo de vida.**

- Carga al montar el layout.
- Revalida al volver a la pestaña si el dato tiene más de 60 s, igual que `permissions-context`.
- Sin sondeo y sin refetch por navegación.
- Mientras revalida conserva el último valor.
- Si el inicio ya tiene datos frescos, no se duplican las peticiones.

**Presentación** (contrato de AI-DS-OWNER):

| Caso                                            | Regla                                                                                                                                                                        |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Valor > 0                                       | `Badge` variante `primary` con `tabular-nums`, a la derecha (`ml-auto`). «99+» si pasa de 99                                                                                 |
| Valor 0, cargando, error, 403 o fuente no leída | Sin badge, sin «0» y sin skeleton                                                                                                                                            |
| Menú colapsado                                  | Punto de 8 px sobre el icono, `iwana-primary-500` (oscuro: `iwana-primary-300`) con `ring-2 ring-white` (oscuro: `ring-dark-surface-2`). Sin número                          |
| Nombre accesible                                | «{ítem}, {título de la fila}», con el título singular o plural de la cola. Ejemplo: «Mesa de ayuda, 3 casos superaron su tiempo de atención». Con 0, solo el nombre del ítem |
| Badge y punto                                   | `aria-hidden`. Sin `aria-live`                                                                                                                                               |
| Activo con contador                             | Barra lima + badge. El badge no cambia de variante                                                                                                                           |

## 3. Tooltip (`@iwana/ui`)

Se basa en `@radix-ui/react-tooltip`, misma familia que `react-popover`, aprobada por el operador.

| Aspecto        | Contrato                                                                                                                                                                    |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API            | `<Tooltip label side? align?>{trigger}</Tooltip>`, con `asChild`. `TooltipProvider` en el shell del portal                                                                  |
| Retrasos       | Hover: 500 ms para abrir y 300 ms al saltar entre ítems. Foco por teclado: inmediato. Cierre: sin retraso                                                                   |
| Cierre         | Escape lo cierra. Persiste con hover o foco (WCAG 1.4.13). Sin contenido interactivo dentro                                                                                 |
| Táctil         | No se abre. El colapso solo existe en `lg:`                                                                                                                                 |
| Accesibilidad  | Si `label` coincide con el nombre accesible del trigger, no añade descripción: la prueba exige `toHaveAccessibleDescription('')`                                            |
| Posición       | `side="right"`, `sideOffset` 8, `collisionPadding` 8, `z-(--z-popover)`                                                                                                     |
| Estilo         | Claro: `bg-iwana-primary` y texto blanco. Oscuro: `bg-gray-50` y texto `iwana-primary`. `rounded-md`, `text-xs`, `font-medium`, `--shadow-iwana-lg`, animación de `Popover` |
| Uso en el menú | Solo con el menú colapsado. Retira el `title` nativo del ítem                                                                                                               |

## 4. Corrección de `cases-breached`

La fila «X casos superaron su tiempo de atención» debe abrir la lista de Mesa de ayuda filtrada por casos vencidos (`SlaBreachStatus` `*_BREACHED`), no por `AT_RISK`.

Si la lista no admite ese filtro, el enlace queda como está y se reporta. Ampliar el filtro de la lista no entra en esta fase.

## 5. Criterios de aceptación

1. Given un ADMIN con `breachedCount` = 3, When ve el inicio y el menú, Then la cola y «Mesa de ayuda» muestran 3, y una prueba comprueba que ambos salen de la misma función.
2. Given un contador en 0, o una fuente en error, cargando o sin leer, When se pinta el menú, Then no hay badge ni «0».
3. Given un rol sin el permiso del ítem o sin la fila en su composición (por ejemplo SUPPORT en Aprovisionamiento), When carga el menú, Then no hay contador de ese ítem y **no se pide su fuente**.
4. Given TECHNICIAN, CONTRACTOR o AUDITOR, When carga el menú, Then no ve contadores ni se piden fuentes.
5. Given un contador, When un lector de pantalla enfoca el ítem, Then lee «{ítem}, {título de la fila}».
6. Given el menú colapsado con pendientes, When se muestra, Then hay un punto sin número y el nombre accesible conserva la cifra.
7. Given el menú colapsado, When el ítem recibe foco por teclado, Then el tooltip con su nombre aparece al instante, Escape lo cierra sin perder el foco, y no queda `title` nativo ni descripción duplicada.
8. Given la fila `cases-breached`, When se pulsa, Then abre la lista filtrada por casos vencidos (o queda reportado por qué no).

## 6. Avisos en la barra superior (2026-12-02)

La barra superior comparte el proveedor y el aviso de iWana del menú lateral. Los avisos de los botones de menú, inicio, búsqueda móvil, tema, notificaciones y menú de usuario se muestran debajo del control. El aviso de tema anuncia la acción disponible y cada control conserva su navegación, panel o cambio de tema.
