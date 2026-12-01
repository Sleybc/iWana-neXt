# Spec UX — Menú lateral del portal: reagrupación por área de trabajo (fase 1)

| Campo         | Valor                                                                                                                                                                                    |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Versión**   | 1.0                                                                                                                                                                                      |
| **Estado**    | Aprobado (operador, 2026-11-30)                                                                                                                                                          |
| **Autor**     | AI-EM-ARCH con análisis de AI-PROD-UX y AI-DS-OWNER                                                                                                                                      |
| **Módulo**    | Shell portal (`apps/portal`)                                                                                                                                                             |
| **Identidad** | [Firma iWana](./2026-07-12-firma-iwana-diseno-visual-design.md) — aside blanco + barra lima; navy descartado ([contrato superado](./2026-08-11-sidebar-azul-noche-ds-contrato.md))       |
| **Enmienda**  | [2026-08-20](./2026-08-20-portal-nav-administracion-comercial-usuarios-design.md) §3.1 y [2026-08-28](./2026-08-28-mod00-convergencia-nav-gates-ux.md) §1.2 (nota de grupos) y CA-NAV-09 |
| **Plan**      | [2026-11-30-portal-sidebar-reagrupacion-fase1](../plans/2026-11-30-portal-sidebar-reagrupacion-fase1.md)                                                                                 |

## 1. Problema

- El grupo «Menú» mezcla 8 ítems de venta, campo, atención y cumplimiento sin un orden de trabajo.
- Privacidad (cumplimiento, Ley 1581) aparece entre la operación diaria.
- Hay iconos repetidos: `Users` en Suscriptores y Usuarios, y `HandCoins` en Pagos y Comercial. Al colapsar el menú no se distinguen.
- El ítem activo casi no se distingue: fondo a 1,06:1, barra lima a 2,01:1 y el mismo peso que los demás ítems. Los iconos inactivos `gray-400` dan 2,54:1 y no llegan a 3:1 (WCAG 1.4.11).
- Los atajos de la búsqueda global son una lista fija de 7 enlaces. Algunos no los puede abrir el rol y faltan ítems del menú, lo que incumple UX-NAV-01.

## 2. Decisión

Se reagrupa sin cambiar nombres de ítem, rutas, permisos ni techos de rol. El mapeo de permisos de la spec MOD00 §1.2 sigue congelado.

```text
Inicio                     (sin encabezado)
Ventas y atención          Oportunidades · Suscriptores · Mesa de ayuda
Campo                      Programación · Operaciones · Inventario
Red                        Aprovisionamiento · Routers · Redes IPv4 · Ajustes de red
Facturación                Facturas · Pagos
Administración             Configuración · Usuarios · Comercial · Privacidad
```

- **Campo** sigue el vocabulario vigente: «Operaciones de campo» y «Técnico en campo».
- **Comercial** se queda en Administración, como fijó la spec del 2026-08-20.
- **Aprovisionamiento** abre Red porque es el paso que sigue a la instalación.

**Iconos únicos** (lucide-react 0.577): Suscriptores `UserRound`, Usuarios `UserCog`, Pagos `Wallet`, Comercial `Tags`. El resto se conserva.

**Aspecto** (dirección A de AI-DS-OWNER; solo tokens existentes):

| Estado              | Receta                                                                                                                        |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Reposo              | `text-gray-600`, icono `text-gray-500`, `font-medium`                                                                         |
| Hover               | `bg-iwana-surface-soft text-iwana-primary`, icono `text-iwana-primary`                                                        |
| Activo              | `bg-iwana-surface-soft font-semibold text-iwana-primary`, barra lima, icono `text-iwana-secondary-700`, `aria-current="page"` |
| Foco                | `interactiveFocusClassName`                                                                                                   |
| Encabezado de grupo | `text-gray-500`, alineado con el contenido del ítem                                                                           |
| Aside               | borde derecho `border-transparent` (enmienda §5; la fase 1 lo dejó en `border-gray-200`)                                      |
| Colapsado           | separador `border-gray-200` entre grupos en lugar del encabezado                                                              |

Si hace falta, el radio pasa a `rounded-xl`, el valor de la consola de plataforma.

**Búsqueda global:** los atajos salen de la misma lista de ítems del menú y muestran solo los que el rol ve, con las mismas etiquetas (UX-NAV-01). El encabezado ya tiene el buscador visible y no se duplica en el menú.

