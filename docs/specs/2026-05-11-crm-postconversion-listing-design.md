# Design — CRM post-conversión / bandejas operativas de expedientes

**Version:** 1.0  
**Estado:** En revisión  
**Fecha:** 2026-05-11  
**Enmienda:** 2026-12-20 (D4, «Listo para instalación» pasa a «En instalación»; textos del tablero en §9). Origen: decisiones D3-D7 y P2 del dueño en `docs/plans/2026-12-20-estilo-suave-y-tablero-oportunidades.md`, lámina `docs/prototipo/prototipo_oportunidades.html` y contrato visual v2.53 §3.24.  
**Enmienda:** 2026-12-22 (decisión del dueño: el listado queda sin barra de búsqueda ni filtros; ver §4.2).  
**Enmienda:** 2026-12-24 (decisión del dueño: un solo diseño de indicadores; se retiran las pestañas y se filtra por etapa. Manda el contrato visual `docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md` v2.61, §3.24 y §3.33, referencia `docs/prototipo/prototipo_indicadores.html`; ver §4.2 y §9).  
**Modo activo:** Mixto  
**Spec de entrada:** `docs/specs/SPEC-MOD05-CRM-POSTCONVERSION-FULLSTACK-v1.0.md`  
**PRD rector:** `docs/prds/PRD-MOD05-CRM-SUBSCRIBERS-FASE-03-v1.0.md`  
**PRD complementario:** `docs/prds/PRD-MOD05-CRM-AUTO-PIPELINE-v1.0.md`  
**HLD relacionado:** `docs/hlds/HLD-MOD05-ARQUITECTURA-v2.0.md`  
**ADR rector:** `docs/adrs/ADR-027-Conversion-Expediente-Subscriber-Two-Stage.md`

---

## 1. Problema

El pipeline CRM ya soporta el hito `INSTALACION_AGENDADA` y la trazabilidad hacia Subscriber 360°, pero el listado principal de expedientes sigue operando con una semántica binaria de `includeCompleted`.

Eso deja tres fricciones:

1. mezcla en la misma lectura oportunidades activas, expedientes convertidos y archivo histórico;
2. obliga a resolver parte de la semántica en cliente si se quiere separar vistas de negocio;
3. dificulta una UX explícita para post-conversión sin romper `total`, paginación y búsqueda.

---

## 2. Decisión de diseño

Se extiende el contrato existente `GET /crm/expedientes` con un parámetro explícito `view=open|converted|archive|all`, manteniendo `includeCompleted` solo como compatibilidad temporal.

La implementación recomendada preserva la arquitectura actual:

1. backend como fuente de verdad de la segmentación operativa;
2. portal con selector de vistas y recarga remota, sin filtrado local de estados;
3. detalle de expediente enriquecido con una señal mínima de conversión y navegación al subscriber vinculado;
4. overview CRM ajustado solo en la semántica visible para no mezclar cola operativa con histórico.

Se descarta migrar la pantalla a una reescritura amplia basada en server components o filtrar estados solo en cliente, porque agrega riesgo innecesario o contradice el spec.

---

## 3. Diseño backend

### 3.1 Contrato de listado

`GET /crm/expedientes` acepta:

- `view=open|converted|archive|all`
- filtros existentes: `status`, `search`, `documentNumber`, `municipality`, `assignedTo`, `page`, `limit`
- `includeCompleted` como compatibilidad temporal

Reglas:

1. `open` es el default cuando `view` no se informa y retorna `NUEVO_POTENCIAL`, `PRECALIFICADO`, `VALIDANDO_COBERTURA` y `EN_COTIZACION`. _Enmienda 2026-12-20 (D4): `LISTO_PARA_INSTALACION` ya no está en `open`._
2. `converted` retorna `LISTO_PARA_INSTALACION` e `INSTALACION_AGENDADA`. _Enmienda 2026-12-20 (D4): antes solo `INSTALACION_AGENDADA`; la API y las cifras usan una sola agrupación (`packages/shared`)._
3. `archive` retorna `CLIENTE_ACTIVO` y `DESCARTADO`.
4. `all` no aplica partición por bandeja.
5. si llegan `view` e `includeCompleted`, prevalece `view`.
6. `status` se compone sobre la vista ya resuelta, no reemplaza la semántica base.
7. `documentNumber` mantiene su filtrado exacto después de aplicar la vista para no romper coincidencias ni `total`.

