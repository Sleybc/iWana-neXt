# MOD05 — Ficha de oportunidad: pestaña Seguimiento

**Estado:** aprobada por el dueño el 2026-12-24 sobre la maqueta
[`prototipo_seguimiento_oportunidad.html`](../prototipo/prototipo_seguimiento_oportunidad.html), que
manda en distribución y comportamiento, con páginas de 8 líneas. Los tokens y piezas son los del repo.
Sustituye el §5.3 de `2026-06-03-mod05-expediente-vista-gestion-seguimiento-redesign-design.md` y
amplía RF-CRM-09 (intentos de contacto) con el próximo contacto.

## 1. Por qué

- El historial ocupaba un tercio del ancho y repetía «Datos del caso». Con 10 eventos medía 1.619 px a
  1440 y 2.296 px a 390.
- No se podía guardar cuándo volver a llamar, ni se veía el teléfono donde se registran las llamadas.
- Defectos: valores internos a la vista (`NO_CONTESTA`), «0» suelto con duración cero, filtros
  tapados, errores lejos del campo y texto perdido al cambiar de pestaña.

## 2. Distribución

- Izquierda, a todo el ancho disponible: «Contacto con el cliente» y «Historial». Derecha: «Datos del
  caso», una sola vez. Desaparecen la tarjeta «Datos de la gestión» y el aviso de acción rápida.
- «Datos del caso» suma en esta pestaña el plan de interés con sus adicionales, y desde cuándo está el
  responsable. Las otras pestañas no cambian.

## 3. Contacto con el cliente

- Tres datos: **Teléfono principal** (con «Llamar», `tel:`, y «WhatsApp»), **Último contacto** (cuándo,
  canal y resultado) y **Próximo contacto** (fecha y hora; «Atrasado» si ya pasó).
- El teléfono sale del detalle que ya usa Gestión, con sus mismos permisos y máscaras. Restringido, sin
  registrar o sin poder consultarse: se dice, sin enlaces. Un fallo del teléfono no bloquea el resto.
- «Llamar» y «WhatsApp» abren además el registro con el canal marcado.
- «Registrar contacto» («Registrar primer contacto» si no hay ninguno) se abre en la misma tarjeta:
  canal y resultado como botones de opción **sin valor previo**, notas, minutos solo con «Exitoso» por
  teléfono o presencial (1 a 480), y próximo contacto.
- Próximo contacto al registrar: «Mantener» (elegido si hay uno futuro), «Sin próximo contacto»
  (elegido si no lo hay o está atrasado), «Mañana», «En 2 días», «En una semana» y «Otra fecha», con
  hora (09:00 por defecto). Con «Reprogramado» la fecha nueva es obligatoria
  y no se ofrecen «Mantener» ni «Sin próximo contacto».
- «+ Programar» y «Cambiar» editan solo la fecha; «Cambiar» permite también quitarla.
- «Número inválido»: al guardar recuerda corregir el teléfono en Gestión.
- Con datos bloqueados o suprimidos no hay enlaces ni acciones, tampoco en responsable y origen.
- En «Descartado» y «Cliente activo» no hay próximo contacto, ni al leer ni al registrar.

## 4. Responsable y origen

- «Cambiar» en «Datos del caso» abre la edición ahí mismo: buscador de personas existente y motivo.
  Responsable: motivo opcional. Origen: persona, canal de captación (`Select`) y motivo obligatorio si
  ya había atribución. «Quitar origen», discreto y con motivo, conserva la revocación actual.
- Permisos sin cambios: `responsibility.manage`, `attribution.manage` y `manage`. Sin el permiso no se
  ofrece la acción.

## 5. Historial

- Filtros siempre visibles, en varias líneas si hace falta: Todo, Contactos, Etapas y visitas,
  Asignaciones, Datos.
- Agrupado por día («Hoy», «Ayer», «Sábado 8 de agosto»). Los contactos resaltan con icono, canal,
  resultado en español, minutos y nota; lo demás, una línea con autor y hora.
- **8 líneas por página**, sin selector de tamaño: `TablePager` con «Mostrando 1–8 de 23 eventos».
  No aparece si todo cabe en una página. Cambiar el filtro o registrar algo vuelve a la página 1.
- Al cambiar de página el foco y la posición no saltan al inicio de la ficha.
- Vacío, sin resultados para el filtro, cargando y error con reintento, como hoy.

## 6. Edición

Una sola edición abierta entre las dos tarjetas. Error bajo su campo y foco en el primero; el error del
servidor, dentro de la tarjeta y con lo escrito. Con cambios, salir de la pestaña o de la página pide
confirmación (`useLeaveGuard`). La relectura en segundo plano no pisa lo escrito.

## 7. API (contrato congelado)

