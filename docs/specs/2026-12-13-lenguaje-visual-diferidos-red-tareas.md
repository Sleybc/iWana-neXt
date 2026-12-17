# Spec UX · Lenguaje visual único: flujos diferidos de Red y creación de tareas

**Versión:** 1.2 · **Fecha:** 2026-12-13 · **Autor:** AI-PROD-UX · **Estado:** Aprobado (dueño/CTO, 2026-12-13) para los flujos 1 y 4; flujos 2, 3 y 5 aprobados y trasladados a la fase «Adopción de flujos» (dueño, 2026-12-14)
**Historial:** 1.2 (2026-12-13) el dueño elige la opción C para el flujo 3: pasa a la ola 6 con `FormPage` y la guardia de salida; B12 cubre solo los flujos 1 y 4; sin cambios en los CA. · 1.1 (2026-12-13) aprobación del dueño: alcance de la ola 5 = flujos 1, 3 y 4; flujos 2 y 5 aprobados y diferidos a la ola 6; las 14 decisiones de §8 quedan resueltas con la recomendación; sin cambios en los CA. · 1.0 (2026-12-13) propuesta inicial.
**Bloque:** B1 de la ola 5 (implementa B12, en 5b; ver «Alcance de B12» en §6)
**Contrato congelado:** [`2026-12-08-lenguaje-visual-unico-ds-contrato.md`](2026-12-08-lenguaje-visual-unico-ds-contrato.md) v2.37 (§3.10, §3.13, §3.15, §3.16, §3.28, §3.29) · **Encargo:** [`PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA5-v1.0.md`](../prompts/PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA5-v1.0.md) §B1 · **Informe:** [`INFORME-TRANSVERSAL-LENGUAJE-VISUAL-UNICO-v1.0.md`](../informes/INFORME-TRANSVERSAL-LENGUAJE-VISUAL-UNICO-v1.0.md) (ola 4: B3 Red, B7 y decisiones del dueño) · **Lámina:** [`prototipo_lenguaje_visual_unico.html`](../prototipo/prototipo_lenguaje_visual_unico.html)

Esta spec no escribe código, no define tokens ni cambia API, permisos ni reglas de negocio. Cada flujo cita el código vigente (`archivo:línea`, leído el 2026-12-13 sobre `main`) y lo que el contrato v2.37 ya fija; lo que el contrato no dibuja se marca «no dibujado» y se resuelve por analogía con lo que sí está dibujado.

## 0. Los cinco flujos y reglas comunes

El informe confirma que los «cuatro flujos de §3.29» son: routers en `Dialog md`, «Nueva red IPv4» como página, «Regularizar» con `ConfirmDialog` y motivo, y **detalle de router de solo lectura con edición apilada** (informe, B3 «Para el dueño (B7)»; contrato §3.29 fila 4 de la tabla de propuestas). El quinto es la creación de tareas como página (informe, «Decisiones del dueño y v2.36»).

| #   | Flujo                   | Resultado                                                                                          | Rutas                                                                                       |
| --- | ----------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| 1   | Routers: crear y editar | `Dialog md` sobre el listado                                                                       | `/dashboard/network/routers` (sin ruta nueva)                                               |
| 2   | Nueva red IPv4          | Página de formulario                                                                               | `/dashboard/network/ipv4-networks/new` (propuesta)                                          |
| 3   | Regularizar             | Página de formulario + `ConfirmDialog` con motivo                                                  | `/dashboard/network/provisioning/regularize?executionOrderId=…` (propuesta)                 |
| 4   | Detalle del router      | Side peek `lg` de solo lectura; formularios en diálogos apilados                                   | `/dashboard/network/routers?routerId=…` (existe)                                            |
| 5   | Creación de tareas      | `operations/tasks/new` canónica para la tarea; el diálogo de 3 pasos pasa a página de Programación | `/dashboard/operations/tasks/new` (existe) y `/dashboard/scheduling/agenda/new` (propuesta) |

**Reglas comunes (R1 a R12).** Cada flujo las cita por número y no las repite.

| #   | Regla                                                                                                                                                                                                                                                                                                                                                                                                                                             | Fuente                                            |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| R1  | **Capas y foco.** Una sola pila; Escape cierra solo la capa superior. Foco inicial: primer campo editable; en `ConfirmDialog` con motivo, el campo; sin motivo, «Cancelar». Al cerrar vuelve al control pulsado; si era un ítem de menú, al botón que abrió el menú; con destino de respaldo declarado, nunca a `body`. El nombre accesible contiene el texto visible (WCAG 2.5.3) y «Cerrar {título}» no choca con una acción del pie            | §3.16 req. 1-4, v2.35 E1                          |
| R2  | **Velo.** Inerte si hay campos tocados o `busy`; Escape y × cierran, salvo `busy`. Un control propio dentro de una capa (`SearchablePicker`, `OperationsUserPicker`) llama `useMarkTouched`; los del DS (`Select`, `DatePicker`, `Switch`, `SegmentedControl`) ya lo hacen                                                                                                                                                                        | §3.16 req. 5, v2.36                               |
| R3  | **Envío.** Botón que guarda en `aria-disabled` + `aria-busy`, formulario `aria-busy`, cuerpo `inert`, resto de acciones `disabled`; el foco no se mueve; el segundo envío se ignora. Con `busy` no cierran Escape, velo ni ×                                                                                                                                                                                                                      | §3.13 «Botón en carga», §3.16 req. 7              |
| R4  | **Validación.** En diálogo: error en su campo y foco al primero inválido, sin resumen. En página: con 1 error, foco al campo; con 2 o más, `FormErrorSummary` con foco. Un error por blur no abre el resumen                                                                                                                                                                                                                                      | §3.13, §3.16                                      |
| R5  | **Errores.** Mensaje traducido por código, nunca el código ni el detalle técnico. El genérico «Revisa los datos ingresados e intenta nuevamente.» señala un texto que falta. Error del servidor: `Alert error` dentro del diálogo o sobre la primera sección de la página; lo escrito se conserva. El botón de recarga dice «Volver a cargar», nunca «Reintentar»                                                                                 | §3.29 «Errores con mensaje traducido», riesgo 135 |
| R6  | **Éxito.** Si se queda en la pantalla: `Alert success` en la región `role="status"` persistente. Si la pantalla cambia: Toast «{Entidad} creada», foco al `h1` del destino                                                                                                                                                                                                                                                                        | §3.4 «Dónde se avisa el éxito», §3.13             |
| R7  | **Página de formulario.** `FormPage` (`max-w-3xl`, una `Card` por sección) y `FormActionBar`. Guardia de salida: enlaces internos, `beforeunload` y «Cancelar» con cambios abren `ConfirmDialog` «¿Salir sin guardar?» · «Los cambios de este formulario se perderán.» · «Seguir editando» / «Salir sin guardar». El botón «atrás» del navegador pasa por la misma confirmación; si el router no lo permite, se documenta el límite en el informe | §3.13                                             |
| R8  | **`returnTo`.** Solo rutas de una lista blanca por destino, con el patrón de `TaskIntakeClient.tsx:36-44`; cualquier otro valor se descarta. Los filtros del destino viajan en su URL y se conservan                                                                                                                                                                                                                                              | §3.15, §3.19                                      |
| R9  | **Permisos.** Sin el permiso, la acción no se pinta; por la dirección directa, bloque `forbidden` de §3.17. No cambia ningún permiso ni API                                                                                                                                                                                                                                                                                                       | §3.18, §3.29                                      |
| R10 | **390 px.** `Dialog md` en hoja desde abajo (`max-h-[90dvh]`, pie fijo); side peek a pantalla completa; páginas en una columna con la barra de acciones a `flex-1`; objetivos de 44 px con puntero grueso; sin desplazamiento horizontal a 320 px (WCAG 1.4.10)                                                                                                                                                                                   | §3.16, §2.5                                       |
| R11 | **Datos de ejemplo.** Direcciones RFC 5737 (`192.0.2.0/24`, `198.51.100.0/24`, `203.0.113.0/24`), MAC RFC 7042; sin `10.x`, sin `192.168.x`, sin PII                                                                                                                                                                                                                                                                                              | §3.29 riesgo 132                                  |
| R12 | **Vocabulario.** Sentence case, sin siglas ni enums crudos. «Añadir» y «Registrar» pasan a «Agregar» y «Nuevo»; «Gateway» a «Puerta de enlace»; «FQDN» a «nombre de dominio». Nunca «conectado», «sincronizar», «probar conexión», «credencial», «reintentar» ni «SLA» en Red                                                                                                                                                                     | `system-vocabulary-review`, §3.29 «Nombres»       |

---

## 1. Routers en un `Dialog md` (crear y editar)

### 1.1 Estado actual

- Ruta `app/dashboard/network/routers/page.tsx:1-16` → `NetworkRouterCatalogClient`.
- Disparadores: «Registrar router» (`NetworkRouterCatalogClient.tsx:292`, vacío `:359`) y el botón de icono «Editar router {nombre}» por fila (`:232-240`). `openCreate`/`openEdit` en `:161-173`.
- Contenedor: `NetworkRouterDrawer` (`:496-510`) dentro de `NetworkCatalogDrawerFrame.tsx:24-87`, que es un `OperationalSidePeek` con `eyebrow="Catálogo de red"` y pie de «Cancelar» (ghost), «Guardar router» (secondary, solo alta) y primaria «Guardar y añadir red» (en edición «Guardar cambios») (`NetworkRouterDrawer.tsx:241-260`).
- Campos, 6 (`NetworkRouterDrawer.tsx:275-407`): Nombre del router, Dirección de administración, Métodos de control admitidos, Sede física, Nodo comercial y Notas. El contrato dibuja 5, sin Notas.
- Alta con encadenado: `saveRouter` (`:169-227`) llama `onRouterCreated`, que abre el drawer de red (`NetworkRouterCatalogClient.tsx:501-525`). En edición envía solo los campos cambiados con `version` (`:189-213`).
- Activar o desactivar desde la fila se hace sin confirmar (`:191-207`). Es la decisión 4 del dueño del 2026-12-10 y queda en D1-3.

### 1.2 Flujo propuesto

1. **Abrir.** «Nuevo router» (`primary md`, en la cabecera de la página y en el vacío) o «Editar router» (ítem del menú de fila y botón del pie del detalle, flujo 4). Ambos abren el mismo `Dialog size="md"` (36 rem). No se pintan sin `network.catalog.manage`.
2. **Llenar.** Cabecera: título «Nuevo router» / «Editar router», descripción «Define cómo identificar el equipo y dónde opera en la empresa.». Cuerpo en rejilla de dos columnas desde `sm`:

   | Campo                                 | Tipo y regla                                                                                                                                                                              |
   | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | Nombre del router\*                   | `Input`, 120 caracteres                                                                                                                                                                   |
   | Dirección de gestión\*                | `Input mono` (v2.36), 255; ayuda «La dirección con la que se administra el equipo. Es distinta de las redes de los clientes.»                                                             |
   | Métodos de control\* (ancho completo) | Grupo de casillas (`fieldset` + `Checkbox`, §3.2): «Cola simple por IP fija» y «Lista de direcciones PCQ»; ayuda «Elige al menos uno. Las direcciones se configuran a mano en el router.» |
   | Sede                                  | `Select`; opción vacía «Sin sede asociada»; conserva «Cargar más sedes» y la sede inactiva ya asociada                                                                                    |
   | Nodo comercial                        | `Select`; opción vacía «Sin nodo comercial»                                                                                                                                               |
   | Notas (ancho completo)                | `Textarea` de 3 filas, opcional, 1000; ayuda «Opcional. Hasta 1000 caracteres.» (D1-1)                                                                                                    |