### 3.2 Encapsulación de reglas

Se introduce un tipo interno `ExpedienteListView` y una función única que mapea `view -> estados permitidos`.

Objetivo:

- evitar duplicación entre controller y service;
- mantener la regla en un solo punto;
- permitir que la respuesta del portal derive badges de contexto desde el mismo contrato.

### 3.3 Detalle de expediente

`GET /crm/expedientes/:id` se extiende con:

```ts
subscriberSummary?: {
  id: string;
  status: 'LEAD' | 'PROSPECT' | 'ACTIVE' | 'SUSPENDED' | 'CANCELLED';
  fullName: string;
}
```

Reglas:

1. solo se retorna cuando exista vínculo por `expedienteId`;
2. no se carga el payload 360 completo;
3. la resolución se mantiene dentro del bounded context CRM usando los servicios y puertos ya aprobados por el módulo;
4. no se cambia el modelo de `ExpedienteRecord`.

---

## 4. Diseño frontend portal

### 4.1 Listado de expedientes

La pantalla `apps/portal/src/app/dashboard/crm/expedientes/page.tsx` mantiene su arquitectura actual como página cliente, pero incorpora una semántica operativa explícita:

1. vista por defecto `Abiertas`;
2. selector principal de vistas: las cuatro tarjetas de cifras (§9.1 y §9.2);
3. conteos apoyados en `getPipelineSummary()`;
4. sin búsqueda ni filtros propios (enmienda 2026-12-22, §4.2).

La pantalla no filtra estados localmente. Cada cambio de vista dispara una nueva lectura remota usando `crmApi.listExpedientes({ view })`.

### 4.2 Búsqueda y filtros (enmienda 2026-12-22)

El listado no tiene barra de búsqueda ni filtros; se retiran la búsqueda por nombre, «Etapa», «Más filtros» (documento y «Buscar en todas las pestañas») y los filtros activos.

1. Buscar una oportunidad por nombre o documento se hace en el buscador universal (ADR-119), que muestra hasta 5 coincidencias por grupo y exige `portal.search.use`.
2. Los únicos selectores son las tarjetas de cifras y su fila de reparto (contrato v2.61, §3.33, «Listado que filtra con tarjetas»); «Total» muestra los tres grupos y, en cada fila, el suyo.
3. La dirección lleva `view` y, dentro de una vista, `status` (una etapa de esa vista; otra, o cualquiera en «Total», se ignora). `search`, `documentNumber` y `allViews` se ignoran: el portal no lleva datos personales en la dirección desde esta pantalla.
4. Bajo `md` se conserva «Ordenar por», porque las tarjetas no tienen encabezados.
5. Se puede ver una sola etapa desde la fila de reparto (enmienda 2026-12-24; supera el límite aceptado el 2026-12-22).

La API conserva sus parámetros.

### 4.3 Detalle de expediente

Cuando el expediente esté en `INSTALACION_AGENDADA` o `CLIENTE_ACTIVO`, la vista detalle muestra un banner superior con:

- mensaje principal de conversión;
- helper de operación desde Suscriptores;
- CTA `Ir al suscriptor` cuando exista `subscriberSummary`.

La señal de conversión depende del estado del expediente, no de la existencia del vínculo, para mantener claridad operativa incluso si el vínculo todavía no está disponible en la lectura.

### 4.4 Subscriber 360° y overview

Subscriber 360° conserva el enlace inverso existente al expediente origen sin rediseño de pantalla.

`CrmOverviewClient` solo ajusta copy y agrupación visible:

1. `Total` sigue representando la cola operativa del pipeline;
2. `Activos` se presenta como cierre histórico, no como trabajo pendiente;
3. no se abre un rediseño visual amplio en esta fase.

---

## 5. Errores y validación

1. `view` inválido retorna `400`; no cae silenciosamente en `open`.
2. Retirado (enmienda 2026-12-22).
3. No se agregan endpoints nuevos ni cambios de schema.
4. `includeCompleted` se mantiene solo para compatibilidad con consumidores existentes mientras el portal migra a `view`.

---

## 6. Testing

### 6.1 Backend

Cobertura mínima:

1. `open` excluye `LISTO_PARA_INSTALACION`, `INSTALACION_AGENDADA`, `CLIENTE_ACTIVO` y `DESCARTADO` (enmienda 2026-12-20, D4);
2. `converted` retorna `LISTO_PARA_INSTALACION` e `INSTALACION_AGENDADA` (enmienda 2026-12-20, D4);
3. `archive` retorna `CLIENTE_ACTIVO` y `DESCARTADO`;
4. `all` permite búsqueda transversal;
5. `includeCompleted` sigue funcionando cuando `view` no viene;
6. `findById` retorna `subscriberSummary` cuando existe vínculo.

### 6.2 Frontend

Cobertura mínima:

1. la pantalla abre en `Abiertas`;
2. cambiar de vista vuelve a leer backend y actualiza conteo/copy;
3. «Total» muestra los tres grupos y el de cada fila; `status` filtra una etapa de la vista y los parámetros antiguos se ignoran (enmienda 2026-12-24);
4. el detalle muestra banner de conversión cuando aplica;
5. el CTA al suscriptor navega correctamente cuando hay vínculo.

### 6.3 E2E

Flujo focal:

1. navegación entre `Abiertas`, `Convertidas` y `Archivo`;
2. retirado (enmienda 2026-12-22);
3. expediente convertido -> subscriber;
4. subscriber -> expediente origen.

---

## 7. Riesgos controlados

1. **Regla de vistas dispersa**: se evita con un único mapeo backend.
2. **Inconsistencia entre tarjetas, listado y conteos**: se evita haciendo que la segmentación salga del backend y reutilizando `getPipelineSummary()`.
3. **Sobrerrefactor del portal**: se evita manteniendo la página actual y cambiando solo la semántica visible.
4. **Acoplamiento cross-module**: se evita devolviendo solo `subscriberSummary` mínimo.

---

## 8. Resultado esperado

El operador distingue sin ambigüedad tres bandejas operativas:

1. trabajo comercial activo;
2. expedientes ya convertidos con seguimiento de transición;
3. archivo histórico cerrado.

La trazabilidad CRM <-> Subscriber se conserva, el backend sigue siendo la fuente de verdad y la fase puede ejecutarse sin migraciones ni cambios de boundary.

---

## 9. Textos visibles del tablero de Oportunidades (enmienda 2026-12-20)

Fuente única para `fe-platform` y `sr-qa`. Los textos salen de la lámina `docs/prototipo/prototipo_oportunidades.html` («Lo decidido») y de `ExpedientesLandingClient.tsx`, `expediente-list-view.ts` y `expediente-ui.ts`; los nombres de etapa no cambian. «Cambia» muestra el texto de hoy (antes); «=» es que se conserva. Los nombres «Convertidas» y «Archivo» de §4.1, §4.2 y §6.3 quedan superados por **En instalación** y **Cerradas**. Los ejemplos usan datos ficticios.

### 9.1 Cabecera y cifras

_Enmienda 2026-12-24: anatomía, estados y accesibilidad en el contrato v2.61 (§3.24 y §3.33); aquí solo los textos. Los conteos visibles y accesibles usan separador de miles._

| Elemento | Texto | Cambia |
| --- | --- | --- |
| Título y descripción | «Oportunidades» · «Registra y da seguimiento a tus oportunidades comerciales.» | = |
| Botón de alta (cabecera, solo con `crm.expedientes.manage`) | «Nueva oportunidad» | Nuevo: antes el formulario fijo con «Crear» |
| Región de cifras (solo con `crm.expedientes.read`) | «Cifras de oportunidades» | «Resumen de oportunidades» |
| Cifra 1 | «Abiertas» · «Sin instalar ni cerrar» · barra «Reparto por etapa» | Nuevo |
| Cifra 2 | «En instalación» · «Listas o con fecha» · barra «Reparto por etapa» | Enmienda 2026-12-24 |
| Cifra 3 | «Cerradas» · «Terminaron el proceso» · barra «Reparto por resultado» | Enmienda 2026-12-24 |
| Cifra 4 | «Total» · «Todas las etapas» · barra «Reparto por grupo» | Enmienda 2026-12-24 |
| Cifras retiradas | «Captación inicial», «Calificación», «Instalación y activación» y sus frases de apoyo | Retiradas (D3) |
| Nombre accesible de cada cifra | El de su contenido: rótulo, cifra, línea y nombre de la barra con cada tramo y su número | Enmienda 2026-12-24 |
| Cifras sin dato | Tarjeta «Sin dato» · «No se pudo cargar»; debajo, «No se pudieron cargar las cifras» · «Volver a cargar» (si el aviso del listado no reintenta ya). Si falla una relectura, se conservan las cifras y bajo los elementos: «No se pudieron actualizar las cifras» · «Volver a cargar» | Enmienda 2026-12-24 |

