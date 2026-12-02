# Spec UX — Búsqueda global del portal (apps/portal)

| Campo | Valor |
| --- | --- |
| **Versión** | 1.1 |
| **Estado** | Aprobada por el CTO, 2026-11-30 (v1.1), con ADR-119. Pendientes de AI-SEC-ENG cerrados salvo la verificación legal P-10, que no bloquea (§12) |
| **Autor** | AI-PROD-UX |
| **Módulo** | Shell portal (`apps/portal`), encabezado y hoja móvil |
| **Identidad** | [Firma iWana](./2026-07-12-firma-iwana-diseno-visual-design.md): patrones command palette, side peek, empty states por intención, skeletons con forma |
| **Vecinos** | [Menú lateral reagrupado](./2026-11-30-portal-sidebar-reagrupacion-ux.md) (fuente única de módulos, UX-NAV-01) · [HLD búsqueda global transversal](../hlds/HLD-TRANSVERSAL-BUSQUEDA-GLOBAL-v1.0.md) (consola de plataforma con Typesense; este documento no depende de él) · ADR-119 |
| **Cambios** | Después de congelar, cada cambio sube versión y se notifica a fe-platform y sr-qa. Nunca se parchea en silencio. **v1.1 (2026-11-30):** alineada con la revisión de AI-SEC-ENG a ADR-119 (`POST`, datos secundarios aprobados, recientes en servidor, mínimo de 3 caracteres, límite de uso). Nuevos CA-44 a CA-47 |

## 1. Problema (resumen)

- Cada tecla dispara 3 consultas desde el navegador y los errores o 403 se pintan como «sin resultados».
- Los resultados muestran documento, teléfono y correo en claro (subtítulo y fragmentos resaltados), y el resultado «usuario» lleva el correo en la URL.
- Los módulos son una lista fija desalineada del menú, el texto sale corrupto («M?dulos») y la ARIA está rota (varios listbox, `aria-controls` huérfano, botón dentro de `option`).
- Enter puede abrir un resultado de la consulta anterior, y la hoja móvil no atrapa el foco.

## 2. Principios

1. **Una caja, un Enter.** El operador escribe lo que tiene (cédula, teléfono, número de ticket, serial, nombre) sin elegir tipo. Si el dato identifica a un único registro, ese registro queda activo y Enter lo abre.
2. **Identificadores exactos, nombres tolerantes.** Documento, NIT, teléfono, correo, CUN, serial, MAC e IP solo coinciden completos (el servidor normaliza `+57`, espacios, guiones y puntos). Los nombres toleran tildes y errores de tipeo.
3. **Nada de PII en claro.** Ni en la fila, ni en el texto accesible, ni en la URL (el término viaja en el cuerpo de un `POST`). La fila dice *qué* coincidió («Coincide el teléfono»), nunca el valor. Única excepción aprobada: los últimos 4 dígitos del documento del suscriptor.
4. **Solo lo que el rol puede abrir.** El permiso es el rol más el permiso del listado canónico de cada módulo (un técnico no ve suscriptores aunque tenga la lectura de suscriptores). Un grupo sin permiso no existe: ni vacío, ni error, ni pista. La coincidencia exacta y los conteos se calculan solo sobre lo visible.
5. **Un fallo no borra lo demás.** El error es por grupo y se ve. «Sin resultados» solo significa que se buscó y no hay.
6. **Enter solo abre lo que se ve para el texto actual.** Nunca el resultado de una consulta anterior.
7. **Una sola superficie accesible.** Un combobox, un listbox, foco siempre en el campo (APG Combobox con `aria-activedescendant`).

## 3. Capas

| Capa | Entrega | Backend nuevo | CA |
| --- | --- | --- | --- |
| 0 | Correcciones sobre la UI actual: PII fuera de filas y fragmentos, texto y separador corruptos, error por grupo, 403 omitido, módulos desde `portal-nav.ts` con permisos, ARIA, Enter seguro, hoja móvil con `ShellSearchSheet`, contraste, objetivos táctiles, etiquetas en lugar de enums, destino de usuario sin PII, mínimo de 3 caracteres y espera de 250 ms | No | CA-1 a CA-15 y CA-44 |
| 1 | `POST /api/v1/portal/search` con cuerpo `{ q, limit }` (ADR-119), identificadores exactos, «Mejor coincidencia», homónimos, documento enmascarado, entidades nuevas, estado por grupo desde el servidor, límite de uso | Sí | CA-16 a CA-30 y CA-45 a CA-47 |
| 2 | Recientes en el estado vacío y prefijos de alcance (`#`, `>`, `@`, `?`) | Sí (recientes en servidor) | CA-31 a CA-37 |
| 3 | Página «Ver todos» por grupo | Sí (paginar por grupo) | CA-38 a CA-43 |

**Fuera de alcance (capa 4):** acciones rápidas desde el resultado (llamar, crear ticket) y previsualización del registro sin salir de la búsqueda.

## 4. Superficie y anatomía

### 4.1 Contenedor

| Viewport | Superficie | Reglas |
| --- | --- | --- |
| ≥ 1024 px | Popover bajo el campo, ancho del campo, `z-(--z-popover)`, alto máximo `min(70vh, 480px)` con scroll interno | Sin cabecera «Búsqueda global»: el campo ya se nombra. Pie con ayuda de teclado (§8). Cierra con clic fuera, Esc y al navegar |
| < 1024 px | `ShellSearchSheet` (`packages/ui`): diálogo modal a pantalla completa, portalado a `body`, título «Buscar» | Foco inicial en el campo, trampa de Tab, Esc cierra, el foco vuelve al botón «Buscar» del encabezado, se cierra al cruzar a 1024 px. El listbox va en línea dentro de la hoja. Sin pie de ayuda de teclado |