3. **Guardar.** Pie: «Cancelar» (`secondary`), y en alta «Guardar router» (`secondary`) y la primaria «Guardar y agregar red» (D1-2); en edición, la primaria «Guardar cambios».
4. **Resultado.**
   - «Guardar router» o «Guardar cambios»: el diálogo se cierra y la región `status` de la página dice «Cambios guardados» · «Router {nombre} guardado.».
   - «Guardar y agregar red»: navega a la página del flujo 2 con `routerId` del router recién creado, y `returnTo` a `/dashboard/network/routers`; el Toast «Router guardado.» sobrevive a la navegación.

### 1.3 Capa, tamaño y foco

| Aspecto         | Valor                                                                                                                                                                                                             |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Capa            | `Dialog size="md"`, 36 rem; bajo 640 px hoja desde abajo con asa (§3.16)                                                                                                                                          |
| Foco inicial    | Nombre del router                                                                                                                                                                                                 |
| Foco de retorno | Al disparador. Si venía de un ítem de menú, al botón que abrió el menú. Si el router ya no está en la página (filtro o paginación), al `h1` «Routers» (`returnFocusFallbackRef`, hoy `listHeadingRef`, `:83,529`) |
| Velo            | Inerte tras tocar cualquier campo, incluidos `Select` de sede y nodo y las casillas (R2)                                                                                                                          |
| Envío           | R3. Mientras guarda, «Cancelar», Escape, velo y × no cierran                                                                                                                                                      |
| Cabecera        | Sin `eyebrow` (decisión B2-1 de la ola 4); × «Cerrar Nuevo router» / «Cerrar Editar router»                                                                                                                       |

### 1.4 Estados

| Estado                        | Comportamiento                                                                                                                                                                                                                                                                                |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cargando sedes y nodos        | `Select` en `aria-busy` con `SkeletonBlock` del alto del campo y `sr-only` «Cargando sedes y nodos…»; el resto del formulario es operable                                                                                                                                                     |
| Error al cargar sedes o nodos | `Alert warning` bajo el campo: «No pudimos cargar las sedes» con «Volver a cargar»; para el nodo, el aviso actual «No pudimos cargar los nodos comerciales. Puedes continuar sin asociar uno.»                                                                                                |
| Validación                    | R4, sin resumen. Textos: «El nombre es obligatorio.», «Elige al menos un método de control.», y para la dirección «Escribe una dirección IPv4 completa, como 203.0.113.11, o un nombre de dominio completo.» (el esquema compartido dice «Debe ser IPv4 o un FQDN válido», que no es visible) |
| Envío                         | R3                                                                                                                                                                                                                                                                                            |
| Error del servidor            | R5. `ROUTER_NAME_IN_USE`: «Ya existe un router con ese nombre. Elige otro nombre.» (con el foco en el nombre). `VERSION_CONFLICT`: «El registro cambió mientras lo editabas. Actualiza la información y vuelve a aplicar tus cambios.»; al cerrar, el listado se vuelve a cargar              |
| Éxito                         | R6: se queda en la pantalla, `Alert success` en la región de la página                                                                                                                                                                                                                        |
| Permisos                      | R9: sin `network.catalog.manage` no hay «Nuevo router» ni «Editar router»                                                                                                                                                                                                                     |
| 390 px                        | R10; con 3 botones en el pie del alta, «Cancelar» y «Guardar router» comparten fila y la primaria ocupa la suya                                                                                                                                                                               |

### 1.5 Textos visibles (revisados)

| Hoy                                              | Propuesto                               | Motivo          |
| ------------------------------------------------ | --------------------------------------- | --------------- |
| «Registrar router» (botón y título)              | «Nuevo router»                          | §3.29 «Routers» |
| «Dirección de administración»                    | «Dirección de gestión»                  | §3.29           |
| «Métodos de control admitidos»                   | «Métodos de control»                    | §3.29           |
| «Sede física» / «Sin sede asociada»              | «Sede» / «Sin sede asociada»            | §3.29 columnas  |
| «Nodo comercial» / «Sin nodo comercial asociado» | «Nodo comercial» / «Sin nodo comercial» | §3.29           |
| «Guardar y añadir red»                           | «Guardar y agregar red»                 | R12             |
| «Reintentar» (sedes)                             | «Volver a cargar»                       | R5              |
| Eyebrow «Catálogo de red»                        | Se retira                               | Decisión B2-1   |

### 1.6 Criterios de aceptación

- **CA-RT-01.** «Nuevo router» y «Editar router» abren un `Dialog size="md"`; ningún `OperationalSidePeek`, `NetworkCatalogDrawerFrame` ni `eyebrow` queda en este flujo.
- **CA-RT-02.** El formulario tiene los campos y el orden de §1.2; la dirección usa `Input mono`; las etiquetas son las de §1.5.
- **CA-RT-03.** Al abrir, el foco está en «Nombre del router»; Tab queda atrapado en el diálogo y el resto del documento, incluido el menú lateral, queda inerte.
- **CA-RT-04.** Al cerrar por «Cancelar», Escape o ×, el foco vuelve al disparador; desde un ítem de menú, al botón del menú; si el router ya no está en la lista, al `h1` «Routers». Nunca a `body`.
- **CA-RT-05.** Con campos sin tocar, el velo cierra el diálogo. Tras cambiar un `Select` del DS o una casilla, el velo no lo cierra.
- **CA-RT-06.** Mientras guarda, el botón que guarda está `aria-disabled` y `aria-busy`, el cuerpo está `inert` y Escape, velo, × y «Cancelar» no cierran.
- **CA-RT-07.** Enviar vacío marca «El nombre es obligatorio.» y la falta de método, y lleva el foco al primer campo inválido; no hay resumen de errores.
- **CA-RT-08.** El mensaje de dirección no contiene «FQDN» ni nombra solo IPv4.
- **CA-RT-09.** «Guardar router» crea y cierra; la región `status` de la página dice «Router {nombre} guardado.» y el foco vuelve a «Nuevo router».
- **CA-RT-10.** «Guardar y agregar red» crea el router y navega a `/dashboard/network/ipv4-networks/new?routerId={id}` con `returnTo=/dashboard/network/routers`; en edición esa acción no existe.
- **CA-RT-11.** Un error del servidor aparece dentro del diálogo, con mensaje traducido y sin código; lo escrito se conserva y el foco queda en el botón que guardó.
- **CA-RT-12.** En edición, el payload sigue siendo el de hoy: solo campos cambiados y `version`.
- **CA-RT-13.** Sin `network.catalog.manage`, el listado no pinta «Nuevo router» ni «Editar router».
- **CA-RT-14.** A 390 px el diálogo es una hoja desde abajo con asa y pie fijo, todos los controles miden 44 px o más y no hay desplazamiento horizontal.
- **CA-RT-15.** El flujo no contiene «Reintentar», «Registrar», «Añadir» ni «Dirección de administración».

---

## 2. «Nueva red IPv4» como página

> **Aprobado, diferido a la ola 6.** Decisiones D2-1, D2-2 y D2-3 resueltas (§8). No entra en B12 de la ola 5.

### 2.1 Estado actual

- Entradas: «Registrar red» (`Ipv4NetworkCatalogClient.tsx:273-275`, vacío `:352-353`), la guardia del encadenado de routers (`NetworkRouterCatalogClient.tsx:501-525`) y «Añadir red» del detalle del router, que navega a `…/ipv4-networks?networks.routerId={id}&networks.create=1` (`NetworkRouterDetailSidePeek.tsx:754-763`). El listado lee esa URL y abre el panel (`Ipv4NetworkCatalogClient.tsx:222-232`).
- Alta: `Ipv4NetworkDrawer.tsx:461-481` entrega a la variante **asistida**, `AssistedIpv4NetworkDrawer.tsx` (1130 líneas), dentro del marco de panel lateral (`:661-675`, título «Registrar red IPv4», pie «Guardar red» o «Elige la dirección base para continuar»). Es la única variante de alta; la anterior (`LegacyIpv4NetworkEditor`, `Ipv4NetworkDrawer.tsx:159-459`) solo sirve para **editar**.
- Campos de la asistida: Router (`:757`), Interfaz asociada opcional (`:815`), Origen del bloque con tres opciones (`RadioCardGroup`, `:840`, opciones `:653-659`), Dirección base (tarjetas, si hay varias), IP con prefijo, Bloque IPv4 (CIDR), Puerta de enlace, Primera y Última dirección asignable, IP excluidas, Método de control y Nombre de la red (sugerido, «Restaurar sugerencia»), y el panel «Revisa antes de guardar» (`:1093`). Son 8 o más campos.
- Envío: `createAssistedIpv4Network` (`:568`), mensaje «Red IPv4 guardada.», `onSaved` y cierre. Ante error enfoca un resumen propio (`:650`).
- El contrato (§3.29, «Estados por bloque») dice que «Nueva red IPv4» va a página por tener más de 6 campos y que **no está dibujada**.

### 2.2 Flujo propuesto

**Ruta:** `/dashboard/network/ipv4-networks/new` (propuesta), hija de `ipv4-networks`, con el gate de su layout y el permiso `network.catalog.manage`. Parámetros: `routerId` (preselección) y `returnTo`. La URL antigua `?networks.create=1&networks.routerId=` del listado redirige aquí para no dejar enlaces muertos.

1. **Entrar.** Desde «Nueva red IPv4» (`primary md`, cabecera del listado y vacío), desde el encadenado del flujo 1 o desde «Agregar red» del detalle (flujo 4, con `returnTo` al detalle).
2. **Completar** una sola página con cuatro `Card` (§3.13). El asistente no se parte en pasos: se conserva su lógica de sugerencia (bloque, puerta de enlace y nombre sugeridos; lo editado a mano no se pisa).

   | Sección                 | Contenido                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
   | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
   | Router e interfaz       | Router\* (`Select` de routers activos, preseleccionado con `routerId`); Interfaz asociada (opcional, solo interfaces activas del router)                                                                                                                                                                                                                                                                                                                     |
   | Bloque de direcciones   | **Origen del bloque** como `SegmentedControl` con «Dirección registrada» (solo si la interfaz tiene una dirección válida), «IP con prefijo» y «Bloque y puerta de enlace»; la frase larga de cada origen va como ayuda debajo. Según el origen: «Dirección base de la red» como `Select` («{interfaz} · {dirección}») cuando hay varias; «IP con prefijo» (`Input mono`); y siempre Bloque de direcciones (CIDR)\* y Puerta de enlace\* (ambos `Input mono`) |
   | Rango para servicios    | Primera dirección asignable\*, Última dirección asignable\*, IP excluidas (ayuda «Opcional. Hasta 256 direcciones del bloque, separadas por comas.»), Método de control por defecto\* (un solo método se preselecciona) y Nombre de la red                                                                                                                                                                                                                   |
   | Revisa antes de guardar | `DescriptionList` solo lectura: Router, Interfaz, Bloque, Puerta de enlace, Origen, Rango y capacidad estimada                                                                                                                                                                                                                                                                                                                                               |

