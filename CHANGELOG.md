# Cambios de iWana neXt

Generado por `pnpm release` desde packages/shared/src/release/release-notes.json; no editar a mano.

## v0.2.2 — 2026-12-31

- En Importaciones, el sistema avisa una semana antes de eliminar los archivos de un lote. Puedes eliminarlos antes o aplazar su borrado hasta 90 días desde que creaste el lote.
- Inventario tiene Unidades móviles: cada cuadrilla tiene un responsable y sus auxiliares, y ves qué lleva, quiénes la integran y qué entregas faltan por confirmar.
- Cada técnico confirma desde su celular, en Mi unidad, lo que recibe su cuadrilla, o reporta una diferencia. El material se puede usar mientras confirma.
- Para cambiar a los integrantes de una cuadrilla se cuenta lo que tiene y todos confirman. Si falta algo, el sistema solicita la baja a nombre de quienes la integraban.
- Una baja en una unidad móvil guarda la fecha y quiénes la integraban ese día, y la decide una persona ajena.
- Quien integra o apoya una unidad móvil ya no ajusta sus existencias, cierra sus conteos ni registra ventas, traslados o devoluciones de lo que tiene: lo hace otra persona. El consumo en órdenes de trabajo no cambia.

## v0.2.1 — 2026-12-27

- Configuración tiene un inicio nuevo, con un buscador y avisos de lo que falta por completar.
- En Configuración puedes definir los tiempos de atención de los casos de soporte y las plantillas de las órdenes de trabajo, y consultar cuánto tiempo se conservan los datos.
- El historial de actividad se puede exportar.
- Si otra persona cambió la misma sección de Configuración mientras la editabas, el sistema te avisa antes de guardar y no borra sus cambios.
- Si tu sesión se cierra y vuelves a entrar, conservas lo que escribías en un caso de soporte, en el despacho de visitas y en los horarios, los datos y la marca de tu empresa.
- La lista de Suscriptores muestra solo los últimos cuatro caracteres del documento de identidad.

## v0.2.0 — 2026-12-26

- Inventario muestra por producto cuánto hay disponible, reservado y no disponible. Los equipos dañados o en pruebas no cuentan como disponibles hasta que se reparen o terminen sus pruebas.
- Un equipo devuelto por un cliente se puede probar, reparar y asignar a otro cliente, y conserva su historial.
- En Compras puedes recibir una orden por partes y registrar faltantes y dañados. Quien solicita una compra ya no puede aprobarla.
- Los costos de inventario solo los ven las personas con ese permiso.
- Al cerrar una orden de trabajo, un aviso te dice si queda material sin confirmar.
- Ya puedes agendar visitas en empresas que tienen sedes con horario propio.

## v0.1.5 — 2026-12-22

- Una oportunidad se cierra sola cuando el suscriptor queda activo, y su etapa sigue a la visita de instalación: pasa a Instalación agendada al agendarla y vuelve a Listo para instalación si la visita no se realiza.
- Suscriptores muestra los prospectos que faltan por activar y qué les falta.
- Al cerrar una orden de trabajo puedes elegir No ejecutada, con su causa, una nota y la foto del intento. Si algo impide el cierre, el aviso aparece junto al botón y dice qué falta.
- En Programación puedes cancelar una visita, y Mover a pendientes conserva la misma visita y su orden de trabajo para cuando la vuelvas a agendar.
- El detalle de una oportunidad se actualiza solo al volver a la pestaña, y Viabilidad técnica señala los campos que faltan.

## v0.1.4 — 2026-12-21

- El ingreso al portal y a la consola tiene un diseño nuevo, más claro y con textos más cortos. Las pantallas para recuperar tu contraseña y verificar tu cuenta usan el mismo estilo.
- El portal y la consola tienen un estilo más suave: botones redondeados, campos con borde más claro y tarjetas con una sombra ligera.
- Oportunidades tiene un tablero nuevo: la lista va primero, las cifras de arriba filtran la lista, puedes ordenar por nombre o por fecha y en el celular se ve en tarjetas.
- Crear una oportunidad se hace ahora desde un botón en la cabecera, en una ventana propia.
- Las oportunidades listas para instalación aparecen en la pestaña En instalación, y el Inicio cuenta las abiertas igual que el tablero.
- La fecha de creación de cada oportunidad usa la hora de tu empresa.

## v0.1.3 — 2026-12-17

- Ya puedes reagendar una visita: cambia el día, la hora o el responsable y queda guardado el motivo. En el computador también puedes arrastrarla en la agenda.
- La agenda ya no permite asignar a una misma persona dos visitas con horarios que se cruzan.
- Al agendar una visita pendiente arrastrándola puedes elegir su duración, y si algo falla la pantalla te dice por qué.
- Las recomendaciones de horario ya funcionan en las visitas que tienen ubicación en el mapa.
- La agenda muestra los festivos y los días de cierre de tu empresa.
- Nueva tarea, Nueva visita y Nueva red IPv4 se abren en su propia página y avisan antes de salir si hay cambios sin guardar.
- Comercial abre con un resumen de lo que necesita atención. Ahora puedes desactivar y volver a activar planes, productos, servicios, combos y promociones. Si tu perfil puede ver precios, también consultas su historial.
- El precio de cada plan, producto o servicio vale ahora para todos los tipos de cliente, y las pantallas aclaran que va sin IVA.
- El campo Estrato acepta 0 para clientes comerciales, como en el recibo de energía.
- Las fechas y horas de tareas, órdenes de trabajo, promociones y combos usan siempre la hora de tu empresa.
- Editar una promoción o un combo ya no cambia su fecha de fin.
- Si se corta la conexión al crear una tarea, puedes volver a enviarla sin que se duplique.
- El buscador ya encuentra las órdenes de trabajo de visitas que nacieron de un caso de Mesa de ayuda.

## v0.1.2 — 2026-12-16

- El portal y la consola tienen un diseño único: mismos botones, formularios, tablas y avisos en todas las pantallas, también en modo oscuro.
- La agenda es nueva: se lee mejor en el celular y muestra las visitas en la hora de la empresa.
- Al programar una visita nueva puedes ajustar su horario sobre el calendario, con el ratón o con el teclado.
- El selector de fecha se abre en el mes de la fecha elegida.

## v0.1.1 — 2026-12-08

- La configuración de acceso ya no parpadea ni recarga la lista al crear un perfil.
- En el catálogo, la búsqueda y los filtros siguen a la vista mientras la lista se actualiza o si no se puede cargar.
- Los avisos del seguimiento del expediente ahora también los anuncian los lectores de pantalla.

## v0.1.0 — 2026-12-05

- Empezamos a numerar las versiones de iWana neXt: cada entrega tiene ahora un número y una nota de novedades.