Una sola instancia de `GlobalSearch`. La hoja de `TopHeader.tsx` (`max-lg:fixed`) se retira.

### 4.2 Campo

- Texto de marcador y nombre accesible: «Buscar en el portal». Marcador `text-gray-500` (el `gray-400` actual no llega a 4,5:1).
- Atajo visible «Ctrl K» / «⌘ K» (solo ≥ 1024 px). Ctrl/⌘+K abre y selecciona el texto.
- Botón «Borrar búsqueda» dentro del campo, visible solo con texto. Objetivo de 44 px en móvil y 32 px en escritorio.
- `maxLength` 80. Se recorta con `trim` y se eliminan caracteres de control al pegar. Mínimo 3 caracteres para texto libre; un identificador reconocido (documento, teléfono, CUN, etc.) se busca desde que su patrón es válido.
- `autocomplete="off"`, `spellcheck="false"`, `autocapitalize="off"`, `enterkeyhint="search"`.

### 4.3 Fila de resultado

```text
[icono 36]  Título (semibold, 1 línea, truncado; resaltado solo aquí)        [chip de estado]
            Dato secundario sin PII (text-xs gray-600, 1 línea, truncado)
            [Coincide el teléfono]   ← solo si coincidió un identificador
```

- La fila es `<a role="option" href="{ruta por id}" tabindex="-1">` (permite Ctrl/⌘+clic y Ctrl/⌘+Enter en pestaña nueva). Dentro, solo texto: ningún botón ni enlace anidado.
- Alto mínimo 44 px. Separadores « · » en `aria-hidden`; el nombre accesible lee «título, tipo, dato secundario, estado».
- Activa: `bg-iwana-surface-soft` + barra lima + anillo con la receta de `interactiveFocusClassName`, para no depender del color (la barra lima da 2,01:1 y el fondo 1,06:1, como en el menú). Se pide receta a ds-owner (§13).
- Resaltado `SearchHighlight` (`<mark>`) solo sobre el título. Se retiran los `SearchSnippetPill`: hoy cargan correo y documento.
- Iconos de `lucide-react` ya usados en el menú; sin repetir uno entre tipos distintos.

### 4.4 Qué dato secundario muestra cada tipo

Aprobado por AI-SEC-ENG (P-1 a P-4, §12). El primer dato de la columna secundaria (el estado) va como chip a la derecha; el resto, en la línea secundaria separado por « · ». Las fechas usan `format-date.ts`.

| Tipo (grupo) | Título | Dato secundario permitido | Destino (por id) | Capa |
| --- | --- | --- | --- | --- |
| Suscriptor | Nombre o razón social; «Suscriptor anonimizado» si aplica | Estado · tipo de persona · municipio del servicio principal (oculto si el titular está bloqueado o anonimizado) · «Doc. ···1234» (últimos 4 dígitos, siempre, también con `DOCUMENT_READ`). Capa 0: estado y ciudad; el documento enmascarado llega con la capa 1 | `/dashboard/crm/subscribers/{id}` (existe) | 0 |
| Oportunidad | Número o nombre | Estado · canal · municipio · fecha de creación. Capa 0: estado y municipio | `/dashboard/crm/expedientes/{id}` (existe) | 0 |
| Usuario | Nombre («Usuario sin nombre» si falta; nunca el correo) | Rol en lenguaje visible (`PORTAL_USER_ROLE_LABELS`, nunca «ADMIN») · estado · sede. Capa 0: sin sede si el listado no la trae | Ver DEC-4 (§9) | 0 |
| Módulo | Etiqueta del menú | Nombre del área («Ventas y atención») | `href` del menú | 0 |
| Ticket | Número o CUN (el que coincidió) | Categoría · estado · fecha de radicación. Sin asunto ni titular | `/dashboard/assurance/tickets/{id}` (existe) | 1 |
| Contrato | Número o alias | Estado · plan · municipio. Se puede buscar por dirección de instalación, pero no se muestra | `/dashboard/crm/subscribers/{subscriberId}/services/{contractId}` (existe) | 1 |
| Factura | Número | Estado · período · vencimiento. Sin valor | Sin detalle por id (DEC-2) | 1 |
| Orden de trabajo | Número | Tipo · estado · fecha programada · municipio. Sin dirección ni técnico | `/dashboard/operations/execution-orders?executionOrderId={id}` (DEC-2) | 1 |
| Equipo | Serial o MAC (el que coincidió) | Marca y modelo · estado · bodega. Sin titular | `/dashboard/inventory?abrir={id}` (DEC-2) | 1 |
| Dirección IP | Dirección IP | Tipo de asignación · estado. Sin titular | Fuera de la fase 1 (ADR-119 §2) | 1 |

**Prohibido en todos los tipos:** documento completo, teléfono, correo, dirección completa, coordenadas, texto libre (asunto, notas) y montos. Los valores de enum siempre salen con su etiqueta.

**Chip de coincidencia:** solo cuando el identificador que coincidió no es el título: «Coincide el documento», «Coincide el NIT», «Coincide el teléfono» y «Coincide el correo» (suscriptor, oportunidad) y «Coincide la dirección» (contrato). Ticket, equipo e IP ya muestran el identificador en el título y no llevan chip.

No hay desambiguadores adicionales (año de alta, número de servicios, nombre del suscriptor en otras entidades): no están aprobados.

## 5. Flujos

### A. Operador con la cédula o el teléfono (cliente en llamada)