3. **Guardar.** `FormActionBar`: «Cancelar» (`secondary`) y la primaria «Guardar red». Con varias direcciones candidatas sin elegir, el botón no cambia de rótulo ni se apaga: al enviar, el error de campo dice «Elige la dirección base para continuar.» con el foco en él (§3.18: texto, no botón apagado).
4. **Resultado.** Crear y navegar (R6): a `returnTo` o, sin él, a `/dashboard/network/ipv4-networks`; Toast «Red IPv4 creada.» y foco al `h1` del destino. Si `returnTo` es el detalle del router, el detalle se reabre mostrando la red nueva.
5. **Aviso fijo.** Decisión de prod-ux (riesgo 128): el `Alert primary` «Aquí se registra; el router no se toca» va **por pantalla** en las cuatro de lista (Routers, Redes IPv4, Aprovisionamiento, Ajustes). En esta página no se repite como alerta: la descripción dice «Registrar una red solo cambia el registro del sistema; no escribe en el router. Los campos con \* son obligatorios.».

### 2.3 Edición de una red existente (no dibujada)

Hoy edita el panel de `LegacyIpv4NetworkEditor`. Quedan 6 campos editables (Interfaz asociada, Nombre, Primera y Última dirección, IP excluidas, Método) y 2 de solo lectura (bloque y puerta de enlace). Se propone un `Dialog md` «Editar red IPv4», con el bloque y la puerta de enlace como `DescriptionList` al inicio del cuerpo, con las reglas R1 a R5 (D2-1). El menú de fila de §3.29 lo abre con «Editar red».

### 2.4 Capa, tamaño y foco

| Aspecto          | Valor                                                                                                                                                  |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Capa             | Página `FormPage` (`max-w-3xl`) con `FormActionBar` (R7)                                                                                               |
| Foco al llegar   | Con `routerId` válido, a «Origen del bloque»; sin él, a «Router». El `h1` «Nueva red IPv4» recibe el foco al cambiar de página desde un enlace (§3.13) |
| Guardia del velo | No aplica a la página; la guardia de salida (R7) protege los cambios. El `ConfirmDialog` de salida devuelve el foco al control que lo abrió            |
| Foco de retorno  | Crear y navegar: `h1` del destino. «Cancelar» sin cambios: lo mismo, con `replace` para no dejar la página en el historial                             |

### 2.5 Estados

| Estado                                   | Comportamiento                                                                                                                                                                                                                                                                                       |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cargando routers e interfaces            | `SkeletonBlock` con la forma de cada `Card`; `role="status"` `sr-only` «Cargando los datos de la red…»                                                                                                                                                                                               |
| Sin routers activos                      | La página no pinta el formulario: `EmptyState` «Primero registra un router» · «Una red IPv4 pertenece a un router activo. Registra uno o activa uno que ya exista.» con «Ir a routers» (`primary`)                                                                                                   |
| `routerId` que no está entre los activos | Router sin preselección y `Alert warning` «El router indicado no está disponible. Elige otro.»                                                                                                                                                                                                       |
| Interfaces sin cargar o vacías           | `Alert` «No pudimos cargar las interfaces» con «Volver a cargar» y «Puedes continuar con ingreso manual.»; sin interfaces, `Alert primary` «Este router aún no tiene interfaces registradas»                                                                                                         |
| Protección de IP sin verificar           | `Alert warning` «Protección sin verificar», sin bloquear el alta                                                                                                                                                                                                                                     |
| Validación                               | R4. Textos: «Selecciona un router.», «Ingresa el bloque IPv4.», «Ingresa la puerta de enlace.», «Ingresa la primera dirección asignable.», «Ingresa la última dirección asignable.», «Esta dirección no define un bloque para los servicios. Ingresa el bloque IPv4 y confirma la puerta de enlace.» |
| Envío                                    | R3                                                                                                                                                                                                                                                                                                   |
| Error del servidor                       | R5, sobre la primera sección, con el foco en el botón. `NETWORK_POOL_EXHAUSTED` e `IP_IN_USE` con los textos de §3.29; el campo que el servidor señala recibe su error                                                                                                                               |
| Permisos                                 | R9. Sin `network.catalog.manage`, el bloque de acceso restringido de `PagePermissionGate`, con su texto único del portal (decisión de la ola 4: una sola pantalla de 403, sin texto propio por página)                                                                                   |
| 390 px                                   | Una columna; `SegmentedControl` con una fila desplazable no se usa: se apila por la regla de §3.9; la barra con `flex-1`                                                                                                                                                                             |

### 2.6 Textos visibles (revisados)

| Hoy                                                                                                        | Propuesto                                                                                          | Motivo                                                               |
| ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| «Registrar red IPv4» / «Registrar red»                                                                     | «Nueva red IPv4» / «Guardar red»                                                                   | §3.29                                                                |
| «Red IPv4 (CIDR)»                                                                                          | «Bloque de direcciones (CIDR)»; ayuda «Por ejemplo, 192.0.2.0/24. Usa un prefijo entre /16 y /30.» | R11, R12                                                             |
| «Gateway» (ayuda, `network-catalog-labels.ts`)                                                             | «Puerta de enlace», ejemplo «192.0.2.1»                                                            | R12                                                                  |
| «IP excluidas de asignación»                                                                               | «IP excluidas»                                                                                     | Brevedad                                                             |
| «Usar una dirección registrada», «Ingresar IP explícita con prefijo», «Ingresar bloque y puerta de enlace» | «Dirección registrada», «IP con prefijo», «Bloque y puerta de enlace»                              | Caben en una fila (`modeLabel`, `AssistedIpv4NetworkDrawer.tsx:158`) |
| «Elige la dirección base para continuar» (rótulo del botón)                                                | Error de campo con ese texto                                                                       | §3.18                                                                |
| «Cambios guardados» · «Red IPv4 guardada.» (alerta)                                                        | Toast «Red IPv4 creada.»                                                                           | R6                                                                   |
| Ejemplos `192.168.10.0/24` en placeholders y ayudas                                                        | `192.0.2.0/24`                                                                                     | R11                                                                  |

### 2.7 Criterios de aceptación

- **CA-RD-01.** `/dashboard/network/ipv4-networks/new` existe, con el gate del layout de `ipv4-networks`, y el alta ya no abre ningún panel lateral; «Nueva red IPv4» enlaza a ella.
- **CA-RD-02.** `…/ipv4-networks?networks.create=1&networks.routerId={id}` redirige a `…/new?routerId={id}`.
- **CA-RD-03.** El formulario es `FormPage` con las cuatro secciones de §2.2 y `FormActionBar` con «Cancelar» y «Guardar red».
- **CA-RD-04.** Con `routerId` válido, el router llega preseleccionado y no vuelve a pedirse; el método de control con un solo método llega elegido.
- **CA-RD-05.** El origen del bloque se elige con `SegmentedControl` y no hay `RadioCardGroup` en la página; «Dirección registrada» solo aparece si la interfaz tiene una dirección válida.
- **CA-RD-06.** Bloque, puerta de enlace y nombre se sugieren y no se pisan tras editarlos a mano; «Restaurar sugerencia» devuelve el nombre sugerido.
- **CA-RD-07.** Enviar con 2 o más errores muestra `FormErrorSummary` con foco y anclas; con 1, el foco va al campo.
- **CA-RD-08.** Con varias direcciones candidatas sin elegir, «Guardar red» no cambia de rótulo ni queda apagado; el error de campo «Elige la dirección base para continuar.» recibe el foco.
- **CA-RD-09.** Con cambios, «Cancelar», un enlace interno o cerrar la pestaña piden confirmación (R7); sin cambios, no.
- **CA-RD-10.** Al guardar con éxito navega a `returnTo` o a la lista, muestra el Toast «Red IPv4 creada.» y deja el foco en el `h1` del destino; el payload enviado es el de hoy (`createAssistedIpv4Network`).
- **CA-RD-11.** Con `returnTo` al detalle de un router, el detalle se reabre y lista la red nueva.
- **CA-RD-12.** Un error del servidor aparece sobre la primera sección con mensaje traducido; lo escrito se conserva y el foco queda en el botón.
- **CA-RD-13.** Sin routers activos se pinta el `EmptyState` de §2.5 y no el formulario.
- **CA-RD-14.** Sin `network.catalog.manage`, ni el enlace ni la página se ofrecen; por URL se ve el bloque de acceso restringido de `PagePermissionGate`.
- **CA-RD-15.** Ningún texto de la página contiene «Gateway», «Registrar red», una IP `10.x` o `192.168.x`, ni código de error.
- **CA-RD-16.** A 390 px la página no desborda, la barra de acciones queda fija y los controles miden 44 px o más; el `SegmentedControl` se mide por su pista (contrato §3.9).
- **CA-RD-17.** (Edición, §2.3) «Editar red» abre un `Dialog md` con foco en el primer campo editable, bloque y puerta de enlace solo lectura, velo inerte con cambios y payload sin cambios.

---

## 3. «Regularizar» con `ConfirmDialog` y motivo

> **Aprobado, diferido a la ola 6, con `FormPage` y la guardia de salida** (opción C del dueño, 2026-12-13). No entra en B12 de la ola 5.

### 3.1 Estado actual

- Cola «Cerradas sin certificar»: botón «Regularizar» (`secondary`, sin nombre con número) por fila, solo con `network.provisioning.regularize` (`NetworkProvisioningInboxClient.tsx:279-287`, permiso en `:103`). Abre `RegularizeProvisioningDrawer` (`:314-323`, `:328-729`) en el marco de panel lateral (`:483-494`, título «Regularizar {número}», pie «Guardar regularización»).
- Contenido del panel: `Alert warning` «Reservas pausadas» (`:496-503`), `Alert primary` «Revisa las condiciones» (`:574-581`), tarjeta con Orden, Suscriptor, Técnico asignado y Plan (`:582-601`), seis campos (Router, Red IPv4, Dirección IPv4 manual opcional, Método de control, Nombre de la cola o Lista PCQ y Contrato opcional, `:602-692`), aviso de red sin libres (`:693-701`) y **Motivo de regularización** (`Textarea` de 10 a 500, `:702-716`). Un solo mensaje de error cubre todo (`:437`).
- Resultado en el mismo panel (`:518-570`): «Servicio regularizado», datos y «Instrucción manual del router» con «Copiar instrucción». Sin `ConfirmDialog`: el envío es directo (`:447-455`).
- El contrato fija el `ConfirmDialog` con motivo (§3.29 «Aviso fijo y confirmaciones», fila «Regularizar») y deja **sin dibujar el formulario de página** de router, red, IP, método y contrato (§3.29 «Estados por bloque»).

### 3.2 Flujo propuesto

El `ConfirmDialog` es la **última** confirmación: no puede recoger router, red, IP ni método. Esas elecciones van en una página (D3-1).

**Ruta:** `/dashboard/network/provisioning/regularize?executionOrderId={id}&returnTo=…` (propuesta); `returnTo` admite solo `/dashboard/network/provisioning` con su `queue` y `page`. Requiere `network.provisioning.regularize`. Entradas: «Regularizar» de la cola (`secondary sm`, `aria-label` «Regularizar {número}») y, fuera de B1, el bloque «Servicio técnico» de la orden (§3.29).