1. **Migración tenant** aditiva y reversible: `expediente_records.next_contact_at timestamptz NULL`.
2. `POST /crm/expedientes/:id/contact-attempts` acepta `nextContactAt?: string | null` (ISO 8601 con
   zona). Ausente conserva lo que haya; `null` lo quita; una fecha lo reemplaza, en la misma
   transacción que el intento. Pasada: 400 `NEXT_CONTACT_IN_PAST`. Con `REPROGRAMADO` en etapa abierta
   y sin fecha: 400 `NEXT_CONTACT_REQUIRED`. `durationMinutes` conserva su rango.
3. `PATCH /crm/expedientes/:id/next-contact` `{ nextContactAt: string | null }` →
   `{ data: { nextContactAt } }`. Permiso `crm.expedientes.manage`, `GuardBlockedTitular`, auditado.
4. En `DESCARTADO` y `CLIENTE_ACTIVO`, fijar una fecha responde 409 `EXPEDIENTE_STAGE_CLOSED`; se lee
   `null` y `REPROGRAMADO` no la exige. Al reactivar, la fecha guardada vuelve a verse.
5. `GET /:id/bootstrap` suma `contactSummary: { lastContact: { attemptedAt, channel, result } | null,
nextContactAt: string | null }`, sin notas ni teléfono; `null` con datos bloqueados.
6. `GET /:id/timeline` paginado:
   - **Agrupa antes de paginar** las ediciones de sección consecutivas, ya filtradas, de la misma
     persona y el mismo día de la empresa. `SECTION_UPDATED` suma `sectionLabels: string[]` (sin
     repetir, en orden cronológico inverso); `sectionLabel` se conserva con la primera.
     `total` y `totalPages` cuentan líneas. Tope de 500 eventos y `truncated`: a 8 por página, 62 páginas.
   - Evento nuevo `attribution_revoked`: `{ id, revokedAt, reason, actorName, acquisitionChannel,
revokedBy }`, en su propia fecha. El evento `attribution` sigue en la suya, con sus campos.
   - Evento nuevo `consent`: `{ id, occurredAt, type: 'REGISTERED' | 'REVOKED', consentType, status,
actor }`. Sin evidencia, IP ni textos. `status` es `null` si se revocó y no consta el original.
   - El motivo de quitar o cambiar el origen exige `personal.read`, como las notas.
   - Evento nuevo `visit`: `{ id, occurredAt, type: 'SCHEDULED' | 'RESCHEDULED' | 'CANCELLED' |
'EXECUTED' | 'NOT_PERFORMED', scheduledStartAt: string | null, causeLabel: string | null, actor }`.
     Solo visitas de instalación y solo hechos con fecha registrada: no se infiere ninguna. La causa
     sale del catálogo (ADR-077), nunca de notas. CRM los pide por `WfmInstallationVisitReadPort`.
   - No se emiten, por falta de fecha registrada: la hora editada sin «reagendar», la visita vencida
     por el barrido y la reemplazada al reagendar desde pendientes.
   - Filtros: `contact`; `pipeline` (etapas y visitas); `asignaciones` (responsable, atribución y su
     revocación); `system` (creación, secciones y autorizaciones); `all`.
   - Rótulos iguales a los de Gestión: «Dirección» e «Interés del cliente».
   - La respuesta sin parámetros (`getTimelineSummary`) no cambia.

## 8. Criterios de aceptación

- **CA-01** A 1440, 1280, 1024, 768 y 390 no hay desborde horizontal ni filtros o valores tapados.
- **CA-02** Con 8 líneas del caso de prueba, a 1440 la página en lectura mide como máximo 1.300 px y no
  crece al pasar de página.
- **CA-03** Ningún valor interno ni «0» suelto a la vista.
- **CA-04** Registrar sin canal o resultado marca el campo y no llama a la API.
- **CA-05** «Reprogramado» exige fecha futura en pantalla y en la API; se guarda con el intento o no se
  guarda ninguno.
- **CA-06** Una fecha pasada se muestra como «Atrasado»; en etapas cerradas no hay próximo contacto.
- **CA-07** Tres ediciones seguidas de la misma persona y día son una línea; las páginas tienen 8 líneas
  salvo la última, sin repetir ni perder eventos entre páginas.
- **CA-08** Autorizaciones, revocaciones y visitas aparecen con fecha y autor cuando están registrados.
- **CA-09** Con algo escrito, cambiar de pestaña o salir pide confirmación.
- **CA-10** Sin permisos no hay acciones; con datos bloqueados no llegan contactos ni próximo contacto.
- **CA-11** Teclado, foco y axe sin violaciones serias, en claro y oscuro.
- **CA-12** La migración sube y baja, y otra empresa no puede leer ni cambiar el dato.

## 9. Fuera de alcance

Recordatorios o notificaciones del próximo contacto, verlo en el tablero de oportunidades y editar o
borrar contactos registrados.