1. Ctrl/⌘+K (o clic en el campo). El texto previo queda seleccionado.
2. Pega «10.000.001» o «+57 300 000 0000». El campo acepta puntos, espacios y guiones.
3. A los 250 ms más la latencia aparece el grupo **Mejor coincidencia** con un único suscriptor, ya activo, con chip «Coincide el documento» o «Coincide el teléfono».
4. Enter abre la ficha. Tres acciones, sin tocar el ratón.
5. Si Enter se pulsa antes de la respuesta (DEC-1): no navega; se pide la búsqueda de inmediato y, si llega una coincidencia exacta para el mismo texto, se abre. Si el texto cambió, se descarta.
6. Sin coincidencia: estado «sin resultados» con la sugerencia para dígitos (§7).

### B. Homónimos («Carlos Pérez», 3 suscriptores)

1. Aparece el grupo Suscriptores con 3 filas y **ninguna activa**; Enter no hace nada.
2. Cada fila se distingue por estado, tipo de persona, municipio y los últimos 4 dígitos del documento («Doc. ···1234»); sin municipio si el titular está bloqueado o anonimizado.
3. ↓ y Enter abren la elegida. Si no basta, el operador pide la cédula, la pega encima (el texto se selecciona al abrir) y vuelve al flujo A.

### C. Sin permiso

- Una asesora sin lectura de facturas busca «Factura 0001»: el grupo Facturas y el módulo Facturas no aparecen, no hay aviso de acceso ni de «resultados ocultos» y la red no muestra un 403. Si nada más coincide, ve el estado «sin resultados» normal. Lo mismo ocurre con un técnico y Suscriptores aunque su perfil tenga la lectura de suscriptores: el permiso exige el rol y el permiso del listado canónico del módulo.

### D. Fallo parcial

1. Falla el proveedor de Tickets. Suscriptores y Oportunidades responden.
2. Los grupos que respondieron se pintan. En el lugar de Tickets hay una fila «No pudimos buscar en Tickets. Reintentar» (opción activable con Enter, reintenta solo ese grupo).
3. Los resultados nunca se ocultan por el error de otro grupo. Si fallan todos: error total (§7).

### E. Móvil

1. Toca el icono «Buscar» del encabezado: se abre la hoja y el foco va al campo; el teclado del sistema sube.
2. Los resultados ocupan el resto de la hoja con scroll interno; cada fila mide ≥ 44 px.
3. Tocar una fila navega y cierra la hoja. «Cerrar búsqueda» o Esc cierran y devuelven el foco al icono.
4. Girar o ensanchar a ≥ 1024 px cierra la hoja.

### F. Reciente (capa 2)

1. Abre la búsqueda sin escribir: ve «Recientes» (hasta 10) y debajo «Ir a».
2. ↓ Enter abre el último registro consultado, sin escribir nada.

## 6. Estados

| Estado | Condición | Qué se ve |
| --- | --- | --- |
| Vacío inicial (capa 0 y 1) | Campo vacío o menos de 3 caracteres (sin identificador válido) | Línea de ayuda + grupo «Ir a» con todos los módulos que el rol ve, agrupados por área como el menú (dentro del mismo listbox) |
| Vacío inicial (capa 2) | Igual | «Recientes» (si hay) y «Ir a». Sin recientes, igual que capa 1, más la línea de prefijos |
| Escribiendo | Texto distinto de la consulta de los resultados | Se conservan los resultados anteriores; ninguna opción activa; ↓ y Enter no actúan hasta que lleguen los nuevos |
| Cargando | Petición en curso | Con resultados previos: se conservan, barra de progreso de 2 px arriba y `aria-busy="true"`. Sin resultados previos y más de 300 ms: 3 filas esqueleto con la forma de la fila. Sin spinner. `prefers-reduced-motion`: sin animación |
| Resultados | Respuesta para el texto actual | Grupos en el orden de §6.1. Sin coincidencia exacta no hay opción activa |
| Con más resultados | `total` > mostrados | Encabezado «5 de 12». Capas 0 a 2: línea «Hay 7 más. Afina la búsqueda para verlos.» (no es opción). Capa 3: opción «Ver todos (12)» |
| Sin resultados | Todos los grupos respondieron vacíos | Mensaje y sugerencia por tipo de texto (§7). El grupo «Ir a» sigue apareciendo si algún módulo coincide |
| Error de grupo | Un grupo falló | Fila de error con «Reintentar» en el lugar del grupo; los demás grupos intactos |
| Error total | Todos fallaron o hay error de red | Alerta con «Reintentar»; nunca «sin resultados» |
| Límite de uso (429) | Se superan 30 consultas por minuto o 120 por hora con identificadores personales (DEC-5) | Aviso con el tiempo restante («{n} segundos» o «{n} minutos») en lugar de los resultados nuevos; se conservan los previos, no hay reintento automático, el campo sigue editable y «Ir a» sigue disponible. Se anuncia por la región en vivo |
| Sesión vencida (401) | Sesión expirada | Lo resuelve el manejo global de sesión del shell; la búsqueda no pinta mensaje propio |

### 6.1 Orden de grupos (fijo)

Mejor coincidencia (solo si hay coincidencia exacta única; el registro no se repite en su grupo) · Suscriptores · Tickets · Contratos · Facturas · Oportunidades · Órdenes de trabajo · Equipos · Direcciones IP · Usuarios · Ir a. «Ir a» pasa al primer lugar solo si el texto es el inicio (≥ 3 caracteres) de una etiqueta del menú o de un área. Máximo 5 filas por grupo (3 en «Ir a»). Los grupos vacíos no se pintan. La búsqueda también encuentra módulos por el nombre del área.