### 9.2 Filtro del listado (sustituye las pestañas, enmienda 2026-12-24)

| Elemento | Texto | Cambia |
| --- | --- | --- |
| Fila de reparto | Grupo «Reparto de {rótulo}». Abiertas: «Nuevo», «Precalificado», «Validando cobertura», «En cotización»; En instalación: «Listas», «Agendadas»; Cerradas: «Activo», «Descartado»; Total: «Abiertas», «En instalación», «Cerradas» | Nuevo |
| Nombre accesible de cada elemento | «{tramo}, {n} oportunidad» / «{tramo}, {n} oportunidades» | Nuevo |
| Sin `crm.expedientes.read` | Grupo «Grupos de oportunidades»: «Abiertas», «En instalación», «Cerradas», «Total», sin conteos | Enmienda 2026-12-24 |
| Nombre de la lista y de la tabla | «Oportunidades: {grupo}[, {etapa}]» | Nuevo |
| Búsqueda | Ninguna | Retirada (enmienda 2026-12-22, §4.2) |
| Orden bajo `md` | «Ordenar por» | = |
| Aviso de página inexistente | «Página fuera de rango» · «Esa página ya no existe. Mostrando la última página disponible.» | = |
| Anuncio del listado | «Cargando oportunidades…», «Actualizando…» y «{n} oportunidad» / «{n} oportunidades» + « en {grupo}[, {etapa}]» | Enmienda 2026-12-24 |

### 9.3 Tabla y tarjeta

| Elemento | Texto | Cambia |
| --- | --- | --- |
| Título de la tabla (solo lector de pantalla) | «Oportunidades» | «Listado de oportunidades» |
| Encabezados | «Oportunidad» (ordena) · «Etapa» · «Origen» · «Creada» (ordena) · «Abrir la ficha» (solo lector de pantalla) | Antes «Nombre», «Estado», «Fuente», «Ubicación», «Creado», «Acción» (P2: «Origen» es el nombre único) |
| Celda Oportunidad | Nombre y, debajo, el tipo de cliente; sin tipo: «Sin tipo de cliente» | Nuevo |
| Celda Etapa | Icono y nombre de la etapa; con «Total», debajo el grupo: «Abiertas», «En instalación» o «Cerradas» | = (el grupo ahora sigue D4) |
| Celda Origen | Origen y, debajo, el municipio; sin municipio «Sin municipio»; sin `address.list` «Restringido por tu rol»; sin origen «Sin origen» | «Sin canal» → «Sin origen» (P2) |
| Celda Creada | Fecha corta de `es-CO`, p. ej. «20 dic 2026» | = |
| Datos protegidos | «Anonimizado» y marcas de privacidad actuales | = |
| Fila | Un solo enlace: el nombre (sin `crm.expedientes.read` es texto sin enlace y la fila no abre). Sin botón «Abrir» | Antes: nombre enlazado y botón «Abrir de {nombre}» |
| Tarjeta bajo `md` | Nombre y tipo, etapa, y lista con rótulos solo para lector de pantalla: «Origen», «Responsable», «Municipio», «Creada»; responsable sin asignar: «Sin asignar»; sin nombre disponible: «No disponible» | Nuevo (P7: «Responsable» solo aquí) |
| Paginador | `TablePager`: «{de}–{a} de {total} oportunidades» y su tamaño de página | = |
| Etapa o origen no reconocidos | Etapa «Sin etapa»; origen «Otro». Nunca el valor técnico | Antes se mostraba el valor con guiones bajos cambiados por espacios |

### 9.4 Diálogo de alta

Título «Nueva oportunidad» · descripción «Con estos cuatro datos empieza el seguimiento. El resto se completa en la ficha.» · cerrar con Escape, «Cancelar», «Cerrar» (icono) o fuera del diálogo; al cerrar, el foco vuelve a «Nueva oportunidad».