1. **Elegir.** Página `FormPage`, `h1` «Regularizar {número de la orden}» («Registra el servicio que quedó sin aprovisionar en esta instalación cerrada. Los campos con \* son obligatorios.»), con:
   - `Alert warning` «Reservas pausadas» si aplica, con la primaria en `aria-disabled`.
   - `Alert primary` «Revisa las condiciones» (texto actual).
   - Sección «Datos de la orden» (solo lectura): Orden (mono), Suscriptor (etiqueta), Técnico asignado y Plan.
   - Sección «Servicio que se registra»: Router\*, Red IPv4\*, Dirección IPv4 (opcional, `Input mono`; ayuda «Si la dejas vacía, se asigna una libre.»), Método de control\*, Nombre de la cola o Lista de direcciones PCQ\* y Contrato (opcional, solo si hay). Si la red elegida no tiene libres: `Alert warning` «Esta red no tiene direcciones libres. Elige otra red o revisa su rango y exclusiones.».
2. **Continuar.** `FormActionBar`: «Cancelar» y la primaria «Regularizar servicio». Esta valida el formulario (R4) y **abre el `ConfirmDialog`**; todavía no llama a la API.
3. **Confirmar.** `ConfirmDialog` con motivo (§3.28 y §3.29 fila 6):
   - Título «¿Regularizar el servicio de {etiqueta del suscriptor}?»
   - Consecuencia: «Queda registrado como servicio activo de origen «Regularizado», con la IP, el router y la red elegidos. La activación comercial puede quedar pendiente si faltan datos del suscriptor.»
   - Campo **Motivo de la regularización\*** (`Textarea`, mínimo 10 y máximo 500); ayuda «Entre 10 y 500 caracteres. Llevas N.»; error «Escribe un motivo de 10 a 500 caracteres.» con el foco al campo.
   - Nota con escudo: «Solo cambia el registro del sistema. No escribe en el router.»
   - Botones: «Cancelar» y «Regularizar» (`primary`).
4. **Resultado.** La página no navega: el cuerpo pasa a la vista de resultado y el foco va a su título «Servicio regularizado» (`tabindex="-1"`, como el bloque «Servicio técnico»): `Alert success` «Servicio regularizado» · «La orden quedó asociada a un servicio activo. Aplica la instrucción a mano en el router.»; `DescriptionList` con Estado («Activo» más la insignia «Regularizado»), Dirección IP (`NetworkAddressCell` con «Copiar»), Router y Red; la tarjeta «Instrucción manual del router» con «Copiar instrucción». Pie de la vista: «Volver a la cola» (`primary`) y «Abrir orden» (enlace). La instrucción no se pierde en un Toast (D3-2).

### 3.3 Capa, tamaño y foco

| Aspecto                             | Valor                                                                                                                                                               |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Capas                               | Página + `ConfirmDialog` `alertdialog` `sm` (§3.16). El velo no cierra; Escape equivale a «Cancelar»                                                                |
| Foco inicial del `ConfirmDialog`    | El campo «Motivo de la regularización» (con motivo, §3.28)                                                                                                          |
| Foco de retorno del `ConfirmDialog` | A «Regularizar servicio» de la barra                                                                                                                                |
| Foco al llegar a la página          | Al `h1` «Regularizar {número}»                                                                                                                                      |
| Foco tras el éxito                  | Al título «Servicio regularizado»; «Volver a la cola» navega con foco al `h1` «Aprovisionamiento»                                                                   |
| Guarda con campos tocados           | Escribir el motivo cuenta como «tocado» (el velo ya es inerte en `alertdialog`); la guardia de salida de la página (R7) cubre el formulario hasta que hay resultado |

### 3.4 Estados

| Estado                               | Comportamiento                                                                                                                                                   |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cargando                             | Esqueleto con la forma de las dos `Card` y `role="status"` `sr-only` «Cargando los datos de la orden cerrada…»                                                   |
| Error al cargar                      | `ErrorState` «No pudimos preparar la regularización» · «Vuelve a cargar la orden. Si sigue igual, avisa a soporte.» con «Volver a cargar» y «Volver a la cola»   |
| Orden que ya no se puede regularizar | Mensaje traducido de `PROVISIONING_STATE_INVALID`: «El servicio cambió y esta acción ya no está disponible. Actualiza la información y revisa su estado.»        |
| Sin técnico asignado                 | `PROVISIONING_TECHNICIAN_REQUIRED`: «Asigna un técnico a la orden antes de reservar, certificar o regularizar. Actualiza la orden y vuelve a intentarlo.»        |
| Reservas pausadas                    | `Alert warning`; botón «Regularizar servicio» en `aria-disabled`. Si el servidor responde pausa al confirmar, el diálogo se cierra y la página muestra la alerta |
| Envío                                | `ConfirmDialog` con `loading` (§3.16): «Regularizar» `aria-busy`, «Cancelar» `disabled`, Escape ignorado                                                         |
| Error del servidor                   | Mensaje traducido **dentro del diálogo**; el motivo se conserva; el foco queda en «Regularizar»                                                                  |
| Copia de la instrucción              | Éxito «Instrucción copiada.» en región viva; fallo `Alert error` «No pudimos copiar» · «Selecciona el texto y cópialo manualmente.»                              |
| Permisos                             | R9: sin `network.provisioning.regularize` no hay botón; por URL, el bloque de acceso restringido de `PagePermissionGate`, con su texto único del portal (decisión de la ola 4)                        |
| 390 px                               | Una columna; `ConfirmDialog` centrado con 16 px de margen; instrucción con `break-words`; barra de acciones a `flex-1`                                           |

### 3.5 Textos visibles (revisados)

| Hoy                                                                              | Propuesto                                                 | Motivo                        |
| -------------------------------------------------------------------------------- | --------------------------------------------------------- | ----------------------------- |
| «Regularizar» (sin nombre accesible con la orden)                                | «Regularizar» con `aria-label` «Regularizar {número}»     | §3.29                         |
| «Guardar regularización»                                                         | «Regularizar servicio» (página) y «Regularizar» (diálogo) | R12, rótulo con verbo         |
| «Orden de trabajo» (etiqueta)                                                    | «Orden»                                                   | §3.29                         |
| «Estado del plan»                                                                | «Plan»                                                    | Es la velocidad, no un estado |
| «Motivo de regularización»                                                       | «Motivo de la regularización»                             | Contrato                      |
| «Completa los datos requeridos. El motivo debe tener entre 10 y 500 caracteres.» | Un error por campo                                        | R4                            |
| «Reintentar»                                                                     | «Volver a cargar»                                         | R5                            |

### 3.6 Criterios de aceptación

- **CA-RG-01.** «Regularizar» de la cola navega a la página de §3.2 y no abre ningún panel lateral; su nombre accesible es «Regularizar {número}».
- **CA-RG-02.** La página es `FormPage` con las dos secciones de §3.2; el campo de motivo **no** está en el formulario.
- **CA-RG-03.** «Regularizar servicio» valida; con errores no abre el diálogo y aplica R4; con el formulario válido abre el `ConfirmDialog` sin llamar a la API.
- **CA-RG-04.** El `ConfirmDialog` es `alertdialog` `sm`, con título «¿Regularizar el servicio de {etiqueta}?», la consecuencia de §3.2, el campo de motivo, la nota con escudo dentro de `aria-describedby` y «Regularizar» (`primary`).
- **CA-RG-05.** El foco inicial del diálogo está en el motivo; con menos de 10 o más de 500 caracteres aparece «Escribe un motivo de 10 a 500 caracteres.» con el foco en el campo y no se llama a la API.
- **CA-RG-06.** El contador dice «Entre 10 y 500 caracteres. Llevas N.» y se actualiza al escribir sin reanunciarse en cada pulsación.
- **CA-RG-07.** El velo no cierra el diálogo; Escape y «Cancelar» lo cierran y el foco vuelve a «Regularizar servicio»; mientras envía, ambos quedan bloqueados.
- **CA-RG-08.** Un error del servidor aparece dentro del diálogo con mensaje traducido, sin código; el motivo se conserva.
- **CA-RG-09.** El payload es el de hoy (`regularizeProvisioning`: orden, router, red, IP opcional, parámetros de control, contrato opcional y `reason`), con el mismo motivo recortado.
- **CA-RG-10.** Tras el éxito la página muestra la vista de resultado con foco en «Servicio regularizado», los datos y la instrucción manual con «Copiar instrucción»; no hay Toast que sustituya a la instrucción.
- **CA-RG-11.** «Volver a la cola» regresa al `queue` y `page` de origen, con foco en el `h1` «Aprovisionamiento»; la orden regularizada ya no aparece en la cola.
- **CA-RG-12.** Con las reservas pausadas, «Regularizar servicio» queda en `aria-disabled` y la alerta es visible.
- **CA-RG-13.** Sin `network.provisioning.regularize` no hay botón; por URL se ve el bloque de acceso restringido de `PagePermissionGate`.
- **CA-RG-14.** Con cambios sin guardar, «Cancelar» y los enlaces internos piden confirmación (R7); tras el resultado ya no.
- **CA-RG-15.** A 390 px la página y el diálogo no desbordan y todos los controles miden 44 px o más.
- **CA-RG-16.** El flujo no contiene «Guardar regularización», «Reintentar», «Gateway», «OT» ni códigos de error.

---

## 4. Detalle del router de solo lectura con edición apilada

### 4.1 Estado actual

- `NetworkRouterDetailSidePeek.tsx` es un `OperationalSidePeek` con `size="wide"` y `eyebrow="Catálogo de red"` (`:415-425`), abierto por `?routerId=` (`NetworkRouterCatalogClient.tsx:175-189`; al cerrar usa `back()` si se abrió desde la lista). Foco inicial en un `h3` `sr-only` (`:427`) y respaldo en el `h1` del listado.
- Secciones en `Panel`: Identificación (`:462`), Interfaces con «Añadir interfaz» (`:532-545`, `min-h-11`), direcciones, activar o inactivar interfaz sin confirmar (`:648`) y «Redes IPv4» con «Añadir red» (`:748-764`).
- **Formularios dentro del peek.** Tres `<form>` y cuatro flujos, que se montan al final del cuerpo como `Panel variant="active"` (`:830-856`): `InterfaceForm` en modo crear («Añadir interfaz») y en modo convertir («Convertir referencia LAN», disparado desde `:517-523`) (`:862-967`), `AddressForm` («Añadir dirección», `:975-1003`) y `AddressCorrectionForm` («Corregir dirección», con motivo y una casilla de confirmación si cambia la IP, `:1012-1105`).
- **Sin pie.** El peek no tiene «Editar router» ni activar o desactivar: solo existen en la tabla (`NetworkRouterCatalogClient.tsx:232-250`).
- Éxito y error en `Alert` dentro del cuerpo (`:449-460`); textos de protección de IP en `:170-176`.
- El contrato (§3.29 «Detalle» y fila 4) fija: peek `lg`, **solo lectura y sin campos**, y los formularios en `Dialog` apilados; «Editar router» y «Nuevo router» abren `Dialog md`; «Agregar interfaz» y «Agregar dirección», `Dialog sm`. «Corregir dirección» y «Convertir referencia LAN» no están dibujados (D4-1).

### 4.2 Flujo propuesto