## 7. Copy exacto (español, sentence case)

| Elemento | Texto |
| --- | --- |
| Campo (marcador y nombre) | Buscar en el portal |
| Mínimo de caracteres | Escribe al menos 3 caracteres. |
| Ayuda del estado vacío, capa 0 | Busca suscriptores, oportunidades y usuarios, o ve directo a un módulo. |
| Ayuda del estado vacío, capa 1 | Busca por nombre, documento, teléfono, número de ticket, serial o factura. |
| Ayuda del estado vacío, capa 2 | Usa # para números, > para módulos y @ para usuarios. |
| Encabezados de grupo | Mejor coincidencia · Recientes · Ir a · Suscriptores · Tickets · Contratos · Facturas · Oportunidades · Órdenes de trabajo · Equipos · Direcciones IP · Usuarios |
| Contador de grupo | 5 de 12 |
| Chips de coincidencia | Coincide el documento · Coincide el NIT · Coincide el teléfono · Coincide el correo · Coincide la dirección |
| Documento enmascarado | Doc. ···1234 |
| Más resultados (capas 0 a 2) | Hay 7 más. Afina la búsqueda para verlos. |
| Ver todos (capa 3) | Texto visible «Ver todos (12)»; nombre accesible «Ver todos (12) en Suscriptores» |
| Sin resultados, título | No encontramos resultados para “{texto}”. |
| Sin resultados, texto con letras | Revisa la ortografía o prueba con el apellido o la razón social. |
| Sin resultados, solo dígitos | Los documentos y teléfonos se buscan con el número completo. |
| Sin resultados, con @ | Los correos se buscan completos, por ejemplo nombre@ejemplo.com. |
| Sin resultados, con alcance (capa 2) | No hay resultados en {alcance}. Quita el alcance para buscar en todo el portal. |
| Error de grupo | No pudimos buscar en {grupo}. · acción: Reintentar |
| Error total | No pudimos completar la búsqueda. Revisa tu conexión e inténtalo de nuevo. · acción: Reintentar |
| Límite de uso por minuto | Hiciste muchas búsquedas seguidas. Podrás volver a buscar en {n} segundos. |
| Límite de uso por hora (identificadores personales) | Llegaste al límite de búsquedas por documento, teléfono o correo. Podrás volver a buscar en {n} minutos. Mientras tanto, «Ir a» sigue disponible. |
| Hoja móvil | Título «Buscar» · «Cerrar búsqueda» · «Borrar búsqueda» |
| Pie de ayuda (≥ 1024 px) | ↑ ↓ para moverte · Enter para abrir · Esc para cerrar |
| Recientes (capa 2) | Recientes · acción: Borrar recientes |
| Alcances (capa 2) | Por número · Ir a · Usuarios |
| Región en vivo | «{n} resultados en {m} grupos» · «1 resultado» · «Sin resultados» · «Buscando» (solo si pasan 300 ms) |

Vocabulario: «Tickets» y «Órdenes de trabajo» son los rótulos vigentes en la UI del portal; se confirma con `system-vocabulary-review` antes de congelar (DEC-3). Los textos no mencionan permisos, motor de búsqueda ni nombres de módulos internos.

## 8. Teclado y ARIA (APG Combobox, lista sin selección automática)

| Elemento | Contrato |
| --- | --- |
| Campo | `role="combobox"`, `aria-expanded`, `aria-controls` con el id del listbox (siempre presente mientras `aria-expanded="true"`), `aria-autocomplete="list"`, `aria-activedescendant` solo si hay opción activa, `aria-describedby` hacia la ayuda de teclas (solo ≥ 1024 px) |
| Listbox | Uno solo, `role="listbox"`, nombre «Resultados de búsqueda», `aria-busy` mientras carga |
| Grupo | `div role="group"` con `aria-labelledby` al encabezado. El nombre incluye el conteo («Suscriptores, 5 de 12») |
| Opción | `role="option"` con id único; `aria-selected="true"` solo en la activa; sin elementos interactivos dentro. «Ver todos», «Reintentar» y «Borrar recientes» también son opciones |
| Región en vivo | Un único `role="status"` oculto visualmente. Se actualiza al asentarse la consulta, no por tecla |
| Foco DOM | Nunca sale del campo mientras se recorren opciones. Tab pasa a «Borrar búsqueda» y luego sale (escritorio) o cicla en la hoja (móvil) |

| Tecla | Acción |
| --- | --- |
| ↓ | Siguiente opción; desde ninguna, la primera; desde la última, la primera. Abre la lista si está cerrada |
| ↑ | Opción anterior; desde la primera, ninguna activa (foco en el texto) |
| Inicio / Fin | Mueven el cursor del texto; no se secuestran |
| Enter | Abre la opción activa **solo si** el texto actual coincide con la consulta de los resultados. Sin opción activa y capa 3: abre «Ver todos». Sin opción activa antes de capa 3: no hace nada y el estado en vivo dice «Elige un resultado con las flechas» |
| Ctrl/⌘+Enter | Abre la opción activa en pestaña nueva |
| Esc | Cierra la lista y conserva el texto; con la lista cerrada, borra el texto. En la hoja móvil cierra la hoja |
| Ctrl/⌘+K | Abre y selecciona el texto |
| Alt+↓ | Abre la lista sin cambiar la opción activa |

Reglas de consulta: espera de 250 ms como mínimo; Enter la adelanta; cada consulta cancela la anterior (`AbortController`) y se descartan respuestas de textos que ya no son el actual. La opción activa se mantiene a la vista con `scrollIntoView({ block: 'nearest' })`. Un cambio de ruta cierra la búsqueda y limpia el texto.