## 3. Fuera de alcance (fase 2 o escalación)

- Contadores de pendientes: falta decidir la fuente de los conteos.
- `Tooltip` en `@iwana/ui` para el menú colapsado.
- `NavItem` compartido con `apps/web`, que requiere ADR.
- Fijados y sección «Más».
- Fusionar Ajustes de red con Configuración.
- Fondo azul noche.

## 4. Criterios de aceptación

1. Given un ADMIN con todos los permisos, When abre el portal, Then ve Inicio y los cinco grupos en el orden de §2, y cada `href` es igual al de antes.
2. Given un rol con solo Programación y Operaciones, When carga el menú, Then ve un único encabezado, «Campo», y ningún otro encabezado está en el DOM.
3. Given los permisos en carga, When se pinta el menú, Then los skeletons ocupan lugares estables y ningún ítem aparece para luego ocultarse (CA-NAV-03/04).
4. Given el menú completo, When se comparan los iconos, Then ninguno se repite (prueba automática).
5. Given el menú colapsado, When se muestra, Then hay un separador entre grupos y cada ítem conserva su nombre accesible y su foco.
6. Given el ítem activo, When se mide, Then el texto va en semibold y el icono contrasta ≥ 3:1 con su fondo. El icono inactivo contrasta ≥ 3:1 sobre blanco.
7. Given un viewport menor a 1024 px o uso de teclado, When se navega, Then Tab sigue el orden visual, los objetivos miden ≥ 44 px y Escape cierra el drawer.
8. Given un rol sin `users.read`, When abre la búsqueda global, Then no ve el atajo Usuarios. Todo atajo visible usa la misma etiqueta que el menú.

## 5. Enmienda 2026-12-01 — Grupos plegables y aside sin borde

Aprobada por el operador tras revisar el estable (`1215d995`).

**Aside.** Vuelve a `border-transparent` en claro y oscuro: la línea gris separaba el menú del contenido y se veía peor que antes.

**Grupos plegables** (opción «abierto solo el actual»):

| Aspecto | Regla |
| --- | --- |
| Alcance | Los cinco grupos con encabezado. Inicio queda siempre visible |
| Estado inicial | Sin preferencia guardada, solo está abierto el grupo que contiene la ruta actual. En Inicio, todos recogidos |
| Interacción | El encabezado es un `button` con chevron, `aria-expanded` y `aria-controls`. Clic, Enter o Espacio alterna el grupo. Los grupos son independientes: abrir uno no cierra otro |
| Preferencia | Los grupos que el usuario abre o cierra se recuerdan en `localStorage` (preferencia sin token, ADR-081 lo admite) |
| Ruta actual | Al cargar o al navegar a un ítem de un grupo recogido, por enlace o búsqueda, ese grupo se abre: el sistema nunca oculta el ítem activo. El usuario sí puede recoger el grupo actual a mano; se reabre en la siguiente carga o navegación a ese grupo |
| Contadores | Un grupo recogido con un ítem con contador > 0 muestra el punto de la fase 2 en su encabezado, y su nombre accesible es «{grupo}, con pendientes» |
| Menú colapsado (`lg:`) | No hay plegado: se ven todos los iconos con el separador entre grupos, como hasta ahora |
| Drawer móvil | Mismo comportamiento que el menú expandido |
| Movimiento | Solo gira el chevron, con `motion-safe`. Sin animación de altura |
| Sin permisos | Un grupo sin ítems visibles no se pinta, igual que antes |

**Criterios de aceptación**

9. Given un ADMIN sin preferencia guardada en `/dashboard/network/routers`, When carga el menú, Then solo «Red» está abierto y los demás encabezados tienen `aria-expanded="false"`.
10. Given un grupo recogido, When se pulsa su encabezado, o se enfoca y se pulsa Enter o Espacio, Then se abre sin cerrar los demás, y tras recargar sigue abierto.
11. Given «Campo» recogido por el usuario, When navega a `/dashboard/operations`, Then «Campo» se abre y el ítem activo es visible.
12. Given «Ventas y atención» recogido y Mesa de ayuda con contador 3, When se pinta el menú, Then el encabezado muestra el punto y su nombre accesible es «Ventas y atención, con pendientes».
13. Given el menú colapsado en escritorio, When se muestra, Then todos los iconos visibles están presentes aunque su grupo esté recogido en la preferencia.
14. Given el aside, When se mide su borde derecho, Then es transparente en claro y oscuro.