1. **Detalle de solo lectura.** Side peek `lg` (hoy `wide`, que es el mismo ancho de 48 rem). Cabecera: baldosa `size-10` con icono `wifi`, nombre del router (`tabindex="-1"`), «Sede · Nodo» y × «Cerrar {nombre}». Chips: estado `md`, «N interfaces», «N redes IPv4». Cuerpo, con las regiones `status` y `alert` del peek y tres secciones:

   | Sección          | Contenido                                                                                                                                                                                                                                                                                                                                                      |
   | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | Datos del router | `DescriptionList` de dos columnas: Dirección de gestión (`NetworkAddressCell` con «Copiar»), Estado y, debajo, «Disponible para reservas.» o «Sin reservas nuevas: el router está inactivo.», Sede, Nodo comercial, Métodos de control (uno por línea) y Último cambio. La «Referencia LAN anterior» queda como bloque informativo con «Convertir en interfaz» |
   | Interfaces       | «Agregar interfaz» (`ghost sm`); por interfaz: nombre (mono), clase, estado, direcciones (`aria-label` «Direcciones de {interfaz}»), «Agregar dirección» (solo si la interfaz está activa) y «Corregir dirección» por dirección                                                                                                                                |
   | Redes IPv4       | Por red: nombre, estado, CIDR copiable y «N activas · N reservadas · N libres»; «Agregar red» (flujo 2, con `returnTo` a este detalle) y «Ver redes IPv4»                                                                                                                                                                                                      |

2. **Pie** (§3.29): «Cerrar» (`secondary`, a la izquierda), «Editar router» (`secondary`) y el botón de estado: «Desactivar router» (`softDestructive`) o «Activar router» (`primary`). Los dos últimos solo con `network.catalog.manage` (D4-2).
3. **Edición apilada.** Cada acción abre un diálogo **encima** del peek y, al guardar, el peek se actualiza detrás:

   | Acción                                 | Capa                           | Campos                                                                                                                                                                                                                         |
   | -------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
   | Editar router                          | `Dialog md` (el del flujo 1)   | Los de §1.2                                                                                                                                                                                                                    |
   | Agregar interfaz                       | `Dialog sm`                    | Nombre de la interfaz (`Input mono`, 64)\*; Clase de interfaz\* («Física», «Puente (bridge)», «VLAN», «Otra»)                                                                                                                  |
   | Convertir referencia LAN (no dibujado) | `Dialog md`                    | Nombre\*, Clase\* y Dirección con prefijo (opcional, solo con la protección activa; ayuda «No se toma del texto anterior. Escríbela solo si la conoces.»)                                                                      |
   | Agregar dirección                      | `Dialog sm`                    | Dirección con prefijo\* (`Input mono`); ayuda «Se protege como infraestructura: no se asigna a ningún servicio. Puedes registrar un /32.»                                                                                      |
   | Corregir dirección (no dibujado)       | `Dialog md`                    | Dirección actual (solo lectura), Nueva dirección con prefijo\*, Motivo del cambio\*; si cambia la IP, `Alert warning` y la casilla «Entiendo que la IP anterior dejará de estar protegida.», obligatoria                       |
   | Desactivar o activar router            | `ConfirmDialog` (tercera capa) | «¿Desactivar {nombre}?» · «No acepta nuevas reservas; los servicios activos se conservan.» · nota «Solo cambia el registro del sistema. No escribe en el router.» / «¿Activar {nombre}?» · «Vuelve a aceptar nuevas reservas.» |

4. **Éxito.** El diálogo se cierra y la región `status` del peek dice «Interfaz agregada.», «Dirección agregada.», «Dirección corregida.» o «Cambios guardados.» (R6); el foco vuelve al botón que abrió el diálogo.

### 4.3 Capa, tamaño y foco

| Aspecto                      | Valor                                                                                                                                                                                                                         |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Capas                        | Peek `lg` (48 rem; pantalla completa bajo 640 px) → `Dialog sm` o `md` → `ConfirmDialog` (§3.16: Escape cierra solo la superior, el candado de scroll se libera al cerrar la última)                                          |
| Foco inicial del peek        | Título del router (`tabindex="-1"`); el `h3` `sr-only` actual se retira                                                                                                                                                       |
| Foco inicial de cada diálogo | Primer campo editable; en «Corregir dirección», «Nueva dirección con prefijo»                                                                                                                                                 |
| Foco de retorno              | Al botón que abrió el diálogo; si la lista se recargó y ese botón ya no existe, al título de su sección. Cancelar el `ConfirmDialog` de estado devuelve el foco a «Desactivar router» (cerrada la divergencia 1 de la lámina) |
| Velo                         | Inerte con campos tocados en cada diálogo (R2); el peek, con un diálogo encima, no reacciona                                                                                                                                  |
| Cierre del peek              | × o «Cerrar»; mientras hay una operación en curso, bloqueados (`busy`)                                                                                                                                                        |

### 4.4 Estados

| Estado                         | Comportamiento                                                                                                                                                                                                                               |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cargando                       | Esqueleto con la forma de las secciones, `aria-busy` y `role="status"` `sr-only` «Cargando el router…»                                                                                                                                       |
| Error al cargar                | `Alert error` «No pudimos cargar el router» con «Volver a cargar»; router de otra empresa o inexistente: «No encontramos este router» con solo «Cerrar» (el servidor responde 404, no 403)                                                   |
| Router inactivo                | Estado «Inactivo», frase «Sin reservas nuevas: el router está inactivo.» y botón «Activar router»                                                                                                                                            |
| Sin interfaces / sin redes     | «Este router aún no tiene interfaces registradas.» (bloque discontinuo) / «Este router aún no tiene redes IPv4. Se registran desde «Redes IPv4».»                                                                                            |
| Interfaz inactiva              | «Activa la interfaz antes de registrar o cambiar sus direcciones.» y sin «Agregar dirección»                                                                                                                                                 |
| Protección de IP sin verificar | «No pudimos verificar si las direcciones de infraestructura están protegidas. Por seguridad, no puedes registrar ni cambiar direcciones ahora.» y sin acciones de dirección                                                                  |
| Envío de un diálogo            | R3                                                                                                                                                                                                                                           |
| Error del servidor             | Dentro del diálogo, mensaje traducido: `INTERFACE_NAME_IN_USE` «Ya existe una interfaz con ese nombre en este router. Usa otro nombre.», `INTERFACE_ADDRESS_DUPLICATED` «La interfaz ya tiene registrada esa dirección.», `VERSION_CONFLICT` |
| Permisos                       | Sin `network.catalog.manage`, el pie solo trae «Cerrar» y no hay «Agregar…», «Corregir…» ni «Convertir…» (R9)                                                                                                                                |
| 390 px                         | Peek a pantalla completa, sin radio ni borde, con el pie fijo; «Agregar interfaz» y los botones por interfaz miden 44 px; los diálogos `md` son hoja desde abajo                                                                             |

### 4.5 Textos visibles (revisados)

| Hoy                                                 | Propuesto                                              | Motivo                              |
| --------------------------------------------------- | ------------------------------------------------------ | ----------------------------------- |
| «Añadir interfaz», «Añadir dirección», «Añadir red» | «Agregar interfaz», «Agregar dirección», «Agregar red» | R12                                 |
| «Identificación»                                    | «Datos del router»                                     | §3.29                               |
| «Dirección de administración»                       | «Dirección de gestión»                                 | §3.29                               |
| «Sede física» / «Sin sede física asociada»          | «Sede» / «Sin sede asociada»                           | §3.29                               |
| «Sin nodo comercial asociado»                       | «Sin nodo comercial»                                   | §3.29                               |
| «Interfaz {nombre} inactivada.»                     | «Interfaz {nombre} inactiva.»                          | Estado visible: «Activa»/«Inactiva» |
| «Reintentar» (3 alertas)                            | «Volver a cargar»                                      | R5                                  |
| Eyebrow «Catálogo de red»                           | Se retira                                              | Decisión B2-1                       |
| «Convertir en interfaz»                             | Se conserva                                            | Es una acción clara                 |

### 4.6 Criterios de aceptación

- **CA-DT-01.** El detalle es un side peek de ancho `lg` y no contiene ningún `<form>`, `Input` ni `Select`; el `eyebrow` y el `h3` `sr-only` desaparecen.
- **CA-DT-02.** La cabecera trae baldosa, nombre, «Sede · Nodo», chips y × con nombre «Cerrar {nombre}»; el pie «Cerrar» tiene un nombre accesible distinto. **Parcial, se completa en la ola 6** (chip de estado con `ProvisioningStatusBadge` y dirección de gestión con `NetworkAddressCell` y «Copiar»). Mantiene el badge y la dirección vigentes, sin clase local que imite las piezas; no cuenta como cumplido; ninguna E2E da por hecho "Copiar".
- **CA-DT-03.** El pie trae «Cerrar», «Editar router» y el botón de estado según el estado del router; los dos últimos solo con `network.catalog.manage`.
- **CA-DT-04.** «Editar router» abre el `Dialog md` del flujo 1 sobre el peek; Escape cierra solo el diálogo; el peek se actualiza al guardar y muestra «Cambios guardados.».
- **CA-DT-05.** «Agregar interfaz» y «Agregar dirección» abren `Dialog sm`; «Convertir referencia LAN» y «Corregir dirección», `Dialog md`; cada uno con los campos de §4.2 y los textos de §4.5.
- **CA-DT-06.** Al cerrar un diálogo, el foco vuelve al botón que lo abrió; si la lista se recargó, al título de su sección; nunca al título del peek ni a `body`.
- **CA-DT-07.** Con un campo tocado en cualquier diálogo, el velo no lo cierra; Escape sí, y descarta lo escrito (decisión aceptada de §3.16).
- **CA-DT-08.** Con un diálogo abierto, el scroll del documento sigue bloqueado y el shell, incluido el menú lateral, está inerte; al cerrar el último, se libera.
- **CA-DT-09.** «Corregir dirección» exige la casilla «Entiendo que la IP anterior dejará de estar protegida.» solo cuando cambia la IP, y avisa que cambiar solo el prefijo no libera la IP.
- **CA-DT-10.** «Desactivar router» y «Activar router» abren `ConfirmDialog` con la frase y la nota de §4.2; «Cancelar» recibe el foco y, al cancelar, el foco vuelve al botón de estado.
- **CA-DT-11.** El éxito de cada diálogo se anuncia en la región `status` del peek y no mueve el foco fuera del botón de retorno.
- **CA-DT-12.** Un error del servidor queda dentro del diálogo con mensaje traducido; lo escrito se conserva; mientras guarda, Escape, velo, × y «Cancelar» no cierran.
- **CA-DT-13.** Los payloads de crear interfaz, convertir, agregar y corregir dirección y cambiar estado son los de hoy (incluida `routerVersion` / `version`).
- **CA-DT-14.** Router inexistente o de otra empresa muestra «No encontramos este router» sin datos; sin permiso de gestión no hay acciones de escritura.
- **CA-DT-15.** El texto de protección sin verificar bloquea «Agregar dirección», «Corregir dirección» y la dirección de «Convertir referencia LAN».
- **CA-DT-16.** A 390 px el peek es pantalla completa con pie fijo; «Agregar interfaz» mide 44 px o más (hoy `min-h-11`, `:540`); los diálogos `md` son hoja desde abajo.

---

## 5. Creación de tareas como página