**Contraste y tamaño:** texto ≥ 4,5:1 y bordes e indicadores ≥ 3:1 con los tokens reales en claro y oscuro (`gray-500` sobre blanco da 4,83:1; `gray-400` da 2,54:1 y no se usa). Objetivos ≥ 44 px de alto en filas, cerrar y borrar (móvil); mínimo absoluto 24 × 24 px CSS (WCAG 2.5.8). Los encabezados de grupo van en `text-xs font-semibold text-gray-600`, sentence case, sin `uppercase` ni tracking.

## 9. Datos que la UI necesita del contrato (a validar con sr-backend / ADR-119)

La UI no define el contrato; estos son los requisitos de experiencia. La consulta es `POST /api/v1/portal/search` con cuerpo `{ q, limit }`: el término nunca va en la URL.

| Necesidad | Para qué |
| --- | --- |
| Estado por grupo (`ok` o `error`) y conteo total real | Error parcial, «5 de 12», sin tope silencioso |
| Solo grupos que el usuario puede leer (rol y permiso del listado canónico del módulo) | No hay 403 ruidosos ni grupos vacíos por permiso |
| Marca de coincidencia exacta única y el identificador que coincidió, calculadas solo sobre lo que el usuario puede ver | «Mejor coincidencia» y chip «Coincide el X»; ningún «Hay N más» revela registros ocultos |
| Ruta por id, sin término ni PII | Destino y Ctrl/⌘+clic |
| Etiquetas de estado y tipo ya traducidas, o códigos mapeables con las etiquetas del portal | Ningún enum crudo |
| El texto de la consulta devuelto en la respuesta | Descartar respuestas obsoletas |
| Datos secundarios de §4.4, ya calculados por el servidor: documento enmascarado con los últimos 4, municipio omitido si el titular está bloqueado o anonimizado | Homónimos sin PII adicional |
| Respuesta de límite de uso con la ventana superada (minuto u hora) y el tiempo restante | Mensaje claro con la espera |

**Decisiones abiertas**

- **DEC-1 (operador / orquestador):** ~~Abierta~~ **Resuelta por AI-EM-ARCH, 2026-11-30: Enter diferido.** Solo navega si la respuesta trae `exactMatch` para el mismo texto, así que no puede abrir un registro de otra consulta; el segundo Enter añadiría un paso al operador sin ganar seguridad.
- **DEC-2:** **Resuelta en B10 (2026-11-30).** Orden de trabajo abre con `/dashboard/operations/execution-orders?executionOrderId={id}` (enlace que la consola ya soportaba); equipo con `/dashboard/inventory?abrir={id}` (añadido en B10). Factura queda sin activar (CA-30): su listado no abre un registro por id sin rediseño. Se activa cuando lo haga. Usuario se activó el 2026-12-01 con `/dashboard/users?abrir={id}` (ver DEC-4).
- **DEC-3 (system-vocabulary-review):** confirmar «Tickets» y «Órdenes de trabajo».
- **DEC-4:** **Resuelta por AI-EM-ARCH, 2026-11-30: el grupo Usuarios se retira en capa 0.** La lista de Usuarios no lee `?abrir={id}`, así que se cumple la condición prevista. El módulo «Usuarios» sigue en «Ir a» y la ayuda del estado vacío nombra solo lo que el rol puede buscar. El grupo vuelve en capa 1 con destino por id. **Resuelta en capa 1 (2026-12-01):** `/dashboard/users?abrir={id}` abre la edición del usuario (carga por id si no está en la página) y el grupo Usuarios se pinta; la ayuda lo nombra solo al administrador, único rol que el servidor deja buscarlo.
- **DEC-5:** **Resuelta por AI-EM-ARCH, 2026-11-30:** la lectura es correcta y coincide con ADR-119 D1: 30 consultas por minuto en general y 120 por hora con identificadores personales; el servidor responde 429 con la ventana y los segundos restantes.

## 10. Capa 2: recientes y prefijos

**Recientes (P-5 resuelto).** Se guardan **en el servidor**, solo como referencias (empresa, usuario, tipo, id, fecha): máximo 10, vigencia de 30 días, el más nuevo primero, sin duplicados. Se registran los registros abiertos desde la búsqueda (incluidos los abiertos desde Recientes). El título se reconstruye al leer, con los permisos y bloqueos vigentes: un registro eliminado, bloqueado, sin permiso o vencido desaparece sin error. Nunca se guarda el término de búsqueda y no se usa `localStorage` ni `sessionStorage`. «Borrar recientes» y cerrar sesión los vacían.

**Prefijos de alcance.** El prefijo no es parte de la consulta: al escribirlo como primer carácter se convierte en una **etiqueta de alcance** dentro del campo, antes del texto. Retroceso con el campo vacío la quita. La etiqueta se anuncia por la región en vivo («Alcance: Por número»).

| Prefijo | Alcance | Etiqueta | Resultados |
| --- | --- | --- | --- |
| `#` | Números de documento | Por número | Tickets, órdenes de trabajo y facturas por número, y CUN |
| `>` | Módulos | Ir a | Solo módulos que el rol ve |
| `@` | Usuarios internos | Usuarios | Solo si el rol tiene lectura de usuarios; si no, no se ofrece y el `@` se trata como texto |
| `?` | Ayuda | — | Lista los prefijos como opciones que insertan la etiqueta |

No se sugieren consultas ni textos de ejemplo que puedan dar cero resultados. Los prefijos son opciones de ayuda, no búsquedas.

## 11. Capa 3: página «Ver todos»