| Campo | Rótulo | Marcador y valores | Cambia |
| --- | --- | --- | --- |
| Nombre | «Nombre completo (obligatorio)» | «Ej. Empresa Demo SAS» · máximo 160 caracteres | Rótulo: antes «Nombre completo» |
| Tipo de cliente | «Tipo de cliente (obligatorio)» | «Selecciona» · Residencial, Micronegocio, PyME, Corporativo, Gobierno, Mayorista | «SOHO» → «Micronegocio»; orden de la lámina; «(obligatorio)» nuevo |
| Origen | «Origen (obligatorio)» | **Sin preselección:** «Selecciona» · Visita a oficina, WhatsApp, Llamada entrante, Llamada saliente, Redes sociales, Referido por cliente, Referido por vendedor, Referido por técnico, Puerta a puerta, Evento / feria, Formulario web, Otro | Antes llegaba «Otro» elegido; «(obligatorio)» nuevo |
| Asesor de origen | «Asesor de origen (opcional)» | «Sin asignar» por defecto · «{Nombre} — {correo}» | Rótulo: antes «Asesor de origen» |
| Botones | «Cancelar» (secundario) · «Crear oportunidad» (principal); en curso «Creando…» | «Crear» → «Crear oportunidad» | |

| Mensaje | Texto | Cambia |
| --- | --- | --- |
| Nombre vacío (bajo el campo) | «Escribe el nombre de la oportunidad.» | Antes un mensaje único: «Nombre completo y origen son obligatorios para crear la oportunidad.» |
| Nombre largo | «El nombre completo no puede superar 160 caracteres.» | = |
| Tipo sin elegir | «Selecciona el tipo de cliente.» | = |
| Origen sin elegir | «Selecciona el origen.» | Nuevo |
| Falla al crear (aviso dentro del diálogo) | «No se pudo crear la oportunidad» · «No fue posible crear la oportunidad.» (o el mensaje seguro de la API) | = |
| Creada | Aviso en la página: «Oportunidad creada» · ««{nombre}» quedó en «Nuevo», en Abiertas.» · cerrar «Cerrar aviso». La lista pasa a «Abiertas», ordenada por «Creada» descendente | Nuevo |
| Creada sin asesor | Aviso de advertencia, en lugar del anterior: «La oportunidad se creó, pero falta el asesor de origen» · «La oportunidad se creó, pero no se pudo guardar el asesor de origen. Puedes corregirlo desde el detalle.» · acción «Abrir detalle para corregirlo» (solo con `crm.expedientes.read`) | = |

Los errores de campo se muestran bajo el campo, con icono y texto, enlazados al campo y con el foco en el primero que falla.

### 9.5 Estados del listado

| Estado | Título | Descripción | Acción | Cambia |
| --- | --- | --- | --- | --- |
| Primera vez, «Abiertas» | «No hay oportunidades abiertas» | «Cuando registres una, aparece aquí hasta que pase a instalación o se cierre.» | «Nueva oportunidad» (solo con `crm.expedientes.manage`) | Antes «Aún no hay oportunidades abiertas» · «Registra la primera para iniciar el seguimiento comercial.» |
| Primera vez, «En instalación» | «No hay oportunidades en instalación» | «Aquí aparecen las que están listas para instalar o con la instalación agendada.» | Ninguna | Antes «Sin oportunidades en instalación» · «Las que pasen a visita de instalación aparecerán aquí.» |
| Primera vez, «Cerradas» | «Aún no hay oportunidades cerradas» | «Aquí aparecen las que ya son clientes activos y las descartadas.» | Ninguna | Antes «Sin oportunidades cerradas» · «Las convertidas a cliente o descartadas aparecerán aquí.» |
| Primera vez, «Total» | «Aún no hay oportunidades» | «Registra la primera para iniciar el seguimiento comercial.» | «Nueva oportunidad» (con `crm.expedientes.manage`) | Nuevo (resuelto aquí: la lámina reutiliza el de «Abiertas») |
| Sin oportunidades en la etapa elegida | «No hay oportunidades en «{etapa}»» | «Pulsa «{rótulo}» para ver todas sus oportunidades.» | Ninguna | Enmienda 2026-12-24 |
| Cargando | Filas de carga con la forma de la fila (baldosa, dos líneas, etapa, origen, fecha), tarjetas y fila de reparto en esqueleto; anuncio «Cargando oportunidades…»; al actualizar «Actualizando oportunidades…» | | | = el texto; forma nueva |
| Error | «No pudimos cargar las oportunidades» | «Revisa tu conexión e inténtalo de nuevo. Si el problema continúa, avisa a soporte.» | «Reintentar» (secundario) | Antes «No fue posible cargar las oportunidades» y la descripción salía de la API |

Con filas ya cargadas, un error al actualizar muestra el mismo aviso sobre la tabla y conserva las filas.