> **Aprobado, diferido a la ola 6.** Decisiones D5-1, D5-2 y D5-3 resueltas (§8). No entra en B12 de la ola 5.

### 5.1 Estado actual

**Ruta `operations/tasks/new`** (`app/dashboard/operations/tasks/new/page.tsx:11-16` → `TaskIntakeClient.tsx:62-143`):

- `Panel` «Crear tarea» con `TaskForm` (`TaskForm.tsx:70-176`) y `TaskCoreFields` (`:187-437`). **9 campos:** Título, Tipo, Prioridad, Modo de ejecución, Fecha objetivo (solo «Con fecha límite»), Responsable, Tipo de destinatario, Destinatario y, para contratista o tercero, Nombre del destinatario y Referencia del destinatario.
- Con modo «Programada» o «Trabajo de campo», un `Alert` con `SegmentedControl` «Agendar ahora» / «Enviar a pendientes» (`TaskForm.tsx:135-153`), sin valor inicial. Si se elige, tras crear se genera una solicitud de visita y se enruta (`TaskIntakeClient.tsx:73-87`); si no, vuelve a la bandeja con el detalle abierto (`?taskId=`, decisión D-A3, `:89-102`).
- `returnTo` solo admite la bandeja de tareas (`:36-44`); «Cancelar» vuelve allí (`:105-111`). `?ticketId=&fromAssurance=1` prellena y muestra «Tarea vinculada a ticket» (`:123-130`).
- Entradas: `OperationsCreateTaskAction` («Crear tarea», con `returnTo`, `:20-45`, gate de creación `TASKS_CREATE_PERMISSIONS`), `AssuranceClient.tsx:1005`, `AssuranceTicketPageClient.tsx:122` y `operations/page.tsx:51`.
- El gate de la ruta es de **lectura** de tareas (`tasks/layout.tsx`): quien lee y no crea llega por URL y ve el formulario; la API lo rechaza.

**`CreateTaskSchedulingDialog`** (`scheduling/CreateTaskSchedulingDialog.tsx`, `Dialog size="lg"`):

- Asistente de 3 pasos con un esquema de unos 28 campos (`:74-125`): (1) los **mismos 9 campos** de `TaskCoreFields` (`TaskSchedulingStep.tsx`); (2) «Agenda», solo con modo programado: Tipo de trabajo, Fecha de visita, Hora de llegada, Duración, Termina, Responsable de agenda, Dirección, Municipio, Sector y Coordenadas (`TaskAgendaStep.tsx`); (3) «Orden de trabajo»: crear orden, Resumen, Prioridad, Contexto de origen, Referencia externa y Notas (`TaskOperationalFollowUpStep.tsx`).
- Crea tarea, evento de agenda y orden en una secuencia (`scheduling-task-orchestration.ts:92-190`) y, en la agenda, vincula ticket y expediente de CRM y transiciona el expediente (`SchedulingClient.tsx:766-847`).
- Tres entradas: botón «Nueva solicitud» (`SchedulingClient.tsx:1376-1384`, `openCreateDialog` `:1296`) → «Solicitud manual de visita» (`:1645-1670`); enlace `?open=create` (`OnboardingAlerts.tsx:28`; desde CRM con `type=INSTALLATION&expedienteId=`, hidratado en `:500-551` y `:963-1000`) → «Agendando instalación para {nombre}.»; y clic en una celda de la agenda → `SchedulingQuickCreateDialog` (`:1051-1070`, `:1672-1696`) «Crear tarea con agenda sugerida».
- Permiso de las tres entradas: `canCreateRequest` = `wfm.visit_requests.manage` + `operations.tasks.create` + `operations.tasks.manage` (`:277-280`).

### 5.2 Cuál es la canónica

| Qué se crea                                                                                                | Canónica                                                           | Por qué                                                                                                                                                                                                        |
| ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Una tarea** (trabajo con responsable y destinatario, con o sin visita después)                           | **`/dashboard/operations/tasks/new`**                              | Contrato §3.28, decisión 2 del dueño: «Nueva tarea» es formulario de página. Ya existe, ya es el destino de Mesa de ayuda y de `OperationsCreateTaskAction`, y su paso «Agendar ahora» ya enlaza con la agenda |
| **Una visita con su tarea y, si hace falta, su orden de trabajo** en un solo acto, con técnico, día y hora | **`/dashboard/scheduling/agenda/new`** (propuesta), «Nueva visita» | Es otro trabajo: crea el evento de agenda y vincula expediente y ticket. Su paso 1 es el mismo que el de tareas, así que se comparte `TaskCoreFields` y no se duplica                                          |

El diálogo **se retira**: con unos 28 campos incumple «más de ~6 campos: página, nunca ventana» (§3.16). `CreateTaskSchedulingDialog` y `SchedulingQuickCreateDialog` dejan de montarse; el orquestador (`scheduling-task-orchestration.ts`) y las reglas de negocio no cambian. `tasks/new` **no** gana secciones de agenda ni de orden: fusionar las dos rutas cambiaría el negocio (solicitud de visita frente a evento directo) y queda fuera de alcance (D5-1).

### 5.3 Flujo propuesto: `operations/tasks/new`

`FormPage` `max-w-3xl`, `h1` «Nueva tarea» («Registra el trabajo, a quién se asigna y para quién es. Los campos con \* son obligatorios.»), `FormErrorSummary`, región `status` y `FormActionBar` con «Cancelar» y «Crear tarea».

| Sección                                             | Campos                                                                                                                                                                                                                                                          |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Datos de la tarea                                   | Título\* (200; ayuda «Usa un verbo y el resultado esperado.»), Tipo\*, Prioridad\*, Modo de ejecución\* (la ayuda cambia con el modo) y Vence\* (`datetime-local`, solo con «Con fecha límite»; oculto en los demás modos, con su error limpiado)               |
| Responsable y destinatario                          | Responsable\* (búsqueda de personas); Tipo de destinatario\* y su campo: Suscriptor, Prospecto o Usuario interno con búsqueda; Área interna con lista; Contratista o Tercero externo con «Nombre del destinatario»\* (160) y «Referencia externa» (opcional)    |
| Visita (solo con «Programada» o «Trabajo de campo») | «Esta tarea requiere coordinar una visita. Después de crearla, elige cómo seguir.» `SegmentedControl` «Agendar ahora» / «Enviar a pendientes», sin valor inicial; ayuda «Si no eliges, la tarea se crea sin solicitud de visita.» (describe la conducta de hoy) |

- **Contexto.** Con `?ticketId=…&fromAssurance=1`, `Alert primary` «Tarea vinculada a un caso» bajo el `h1`.
- **Resultado.** Crear y navegar (R6): a `returnTo` o a la bandeja con `?taskId={id}`, con el detalle abierto (D-A3, que se conserva); Toast «Tarea creada.»; con «Agendar ahora» o «Enviar a pendientes», a la ruta que ya devuelve `createTaskVisitRequestAndRoute`.
- **Retorno.** «Cancelar» y la salida sin cambios vuelven a `returnTo` o a `/dashboard/operations/tasks` con `replace`, sin `taskId`. La lista blanca de `returnTo` queda en la bandeja y se amplía al caso de Mesa de ayuda cuando el CTA de origen lo envía (D5-3).

### 5.4 Flujo propuesto: `scheduling/agenda/new`

**Ruta** hija de la agenda, con su gate (`wfm.schedule.read`) y, además, `canCreateRequest` (las tres claves de §5.1); sin ellas, bloque `forbidden`. `h1` «Nueva visita» («Registra la tarea, la visita y, si hace falta, su orden de trabajo en un solo paso. Los campos con \* son obligatorios.»).

| Sección                                        | Contenido                                                                                                                                                                                        |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Tarea                                          | Los 9 campos de §5.3                                                                                                                                                                             |
| Visita (con «Programada» o «Trabajo de campo») | Tipo de trabajo\*, Fecha de visita\*, Hora de llegada\*, Duración\* (rápidas y horas/minutos), Termina (calculada), Responsable de agenda, Dirección, Municipio, Sector y Coordenadas (opcional) |
| Orden de trabajo (opcional)                    | Interruptor «Crear orden de trabajo»; con él: Resumen\*, Prioridad, Contexto de origen, Referencia externa y Notas                                                                               |

- **Entradas y parámetros.**
  - «Nueva visita» (`primary md`, cabecera de la agenda; hoy «Nueva solicitud» con nombre accesible «Nueva solicitud manual», `SchedulingClient.tsx:1376-1384`).
  - Clic o Enter en una celda libre: `…/new?date=yyyy-MM-dd&start=HH:mm&duration={min}&technicianId={id}`, que prellena fecha, hora, duración y técnico (§3.19).
  - Enlace de CRM o de Inicio: `…/agenda?open=create…` y `…/scheduling?open=create…` redirigen a `…/new` conservando `type` y `expedienteId`.
  - Todos añaden `returnTo` a `/dashboard/scheduling/agenda` con su `view`, fecha base y filtros (ya viven en la URL, §3.19). Solo ids en la URL, nunca nombres.
- **Verificación previa de CRM** (la de `SchedulingClient.tsx:500-551`: expediente listo para instalar y con el avance mínimo, sin evento activo, ticket de instalación): corre al cargar la página con `expedienteId`. Si bloquea, `Alert warning` con el texto actual y «Volver a la agenda»; si ya hay un evento activo, además «Ver evento».
- **Contexto.** `Alert primary` «Agendando instalación para {nombre}.» (la etiqueta que ya se usa) sobre la primera sección.
- **Resultado sin avisos.** Navega a `returnTo` con el evento creado abierto, Toast «Visita creada.» (con el texto de `buildOrchestrationFeedback`) y foco al `h1` de la agenda.
- **Resultado con avisos** (la tarea se creó, pero falló vincular el ticket, el expediente o su transición): la página **no** navega ni deja reenviar; muestra `Alert warning` con el texto actual («La tarea se creó, pero no fue posible actualizar el expediente automáticamente. …») y «Ir a la agenda» y «Ver tarea».

### 5.5 Capa, tamaño y foco

| Aspecto           | `tasks/new`                                                                                                                         | `agenda/new`                                                 |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Capa              | Página `FormPage` + `FormActionBar`                                                                                                 | Igual                                                        |
| Foco al llegar    | `h1` «Nueva tarea»                                                                                                                  | `h1` «Nueva visita»; con un bloqueo de CRM, la alerta        |
| Guardia de salida | R7; el `ConfirmDialog` devuelve el foco al control que lo abrió                                                                     | R7                                                           |
| Foco de retorno   | `h1` de la bandeja, o el detalle abierto (su título)                                                                                | `h1` de la agenda; el evento abierto toma el foco de su peek |
| Guarda del velo   | Sin capa: la guardia de salida la sustituye. Los buscadores de personas y registros ya no necesitan `useMarkTouched` fuera de capas | Igual                                                        |

### 5.6 Estados