- Ruta propuesta: `/dashboard/buscar?tipo={grupo}` (confirma fe-platform). Sin entrada en el menú lateral.
- **El texto de búsqueda no va en la URL.** Se pasa en memoria del shell. Al recargar o abrir la ruta directa, el campo llega vacío con «Escribe lo que buscas.» Consecuencia aceptada: el enlace no se comparte. El texto vive solo en memoria: no se usa `sessionStorage` ni `localStorage` (P-6).
- Solo el grupo activo va en la URL (`tipo`), con el patrón de filtros en URL ya aprobado.
- Estructura: título «Resultados de búsqueda», campo `PortalSearchField`, filtros por grupo con conteo (`portalFilterChipClassName`), lista paginada de filas (un enlace por fila, misma anatomía y misma tabla de §4.4), esqueleto con forma, error por grupo con «Reintentar» y vacío propio de «sin resultados».
- Al llegar, el foco va al título de la página. Cada grupo carga y falla de forma independiente.
- Enter sin opción activa en la búsqueda del encabezado abre esta página con todos los grupos.

## 12. Pendiente de AI-SEC-ENG

La Ley 1581 y el tratamiento de titulares bloqueados requieren verificación con AI-SEC-ENG; esta spec no los interpreta.

| Id | Tema | Estado y resolución |
| --- | --- | --- |
| P-1 | Últimos dígitos del documento | **Resuelto.** El documento del suscriptor sale siempre enmascarado con los últimos 4, también con `DOCUMENT_READ`. Documento completo, teléfono y correo siguen prohibidos |
| P-2 | Serial, MAC, IP | **Resuelto.** Serial o MAC es el título del equipo y la IP el de la asignación; sin titular y sin chip de coincidencia |
| P-3 | Desambiguadores (ciudad + año de alta + servicios) | **Resuelto.** Retirados; se usan estado, tipo de persona, municipio del servicio principal y documento enmascarado |
| P-4 | Nombre del suscriptor en otras entidades | **Resuelto.** Retirado: ticket, orden, equipo, IP, contrato y factura salen sin titular |
| P-5 | Persistencia de recientes | **Resuelto.** Servidor, solo referencias, máximo 10, 30 días, título reconstruido al leer, nada en el navegador (§10) |
| P-6 | Texto de búsqueda en memoria o storage (capa 3); eco del texto en pantalla y región en vivo | **Resuelto (AI-EM-ARCH, 2026-11-30).** Texto de «Ver todos» solo en memoria. El eco en pantalla y en la región en vivo se mantiene: repite lo que el propio usuario escribió, en su sesión, sin persistirlo ni enviarlo a otro sitio. AI-SEC-ENG lo puede objetar en la revisión del diff (B8) |
| P-7 | Titulares bloqueados por Habeas Data | **Resuelto (ADR-119 D5).** No es contradicción: sin `canSeeBlocked` los bloqueados y anonimizados se excluyen en el SQL (CA-25). Con `canSeeBlocked` sí aparecen, y entonces el municipio y el alias se ocultan, el anonimizado se titula «Suscriptor anonimizado» y el acceso se audita. *Enmienda 2026-12-02, ADR-120 ola 1 ([encargo](../prompts/PROMPT-MOD00-PERMISO-UNICO-OLA1-v1.0.md) SR-12):* por identificador, el bloqueado o anonimizado no aparece para nadie, tampoco con `canSeeBlocked`; la excepción queda solo para la búsqueda por nombre |
| P-8 | Telemetría de búsqueda | **Resuelto (ADR-119 D9).** Ni el texto, ni su hash, ni su longitud exacta. Solo tipo de identificador detectado, grupos con estado y servidos, y tiempo |
| P-9 | Mínimos y límite de uso | **Resuelto** (DEC-5 cerrada). 3 caracteres para texto libre; identificadores desde que el patrón es válido; espera ≥ 250 ms; 30 consultas por minuto y 120 por hora con identificadores personales (lectura en DEC-5) |
| P-10 | Verificación legal (Ley 1581): valor de factura como dato semiprivado; registro de ids servidos | **Abierto, no bloquea.** Requiere fuente oficial. Mientras tanto rige lo restrictivo: factura sin valor y auditoría sin ids |

## 13. Solicitudes a ds-owner

No se crean tokens ni se define la API de componentes.

1. Receta de **opción activa de listbox** (superficie suave + barra lima + anillo) y si se promueve como primitive (`ListboxOption` o equivalente en `@iwana/ui`).
2. Receta de **elevación y radio del popover**: hoy se usan valores arbitrarios (`rounded-[28px]`, `shadow-[0_24px_80px…]`).
3. **Etiqueta de alcance** dentro de un campo (capa 2).
4. Confirmar que cada icono propuesto existe en `lucide-react` 0.577 y no repite otro del menú.

## 14. Criterios de aceptación

Cada CA es verificable con una prueba de componente, de contrato o E2E. «Fixture» usa datos ficticios, nunca PII real.

### Capa 0

| CA | Criterio |
| --- | --- |
| CA-1 | Given un suscriptor y una oportunidad con documento, teléfono y correo, When aparecen como resultado, Then ni su texto visible, ni sus atributos ni su nombre accesible contienen esos valores |
| CA-2 | Given un término que coincide solo con el correo o el documento de un registro, When se pinta la fila, Then no hay fragmento resaltado de esos campos; el resaltado aplica solo al título |
| CA-3 | Given cualquier resultado o estado, When se inspecciona el texto, Then no hay «?» sustituyendo un carácter ni «�»; se leen «Módulos», «Navegación» y el separador « · » |
| CA-4 | Given un listado que responde 403, When se busca, Then ese grupo no aparece (ni vacío ni con error) y los demás se muestran |
| CA-5 | Given un listado que falla por red, 5xx o tiempo, When se busca, Then se ve la fila «No pudimos buscar en {grupo}» con «Reintentar», los otros grupos siguen visibles, y si fallan todos se ve el error total; nunca «No encontramos resultados» por un fallo |
| CA-6 | Given dos roles con permisos distintos, When se abre «Ir a», Then las etiquetas, el orden y la visibilidad son los de `portal-nav.ts` filtrados por `useNavVisibility`, y no existen «CRM» ni «Comercial» fuera del menú |
| CA-7 | Given la búsqueda abierta, When se inspecciona el DOM, Then hay exactamente un `role="listbox"` al que apunta `aria-controls`, ningún `option` contiene `button` ni enlace, los grupos son `role="group"` con nombre, y `aria-activedescendant` apunta a la opción con `aria-selected="true"` mientras el foco DOM queda en el campo |
| CA-8 | Given texto escrito que aún no tiene resultados (espera o petición en curso), When se pulsa Enter, Then no se navega al resultado de la consulta anterior y se pide la búsqueda de inmediato |
| CA-9 | Given el resultado de un suscriptor u oportunidad (y de un usuario desde capa 1, DEC-4), When se abre, Then la URL final no contiene correo, nombre ni término de búsqueda |
| CA-10 | Given un viewport < 1024 px, When se abre la búsqueda, Then se muestra `ShellSearchSheet` con `role="dialog"` y `aria-modal`, Tab y Shift+Tab no salen de la hoja, Esc la cierra, el foco vuelve al botón «Buscar» y la hoja se cierra al llegar a 1024 px |
| CA-11 | Given la búsqueda en claro y oscuro, When se miden los colores, Then ningún texto usa `gray-400`, el texto contrasta ≥ 4,5:1 y la opción activa tiene un indicador ≥ 3:1 que no depende solo del color |
| CA-12 | Given un teléfono táctil, When se miden las filas, el botón de cerrar y el de borrar, Then miden ≥ 44 px de alto y en cualquier viewport ≥ 24 × 24 px |
| CA-13 | Given una lista con scroll, When se recorre con ↑ y ↓, Then la opción activa siempre queda visible |
| CA-14 | Given una oportunidad (y un usuario con perfil administrador desde capa 1, DEC-4), When se pintan sus filas, Then se ven etiquetas en español y no «ADMIN», «CRM» ni valores con guion bajo |
| CA-15 | Given una consulta previa con resultados, When el texto cambia, Then los resultados previos se conservan con `aria-busy`, no hay opción activa hasta la respuesta nueva, hay un solo `role="status"` y un grupo con `total` mayor que lo mostrado indica «5 de 12» y «Hay 7 más. Afina la búsqueda para verlos.» |
| CA-44 | Given texto libre de 2 caracteres, When se escribe, Then no se hace ninguna petición y se ve «Escribe al menos 3 caracteres.»; con 3 o más se consulta, y no se envía una petición antes de 250 ms desde la última pulsación (Enter la adelanta) |

### Capa 1

| CA | Criterio |
| --- | --- |
| CA-16 | Given cualquier consulta, When se observa la red, Then hay una sola petición `POST /api/v1/portal/search` con cuerpo `{ q, limit }`, la URL no contiene el término y no hay peticiones a listados individuales |
| CA-17 | Given la respuesta y el DOM, When se buscan documento completo, NIT, teléfono, correo, dirección completa, coordenadas, texto libre (asunto, notas) y montos, Then no aparecen en ningún tipo; del documento solo aparecen los últimos 4 dígitos del suscriptor (prueba de contrato y de render) |
| CA-18 | Given un suscriptor con documento «10.000.001», When se escribe «10.000.001», «10000001» o con espacios, Then aparece «Mejor coincidencia» con ese único registro activo y Enter lo abre en su ruta por id |
| CA-19 | Given el teléfono «+57 300 000 0000», When se escribe como «3000000000», «300 000 0000» o «300-000-0000», Then se obtiene el mismo resultado exacto |
| CA-20 | Given un documento incompleto, When se busca, Then no hay resultados por documento y se muestra «Los documentos y teléfonos se buscan con el número completo.» |
| CA-21 | Given tres suscriptores homónimos, When se listan, Then ninguno está activo, Enter no navega, y cada fila se distingue por estado, tipo de persona, municipio y «Doc. ···1234»; no hay año de alta, número de servicios ni nombre de suscriptor en otras entidades |
| CA-22 | Given un teléfono compartido por 2 o más suscriptores, When se busca, Then no hay «Mejor coincidencia» y todas las filas llevan «Coincide el teléfono» |
| CA-23 | Given un rol sin lectura de tickets, y un técnico cuyo perfil incluye la lectura de suscriptores, When se busca un número de ticket o el nombre de un suscriptor, Then los grupos Tickets y Suscriptores no aparecen para ellos (el permiso es rol más permiso del listado canónico) y no hay respuesta 403 en la red |
| CA-24 | Given la respuesta con un grupo en `error`, When se pinta, Then solo ese grupo muestra «No pudimos buscar en {grupo}» y «Reintentar» reintenta solo ese grupo |
| CA-25 | Given un titular bloqueado por Habeas Data, When se busca por su nombre o identificador, Then, sin `canSeeBlocked`, no aparece en ninguna parte de los resultados ni en los conteos (P-7). Por identificador no aparece tampoco con `canSeeBlocked` (ADR-120 ola 1, SR-12) |
| CA-26 | Given un resultado de cada tipo, When se abre, Then la URL no contiene texto de búsqueda ni PII (`q`, `search`, correo, documento, teléfono) |
| CA-27 | Given un número de ticket o un CUN exacto, When se busca, Then se abre el ticket correspondiente, y el título muestra el CUN cuando fue lo que coincidió |
| CA-28 | Given Enter pulsado con la consulta pendiente, When llega una coincidencia exacta para el mismo texto, Then se abre ese registro; si el texto cambió antes de la respuesta, no se navega (DEC-1 resuelta) |
| CA-29 | Given resultados de varios tipos, When se pintan, Then el orden de grupos es el de §6.1, el máximo es 5 filas por grupo (3 en «Ir a») y el registro de «Mejor coincidencia» no se repite en su grupo |
| CA-30 | Given una entidad sin ruta de detalle por id, When el listado aún no soporta `?abrir={id}`, Then el tipo no aparece en la búsqueda |
| CA-45 | Given un suscriptor con documento ficticio «10.000.001», When aparece como resultado, también para un rol con `DOCUMENT_READ`, Then la fila muestra solo «Doc. ···0001», el documento completo no está en la respuesta, el DOM ni el nombre accesible, y un titular bloqueado o anonimizado se muestra sin municipio (anonimizado, con el título «Suscriptor anonimizado») |
| CA-46 | Given que se supera el límite de uso por minuto o por hora, When el servidor responde el límite, Then se ve el mensaje de esa ventana con el tiempo restante, se conservan los resultados previos, no hay reintento automático, «Ir a» sigue disponible y la región en vivo lo anuncia |
| CA-47 | Given un identificador que coincide con un registro visible y otro que el usuario no puede ver, When se busca, Then `exactMatch` y los totales cuentan solo lo visible (hay «Mejor coincidencia» con el visible) y ningún «Hay N más» incluye registros ocultos |