| Estado                                   | `tasks/new`                                                                                        | `agenda/new`                                                                                                                                |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Cargando                                 | Esqueleto con la forma de cada `Card` (hoy `SkeletonBlock h-48`)                                   | Igual, más «Preparando la instalación…» si hay `expedienteId`                                                                               |
| Error de carga                           | `ErrorState` con «Volver a cargar»                                                                 | Igual; los bloqueos de CRM no son errores de carga                                                                                          |
| Buscador de personas no disponible (403) | Se conserva el texto actual de `OperationsUserPicker`                                              | Igual                                                                                                                                       |
| Validación                               | R4. «Fecha objetivo» pasa a «Vence» y su error a «Elige cuándo vence la tarea.»                    | R4; más «Elige la fecha de la visita.», «Elige la hora de llegada.», «La duración mínima es de 15 minutos.» y «Resume la orden de trabajo.» |
| Envío                                    | R3                                                                                                 | R3; el orquestador crea tarea, evento y vínculos en secuencia                                                                               |
| Error del servidor                       | `Alert error` «No se pudo crear la tarea» sobre la primera sección, con el mapeo de errores actual | Igual; con un fallo después de crear la tarea, aplica «Resultado con avisos» y no se reenvía                                                |
| Permisos                                 | Sin crear: `forbidden` «No tienes acceso a crear tareas» (hoy se ve el formulario)                 | Sin las tres claves: `forbidden` «No tienes acceso a crear visitas»                                                                         |
| 390 px                                   | Una columna; barra de acciones a `flex-1`; buscadores a ancho completo                             | Igual; la sección «Visita» apila fecha, hora y duración                                                                                     |

### 5.7 Textos visibles (revisados)

| Hoy                                                                                            | Propuesto                                                                                | Motivo                     |
| ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | -------------------------- |
| «Crear tarea» (título y botón de cabecera)                                                     | `h1` «Nueva tarea»; botón de la bandeja «Nueva tarea»; envío «Crear tarea»               | §3.28                      |
| «Titulo», «Modo de ejecucion»                                                                  | «Título», «Modo de ejecución»                                                            | Tildes                     |
| «Fecha objetivo»                                                                               | «Vence»                                                                                  | §3.28                      |
| «Referencia del destinatario» (`TaskCoreFields.tsx:427`)                                       | «Referencia externa» (opcional); ayuda «Contrato, código u otra referencia del tercero.» | §3.28 prohíbe el término   |
| «Visible para la operacion en la tabla y el detalle.»                                          | «Se ve en la bandeja y en el detalle de la tarea.»                                       | Tilde y lenguaje           |
| Área «NOC» (`TaskIntakeClient.tsx:56-60`)                                                      | «Monitoreo operativo»                                                                    | `system-vocabulary-review` |
| «Tarea vinculada a ticket»                                                                     | «Tarea vinculada a un caso»                                                              | Vocabulario                |
| «Creando...»                                                                                   | Spinner del botón con `aria-busy`, sin texto                                             | §3.1                       |
| «Nueva solicitud» / «Nueva solicitud manual» / «Solicitud manual de visita»                    | «Nueva visita»                                                                           | §3.19                      |
| «Paso 1 de 3», «Agenda», «Operaciones de seguimiento»                                          | Secciones «Tarea», «Visita», «Orden de trabajo (opcional)»                               | §3.13                      |
| «Referencia externa de origen (Opcional)», «Notas / Instrucciones de campo», «Sector / Barrio» | «Referencia externa (opcional)», «Notas para campo», «Sector o barrio»                   | Sentence case, sin barras  |

### 5.8 Criterios de aceptación

- **CA-TR-01.** `/dashboard/operations/tasks/new` es `FormPage` con las tres secciones de §5.3 y `FormActionBar` «Cancelar» / «Crear tarea»; el `Panel` «Crear tarea» desaparece.
- **CA-TR-02.** Sin `operations.tasks.create` ni `operations.tasks.create_crm_installation`, la ruta muestra `forbidden` y no el formulario; los CTA de origen siguen sin pintarse sin ese permiso.
- **CA-TR-03.** «Vence» aparece solo con «Con fecha límite»; al cambiar de modo se oculta y se limpia su error.
- **CA-TR-04.** La sección «Visita» aparece solo con «Programada» o «Trabajo de campo»; sin elegir, la tarea se crea sin solicitud de visita y la ayuda lo dice.
- **CA-TR-05.** Con ≥2 errores aparece `FormErrorSummary` con foco; con 1, el foco va al campo; ningún campo exige un valor que hoy no exigía.
- **CA-TR-06.** Los resultados de búsqueda de destinatarios muestran nombre y, debajo, municipio o tipo; nunca documento, teléfono, dirección ni correo de personas externas (hoy el dato secundario de un prospecto puede ser su documento o correo, `TaskCoreFields.tsx:83-91`).
- **CA-TR-07.** Crear con éxito navega a `returnTo` o a la bandeja con `?taskId=` y el detalle abierto, con Toast «Tarea creada.»; con «Agendar ahora»/«Enviar a pendientes» va a la ruta de `createTaskVisitRequestAndRoute`; el payload de `tasksApi.create` es el de hoy.
- **CA-TR-08.** «Cancelar» sin cambios vuelve a `returnTo` o a la bandeja sin `taskId`; con cambios pide la confirmación de R7; ningún `returnTo` fuera de la lista blanca se sigue.
- **CA-TR-09.** Un error de creación aparece sobre la primera sección como «No se pudo crear la tarea», con mensaje traducido; lo escrito se conserva.
- **CA-TR-10.** Ningún texto de la página contiene «Titulo», «ejecucion», «Fecha objetivo», «Referencia del destinatario», «NOC» ni «ticket».
- **CA-TR-11.** `/dashboard/scheduling/agenda/new` existe, con el gate de la agenda y `canCreateRequest`; «Nueva visita» y la celda libre de la agenda enlazan a ella con `returnTo`.
- **CA-TR-12.** La celda libre abre la página con fecha, hora, duración y técnico prellenados desde la URL, que lleva solo ids.
- **CA-TR-13.** `…/agenda?open=create&type=INSTALLATION&expedienteId=…` y `…/scheduling?open=create` redirigen a `…/agenda/new` conservando `type` y `expedienteId`.
- **CA-TR-14.** Con `expedienteId`, la verificación previa corre al cargar; un bloqueo muestra `Alert warning` con «Volver a la agenda» y no el formulario.
- **CA-TR-15.** La página tiene las secciones «Tarea», «Visita» y «Orden de trabajo (opcional)» sin «Paso n de 3»; las dos últimas se muestran según el modo y el interruptor.
- **CA-TR-16.** Sin avisos, crear navega a la agenda con el evento abierto, Toast «Visita creada.» y foco en su `h1`; con avisos, la página queda en su sitio con `Alert warning`, «Ir a la agenda» y «Ver tarea», y no permite reenviar.
- **CA-TR-17.** `CreateTaskSchedulingDialog` y `SchedulingQuickCreateDialog` no se montan en ninguna pantalla; `scheduling-task-orchestration.ts` y `finalizeTaskSchedulingCreate` conservan su lógica y sus llamadas a la API.
- **CA-TR-18.** A 390 px ambas páginas son de una columna, con la barra fija y controles de 44 px o más.

---

## 6. Dependencias del DS y `[BLOQUEO-DS]`

**Contratadas en v2.37 y sin construir en `packages/ui`** (no son `[BLOQUEO-DS]`: el contrato las define; las construye fe-platform antes o dentro de B12, con ds-owner por el carril rápido):

| Pieza                                                               | Fuente                                        | Hallazgo                                                                                                     | Flujos  |
| ------------------------------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------- |
| `ConfirmDialog` con motivo (campo, mínimo y contador) y slot `note` | §3.16, §3.28, §3.29 fila 6                    | `ConfirmDialog.tsx` solo expone `confirmation`, `children` y `returnFocusFallbackRef`; no hay motivo ni nota | 3, 4    |
| Side peek `size` `sm\|md\|lg`                                       | §3.16                                         | `OperationalSidePeek.tsx:19` solo admite `'default' \| 'wide'`; `wide` equivale a `lg`                       | 4       |
| Guardia de salida de página (enlaces, `beforeunload`, atrás)        | §3.13                                         | `FormPage.tsx` no la trae; el único `beforeunload` del portal es `SubscriberFiscalSection.tsx`               | 2, 3, 5 |
| `NetworkAddressCell` con «Copiar» (ola 6)                           | §3.29 fila 2; fila 10 de la tabla de la ola 4 | No existe en `@iwana/ui`                                                                                     | 3, 4    |
| Mapa único y `ProvisioningStatusBadge` (ola 6)                      | §3.29 fila 1                                  | No exportado por `@iwana/ui`                                                                                 | 3, 4    |
| `FormPage` adoptado en el portal (ola 6)                            | §3.13                                         | Existe en `@iwana/ui` y no tiene ningún uso en `apps/portal`                                                 | 2, 3, 5 |

**`[BLOQUEO-DS]`** (lo que v2.37 no tiene):

| #   | Flujo | Necesidad                                                                                                             | Propuesta                                                                                                                     | Estado                                                            |
| --- | ----- | --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| 1   | 2     | `RadioCardGroup` para «Origen del bloque» y «Dirección base de la red»: v2.37 no tiene receta para tarjetas de opción | Se evita con `SegmentedControl` (§3.9) y `Select` (§3.2) con etiquetas cortas                                                 | Resuelto sin pieza nueva; solo bloquea si el dueño exige tarjetas |
| 2   | 5     | `TimePicker` de §3.19 para «Hora de llegada» (hoy `Select` de horas, paliativo)                                       | Se conserva el paliativo                                                                                                      | Heredado: fila 4 de la tabla de la ola 4, ola 6                   |
| 3   | 5     | `SegmentedControl` de valor compuesto para la duración (rápidas y horas/minutos)                                      | Se conserva tal cual                                                                                                          | Heredado: fila 7, «se queda»                                      |
| 4   | 4     | Botón de texto de 44 px con puntero fino («Agregar interfaz»; la E2E lo mide)                                         | Se conserva el `min-h-11` local                                                                                               | Heredado: fila 13, «se queda»                                     |
| 5   | 5     | `Combobox` de destinatario como pieza (contrato §3.28 lo describe como receta)                                        | Se reutilizan `SearchablePicker` y `OperationsUserPicker` (ya con roles ARIA de combobox), con el dato secundario de CA-TR-06 | Sin pieza en `@iwana/ui`; decide ds-owner si se promueve          |
| 6   | 3, 5  | `PageHeader` de §3.13 / E9 para el `h1` de las páginas                                                                | Cabecera vigente de la pantalla hasta la ola 6                                                                                | Heredado: ola 6                                                   |

Ningún flujo necesita un token nuevo.

**Alcance de B12 (ola 5, flujos 1 y 4).** Se implementa solo lo que esos flujos necesitan, con la receta del contrato v2.37 y por el carril rápido de ds-owner:

| Pieza                                                                             | Flujos   | Alcance                                                 |
| --------------------------------------------------------------------------------- | -------- | ------------------------------------------------------- |
| `ConfirmDialog` con motivo (campo, mínimo 10, máximo 500, contador) y slot `note` | 4 y D1-3 | Nueva en `@iwana/ui` (§3.16)                            |
| `OperationalSidePeek size="lg"` (`sm\|md\|lg`)                                    | 4        | Reemplaza `'default' \| 'wide'`; `wide` equivale a `lg` |
| `Dialog md` con campos (receta de §3.16)                                          | 1, 4     | Primitive existente; sin pieza nueva                    |

B12 construye solo `ConfirmDialog` con motivo y `OperationalSidePeek size="lg"`. Van a la ola 6: `NetworkAddressCell`, el mapa único con `ProvisioningStatusBadge`, `FormPage` en el portal y la guardia de salida.