### Capa 2

| CA | Criterio |
| --- | --- |
| CA-31 | Given la búsqueda abierta sin texto y con historial, When se muestra, Then «Recientes» lista hasta 10 registros de los últimos 30 días, el más nuevo primero, sin duplicados, encima de «Ir a»; el 11.º desplaza al más antiguo |
| CA-32 | Given un reciente cuyo registro fue eliminado, bloqueado, vencido (más de 30 días) o cuyo permiso se retiró, When se abre la búsqueda, Then ese reciente no aparece y no hay error; si el título del registro cambió, se ve el actual |
| CA-33 | Given recientes guardados, When se inspeccionan el navegador y el servidor, Then el navegador no guarda recientes ni términos en `localStorage` ni `sessionStorage`, y el servidor guarda solo empresa, usuario, tipo, id y fecha, sin título ni término |
| CA-34 | Given «Borrar recientes» o cerrar sesión, When se vuelve a abrir la búsqueda, Then no hay recientes |
| CA-35 | Given que se escribe `#`, `>` o `@` como primer carácter, When se acepta, Then aparece la etiqueta de alcance, los resultados son solo de ese alcance, Retroceso con el campo vacío la quita y la región en vivo la anuncia |
| CA-36 | Given un rol sin lectura de usuarios, When escribe `@`, Then no se ofrece el alcance Usuarios y el `@` se trata como texto |
| CA-37 | Given un alcance activo sin resultados, When se muestra el vacío, Then el texto es «No hay resultados en {alcance}. Quita el alcance para buscar en todo el portal.» |

### Capa 3

| CA | Criterio |
| --- | --- |
| CA-38 | Given un grupo con `total` mayor que lo mostrado, When se ve el grupo, Then hay una opción «Ver todos (n)» con nombre accesible «Ver todos (n) en {grupo}»; si el total cabe, no aparece |
| CA-39 | Given «Ver todos», When se abre la página, Then la URL es `/dashboard/buscar?tipo={grupo}` sin texto de búsqueda ni PII |
| CA-40 | Given la página abierta por URL directa o tras recargar, When carga, Then el campo está vacío con «Escribe lo que buscas.» |
| CA-41 | Given Enter sin opción activa y consulta de 3 o más caracteres, When se pulsa, Then se abre la página con todos los grupos |
| CA-42 | Given la página, When falla un grupo, Then solo ese grupo muestra error y «Reintentar»; los demás cargan y paginan con totales reales |
| CA-43 | Given la llegada a la página, When carga, Then el foco está en el título, cada fila es un único enlace y se aplican las mismas reglas de PII, ARIA y contraste de la capa 0 |

**Conteo:** capa 0 = 16 (CA-1 a CA-15 y CA-44) · capa 1 = 18 (CA-16 a CA-30 y CA-45 a CA-47) · capa 2 = 7 (CA-31 a CA-37) · capa 3 = 6 (CA-38 a CA-43). Total 47.

## 15. Dependencias y pendientes

- **Orquestador:** DEC-1, DEC-4 y DEC-5 resueltas.
- **fe-platform:** ruta de «Ver todos»; DEC-2 (`?abrir={id}` en cuatro listados) y el destino por id de Usuarios en capa 1; sustitución de la hoja de `TopHeader.tsx` por `ShellSearchSheet`.
- **sr-backend / ADR-119:** requisitos de §9; relación con ADR-036 y el HLD transversal (Typesense, consola de plataforma).
- **sr-qa:** CA de capa 0 son congelables ya y se pueden probar sin backend nuevo.
- **ds-owner:** §13. **system-vocabulary-review:** DEC-3.
- **AI-SEC-ENG:** P-1 a P-9 resueltos (§12). Revisa el diff en B8.