Flujo 3: el dueño eligió la opción C, pasarlo a la ola 6 con `FormPage` y la guardia de salida (ver §8 bis).

## 7. Fuera de alcance

- Cualquier cambio de API, permisos, reglas de negocio, estados del servicio o del orquestador de visitas.
- Confirmación al activar o desactivar desde la **fila** de routers y redes (decisión 4 del 2026-12-10): ver D1-3. Inactivar o activar una **interfaz** desde el detalle: sin cambios (D4-3).
- El `Aviso fijo` y el menú de fila de las cuatro listas de Red; las filas de `Table` y `FilterChip` de §3.29, y el bloque «Servicio técnico» de la orden.
- Los campos «Descripción» y «Vínculos» de «Nueva tarea» del contrato (§3.28): la pantalla de hoy no los tiene y los vínculos piden buscar casos, eventos y órdenes que el cliente no consulta (D5-2).
- Reservar una IP desde la orden y deshacer una certificación (R6 bis): no dibujados en el contrato.
- Una variante de `tasks/new` que cree el evento de agenda directamente: sería un cambio de negocio.

## 8. Decisiones del dueño

El dueño/CTO aceptó las recomendaciones de las 14 decisiones el 2026-12-13 (incluida la página previa a «Regularizar», D3-1). La columna «Resuelta» es la respuesta elegida; las de los flujos 2 y 5 rigen en la ola 6.

| #    | Flujo | Pregunta                                                                                                                     | Resuelta (recomendación aceptada)                                                                                                                                                                                  |
| ---- | ----- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| D1-1 | 1     | El contrato dibuja 5 campos y el router tiene «Notas», que la API acepta                                                     | Conservarlo como sexto campo opcional; quitarlo borraría una función                                                                                                                                               |
| D1-2 | 1     | En el alta, ¿la primaria sigue siendo «Guardar y agregar red» (encadena con la página del flujo 2)?                          | Sí, conserva el comportamiento actual; «Guardar router» queda como secundaria. Hasta la ola 6 el encadenamiento apunta a la pantalla de redes vigente                                                              |
| D1-3 | 1     | Activar y desactivar desde la fila hoy no confirma; la decisión 4 (2026-12-10) pide `ConfirmDialog`                          | Incluirlo en B12, con el mismo diálogo que usa el detalle (flujo 4)                                                                                                                                                |
| D2-1 | 2     | Editar una red existente (6 campos editables, no dibujado): ¿`Dialog md`, panel lateral o página?                            | `Dialog md` (§2.3): es una edición corta y evita otra ruta. Ola 6                                                                                                                                                  |
| D2-2 | 2     | ¿Un solo formulario con secciones o un asistente por pasos?                                                                  | Un solo formulario: el asistente actual ya sugiere valores y el resumen «Revisa antes de guardar» hace de último paso. Ola 6                                                                                       |
| D2-3 | 2     | Tras crear, ¿vuelve a la lista de redes o al detalle del router de origen?                                                   | A `returnTo` si lo hay (detalle o lista) y, si no, a la lista de redes. Ola 6                                                                                                                                      |
| D3-1 | 3     | ¿Dónde se eligen router, red, IP, método y contrato antes del `ConfirmDialog`: página, panel lateral `md` o `Dialog lg`?     | Página: el contrato ya la anticipa, son 6 campos con contexto de la orden y un resultado largo que se debe leer y copiar. **Resuelta: «Página (ola 6)»**, con `FormPage` y la guardia de salida (opción C, §8 bis) |
| D3-2 | 3     | Tras regularizar, ¿se queda en la página con el resultado y la instrucción, o vuelve a la cola con un Toast?                 | Quedarse con el resultado: la instrucción manual no puede perderse en un aviso que desaparece                                                                                                                      |
| D4-1 | 4     | «Corregir dirección» y «Convertir referencia LAN» no están dibujados: ¿`Dialog md` cada uno?                                 | Sí, por analogía con «Editar router» (3 campos, con la casilla de confirmación dentro del diálogo)                                                                                                                 |
| D4-2 | 4     | ¿Se añaden al pie del detalle «Editar router» y activar o desactivar, hoy solo en la tabla?                                  | Sí, como fija §3.29; es la entrada natural después de leer el detalle                                                                                                                                              |
| D4-3 | 4     | ¿Inactivar o activar una interfaz pide confirmación?                                                                         | No: el contrato no lo pide y el efecto se revierte al instante                                                                                                                                                     |
| D5-1 | 5     | El diálogo de 3 pasos crea tarea, visita y orden: ¿página propia en Programación o retirar la agenda y la orden de ese alta? | Página `agenda/new`; retirar agenda y orden cambiaría el negocio (CRM, ticket, orden). Ola 6                                                                                                                       |
| D5-2 | 5     | «Descripción» y «Vínculos» del contrato no existen en la pantalla actual: ¿entran?                                           | No en esta entrega; se registran como divergencia con el contrato y se abre un encargo aparte con datos de caso, evento y orden. Ola 6                                                                             |
| D5-3 | 5     | «Cancelar» desde un caso de Mesa de ayuda hoy vuelve a la bandeja de tareas: ¿vuelve al caso?                                | Sí: ampliar la lista blanca de `returnTo` a la ruta del caso, que fija fe-platform al verla. Ola 6                                                                                                                 |

### 8 bis. Evidencia: ¿el flujo 3 necesita la guardia de salida o `FormPage`?

Resuelto por el dueño: opción C, el flujo 3 pasa a la ola 6 con `FormPage` y la guardia de salida. Con la página aprobada (D3-1), estos CA las exigen:

| CA       | Qué exige                                                                                            | Pieza de la que depende                                                                        |
| -------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| CA-RG-02 | La página es `FormPage` con dos secciones                                                            | `FormPage` (existe en `@iwana/ui`, sin uso en `apps/portal`)                                   |
| CA-RG-03 | Valida antes de abrir el `ConfirmDialog`; con errores aplica R4 (`FormErrorSummary` desde 2 errores) | `FormPage` / `FormActionBar` / `FormErrorSummary`                                              |
| CA-RG-14 | Con cambios sin guardar, «Cancelar» y los enlaces internos piden confirmación (R7)                   | Guardia de salida: no existe en `@iwana/ui`; solo `SubscriberFiscalSection` usa `beforeunload` |
| CA-RG-15 | A 390 px sin desborde y controles de 44 px                                                           | `FormActionBar` con `flex-1` (R10)                                                             |

Sin la guardia, CA-RG-14 no se cumple. Sin `FormPage`, fallan CA-RG-02 y, por R4, CA-RG-03. La alternativa de D3-1 (panel lateral `md` o `Dialog lg`) los reemplaza por el velo inerte de R2: CA-RG-02 y CA-RG-14 se reescriben y la guardia deja de hacer falta, pero se pierde la página que el contrato anticipa y el resultado largo viviría en una capa.

### 8 ter. Deuda anotada

- ~~**Tarea duplicada al reenviar (orquestador de visitas):** `createTaskWithOptionalScheduling` no distingue un fallo antes o después de crear la tarea; reenviar puede duplicarla.~~ **Resuelta** en `5344337a`: llave `Idempotency-Key` en `POST /tasks` y reanudación desde el paso que falló; la OT solo en `FIELD_SERVICE`. No cambia ningún CA de los flujos 1, 3 y 4.
- **Deuda que queda del orquestador de visitas:** (1) recargar la página pierde la llave y el reenvío cuenta como envío nuevo; (2) si se pierde la respuesta de `POST /wfm/events`, puede quedar un evento huérfano y el reintento chocar con él por agenda (WFM no tiene llave).
- **«Nueva tarea» (`TaskIntakeClient`) envía también la llave** `Idempotency-Key` en `POST /tasks`, la misma en todos los reintentos de la página montada; el 409 `IDEMPOTENCY_CONFLICT` muestra «La tarea ya existe». Queda la misma deuda que en visitas: recargar la página pierde la llave y el reenvío cuenta como envío nuevo.

## 9. Impacto en pruebas

Una expectativa de spec o E2E solo cambia con motivo escrito, y un CA nunca se ajusta para que pase. Lo que esta spec movería, y el motivo:

| Archivo                                                                                                                                                                                                                                       | Cambio                                                                                                                                                               | Motivo                                         |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `e2e/tests/portal-network-interfaces-a11y.spec.ts` (`:507,557,600,647-651,720,813`)                                                                                                                                                           | Botones «Registrar router», «Añadir interfaz», «Regularizar» y roles `dialog` del panel pasan a «Nuevo router», «Agregar interfaz» y a los diálogos y páginas nuevos | Flujos 1, 3 y 4                                |
| `e2e/tests/portal-operations-bandeja-ot.spec.ts` (`:634,711`)                                                                                                                                                                                 | Encabezado «Crear tarea» → «Nueva tarea»; enlace «Crear tarea» → «Nueva tarea»                                                                                       | Flujo 5; la CA-07 (no monta la OT) se conserva |
| `e2e/tests/portal-wfm-scheduling.spec.ts` (`:1668-1687`)                                                                                                                                                                                      | «Nueva solicitud manual» → «Nueva visita» (el 2.5.3 se mantiene) y el diálogo pasa a página                                                                          | Flujo 5                                        |
| Specs de `NetworkRouterDrawer`, `Ipv4NetworkDrawer`, `AssistedIpv4NetworkDrawer`, `NetworkRouterDetailSidePeek`, `NetworkProvisioningComponents`, `CreateTaskSchedulingDialog`, `TaskForm`, `TaskIntakeClient` y `OperationsCreateTaskAction` | Se reescriben sobre los contenedores nuevos; los casos de foco de retorno, velo con campos tocados y 2.5.3 se conservan                                              | Flujos 1 a 5                                   |

## 10. No verificado

- **Lector de pantalla:** ni el orden de lectura de las capas apiladas (peek, diálogo y `ConfirmDialog`) ni los anuncios de región viva se probaron; solo se leyó el código.
- **Contrato y lámina:** no se abrió la lámina `prototipo_lenguaje_visual_unico.html`; el contrato v2.37 se leyó en §3.13, §3.16, §3.28, §3.29 y las enmiendas citadas. §3.28 se confirmó por `grep` (secciones «Tareas», «Nueva tarea» y «Excepciones de visitas»).
- **Mensajes del servidor:** de los 38 códigos de `NETWORK_ERROR_CODES` solo se citan los que el contrato traduce; falta confirmar cuáles tienen texto en los `network-*-labels.ts`.
- **Orquestador de visitas:** `createTaskWithOptionalScheduling` no distingue un fallo antes o después de crear la tarea. El resultado «con avisos» de §5.4 solo cubre los fallos posteriores que ya detecta `finalizeTaskSchedulingCreate`; el riesgo de tarea duplicada al reenviar quedó resuelto fuera de B12 (ver §8 ter).
- **Rutas e interceptación de «atrás»:** los nombres de ruta son propuestas; la versión de Next instalada no se verificó contra R7 (botón «atrás»).
- **Contrastes y 390 px:** no se midieron; se reutilizan las recetas y cifras del contrato. Los datos secundarios de los buscadores de personas internas (`OperationsUserPicker`) no se revisaron.
- **Sin datos reales ni PII** en esta spec; los ejemplos son los de R11.
