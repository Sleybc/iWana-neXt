# MOD10 — Resolución de la PQR y su registro regulatorio

**Estado:** Aprobada — G0 del CTO 2026-11-29: opción A con `notified_at` nulo (D-1, reemplazada después por §3.3); orden de D-2 a D-7 aprobado, cada uno con su propio encargo. §3.1 (D-6), §3.2 (D-2) y §3.7 (D-5) implementadas el 2026-11-30, sin commit ([informe MOD10 §10.2](../informes/INFORME-MOD10-SERVICE-ASSURANCE-FASE-01-v1.0.md))
**Fecha:** 2026-11-29
**Módulo:** MOD10 Service Assurance (`apps/api/src/modules/assurance/`)
**Origen:** [INFORME-MOD10-SERVICE-ASSURANCE-FASE-01-v1.0.md](../informes/INFORME-MOD10-SERVICE-ASSURANCE-FASE-01-v1.0.md) §10; PRD-MOD10 RF-ASS-08; HLD-MOD10 regla 5

## 1. Defecto

Un ticket PQR nunca llega a RESOLVED ni a CLOSED:

- `tickets.service.ts` `transitionStatus` exige `isPqrRecordComplete` (un registro con `resolvedAt`) para RESOLVED y CLOSED.
- `pqr.service.ts` `createInitialPqrRecord` crea el registro con `resolvedAt: null` y ninguna ruta de producción lo escribe.
- El portal ofrece RESOLVED bloqueado con `PQR_RECORD_INCOMPLETE` («primero completa el registro de la PQR») sin ningún lugar donde completarlo.

Reproducción: `tests/pqr-resolution.postgres.integration.spec.ts` (rojo hasta el arreglo).

## 2. Propuesta (opción A, recomendada)

La transición a RESOLVED de una PQR, que ya exige nota, **completa el registro PQR abierto en la misma transacción**:

| Campo de `ticket_pqr_records` (registro `INITIAL_RESPONSE` abierto) | Valor |
| --- | --- |
| `resolved_at` | instante de la transición |
| `notes` | la nota de resolución |
| `notified_at` | nulo (D-1 de esta spec; §3.3 lo reemplaza en un encargo aparte) |

Cambios:

1. `requiresPqrCompletion` deja de bloquear RESOLVED; solo CLOSED exige el registro completo. Si al resolver no hay registro abierto (PQR reabierta), basta uno ya completo; si no hay ninguno, 400 como hoy. Toda PQR nace con registro (`create`); la importación UISP solo crea `CUSTOMER_INCIDENT`.
2. `PqrService.completeOpenRecord(manager, ticketId, tenantId, { resolvedAt, notes })` hace el `UPDATE` solo del registro `INITIAL_RESPONSE` abierto, con `tenant_id` en el `WHERE`, dentro del `runInTenantSchema` (`SET LOCAL search_path`) de `transitionStatus`.
3. El evento de historial `STATUS_CHANGED` ya guarda la nota; no se agrega evento nuevo.
4. Portal: sin cambios de código; el destino RESOLVED deja de llegar bloqueado.

**Opción B, descartada salvo que el CTO la prefiera:** endpoint `POST /tickets/:id/pqr-response` con fecha de notificación, número de radicado y nota. Es la trazabilidad más fiel, pero exige UI nueva en el portal, OpenAPI y permisos; hasta tenerla la PQR sigue bloqueada.

## 3. Decisiones del CTO (huecos regulatorios de RF-ASS-08)

RF-ASS-08 pide «fechas de recepción, respuesta, recurso y cierre». Fuente: Resolución CRC 5050 de 2016, Título II, Sección 24 (arts. 2.1.24.1 a 2.1.24.9) y Sección 25, leída el 2026-11-29 en el [normograma de la CRC](https://normograma.crcom.gov.co/crc/compilacion/docs/resolucion_crc_5050_2016.htm). Es una compilación, no la publicación oficial.

**Validación jurídica previa (bloquea cada encargo que dependa de ella).** Esta tabla no es un dictamen; un abogado confirma:

- J-1: la «suspensión temporal» que el normograma marca en 2.1.24.2, 2.1.24.5 y 2.1.24.7 (Res. CRC 7811 de 2025 y 8171 de 2026), y si cambia lo de abajo. **Respondida por el abogado el 2026-11-30** (borrador de [acta](../legal/ACTA-PQR-CONSULTAS-JURIDICAS-IWANA-2026-11-30.md), pendiente de firma)**:** es una nota editorial histórica de las medidas transitorias de la emergencia sanitaria de 2020 (Res. CRC 5930 de 2020 y concordantes), que ya perdieron vigencia. No hay suspensión vigente sobre el CUN ni sobre el cómputo de términos de PQR, ni estados de suspensión que modelar. La 7811 de 2025 ajustó 2.1.24.2 y 2.1.24.7 (radicación y consulta digital, datos mínimos, consulta por CUN); la 8171 de 2026 ajustó 2.1.24.5 (informar siempre la procedencia de los recursos) y 2.1.24.6 (envío al correo del contrato).
- J-2: el plazo del ISP para resolver la reposición (no aparece en 2.1.24.5).
- J-3: confirmar que los «días hábiles» de 2.1.24.3 descuentan festivos (Ley 4 de 1913, art. 62, §3.7) y si el sábado es hábil. **Respondida el 2026-11-30:** festivos y domingos nunca; el sábado según la jornada de atención al usuario de cada empresa (§3.7).
- J-9: si una empresa que abre el sábado solo para recaudo debe contarlo como hábil (§3.7). **Respondida el 2026-11-30:** jurídicamente no es hábil, porque el día hábil depende de que estén abiertos los canales de recepción y trámite de PQR, no la caja. Pero contarlo como hábil es la postura defensiva correcta: si en ventanilla se recibe una carta o un aviso de falla, o el horario publicado no aclara que es solo caja, la SIC cuenta el sábado. Se mantiene la regla de §3.7: sábado abierto en el horario de atención = hábil.
- J-4: si «dar a conocer» la respuesta (Circular SIC 1.3.6) es el envío o la recepción.
- J-5: si la prórroga por pruebas (2.1.24.3) puede darse más de una vez.
- J-6: si un recurso presentado después de los 10 días hábiles se rechaza o se tramita.
- J-7: qué obligaciones tiene el ISP después de remitir el expediente a la SIC.
- J-8: si el consecutivo del CUN vuelve a 1 el primer día o el primer día hábil del año (Circular SIC 3.1.1 frente a su anexo, Tabla 7). **Respondida por el abogado el 2026-11-30:** el 1 de enero a las 00:00 en Bogotá. Con canales digitales 24/7, esperar al primer día hábil daría radicados con el `AA` nuevo y el consecutivo viejo; lo que audita la SIC es un CUN único, con el `AA` del año calendario de entrada y consecutivo estricto dentro del año. El plazo de 15 días hábiles sí empieza el primer día hábil siguiente, pero eso vive en el cálculo del plazo, no en el CUN.

| Orden | # | Qué dice la fuente | Estado actual del código | Opción recomendada |
| --- | --- | --- | --- | --- |
| 1 | D-6 CUN | 2.1.24.2: el operador proporciona un Código Único Numérico (CUN), identificador del trámite incluso en la apelación ante la SIC; por web, a más tardar el día hábil siguiente (2.1.25.4) | `pqr_number` siempre nulo: incumplimiento, no mejora | Opción A registrada (§3.1): iWana genera el CUN de 16 dígitos al crear la PQR |
| 1 | D-2 Recepción | 2.1.24.3: 15 días hábiles «siguientes a su presentación», por cualquier canal (2.1.24.2) | El plazo corre desde `created_at`; una PQR registrada tarde pierde días. Además la bandeja no ve el plazo PQR (§3.2) | Opción B registrada (§3.2): fecha de presentación propia y plazo visible en la bandeja |
| 2 | D-1 Comunicación | 2.1.24.6: la decisión se envía al correo o dirección del usuario e indica si procede recurso y su plazo | Implementado: `notified_at` queda nulo al resolver (G0 de esta spec) | Opción B registrada (§3.3): registrar la comunicación al resolver; después, envío desde el sistema (C) |
| 2 | D-7 Prórroga | 2.1.24.3: si hay que practicar pruebas, 15 días hábiles adicionales, informando al usuario | No existe; el sistema marcaría vencida una PQR en plazo | Opción B registrada (§3.4): acción «Prorrogar por pruebas» |
| 3 | D-3 Recurso | 2.1.24.1.3: procede contra quejas por negativa del contrato, suspensión, terminación, corte o facturación. 2.1.24.5: reposición y en subsidio apelación, juntas, dentro de 10 días hábiles de la comunicación; si el ISP confirma, remite el expediente a la SIC en 5 días hábiles | `FINAL_RESOLUTION` y `CORRECTION` existen en el enum, pero nada los crea | Opción B registrada (§3.5) |
| 3 | D-4 Estado regulatorio | Sin catálogo en la fuente; sale de los hitos anteriores | No existe | Opción B registrada (§3.6) |
| 4 | D-5 Días hábiles | Sin definición de día hábil en la Sección 24; J-3 respondida (§3.7) | Lunes a viernes, sin festivos y con la zona horaria del servidor. Para quien atiende los sábados vence **después** del legal | Opción C ampliada (§3.7): se ejecuta con D-2 |

**Silencio administrativo positivo (2.1.24.3):** sin respuesta en plazo, la PQR se entiende resuelta a favor del usuario y el ISP debe cumplir lo pedido dentro de las 72 horas siguientes. Por eso D-2 y D-7 van primero: el vencimiento que ve la bandeja tiene que ser el real.

**Orden aprobado por el CTO el 2026-11-29.** Cada fila es un encargo propio con su G0; la opción recomendada es el punto de partida de ese G0.

### 3.1 D-6 — CUN generado por iWana (opción A, registrada por el CTO el 2026-11-29, pendiente del G0 de su encargo)

**Fuente verificada en texto literal:** Circular Externa SIC 5 de 2022, numerales 3.1.1, 3.5 y 3.10 y Anexo Técnico 1.4 ([compilación MinTIC](https://normograma.mintic.gov.co/mintic/compilacion/docs/circular_superindustria_0005_2022.htm)); Res. CRC 7811 de 2025, art. 29, que reescribe el 2.1.24.2 sin nota de suspensión ([compilación CRC](https://normograma.crcom.gov.co/crc/compilacion/docs/resolucion_crc_7811_2025.htm)).

| Regla | Fuente |
| --- | --- |
| 16 dígitos: IO (4, identifica al operador, lo designa la SIC) + AA (2, año de la primera radicación) + CR (10, consecutivo ascendente por asunto nuevo) | SIC 3.1.1 |
| CR vuelve a 0000000001 el primer día de cada año | SIC 3.1.1 |
| El IO se solicita en el Sistema CUN de la SIC | Anexo Técnico 1.4 |
| Un CUN anulado no se reutiliza; la anulación procede en dos casos y se informa a la SIC | SIC 3.10 |
| El CUN identifica el trámite incluso en la apelación ante la SIC y va en la constancia de presentación | 2.1.24.2 (Res. 7811 art. 29) |

**Opciones:** A (iWana genera) — elegida. B (captura manual de un CUN emitido por otro sistema) y C (A con modo B de transición por empresa) solo aplican si un ISP ya emite CUN fuera de iWana: dos generadores duplican o saltan el consecutivo.

**Diseño de la opción A**

1. **Dónde vive:** `support_tickets.pqr_cun` (16 caracteres, nulo fuera de PQR), índice único parcial por `(tenant_id, pqr_cun)`. No en `ticket_pqr_records.pqr_number`: esa tabla tiene una fila por plazo y el recurso conserva el mismo CUN.
2. **Consecutivo sin huecos:** tabla de contadores por `(tenant_id, año)` incrementada con `INSERT … ON CONFLICT DO UPDATE … RETURNING` en la transacción que crea la PQR. Revertir la creación revierte el contador, y el bloqueo de fila serializa las creaciones simultáneas. Ni `SEQUENCE` de Postgres (deja huecos al revertir: parecerían CUN anulados sin reporte) ni el conteo de filas de `generateTicketNumber` (repite bajo concurrencia).
3. **Año en America/Bogota.**
4. **IO configurable por empresa (CTO 2026-11-29):** cada empresa carga su propio IO; nada lo fija en código, seeds ni variables de entorno. Lo carga el administrador de la empresa en su configuración del portal, con validación `^\d{4}$` y registro de quién lo cambió y cuándo. Cambiar el IO solo afecta a los CUN nuevos: los emitidos no se recalculan.
5. **Sin IO configurado:** la PQR se crea igual (2.1.24.2 prohíbe condicionar la presentación), queda «CUN pendiente» con aviso al administrador y se asigna al configurar el IO, con el AA del año de radicación y el consecutivo de ese año. **Decidido por el CTO el 2026-11-29:** CUN pendiente, no bloquear. **Precisado por el CTO el 2026-11-30** ([plan](../plans/2026-11-30-mod10-pqr-cun-y-fecha-presentacion.md) G0-4 y G0-5): el año y el consecutivo se reservan al crear la PQR aunque falte el IO, y al configurarlo solo se compone el CUN; las PQR anteriores a la migración reciben CUN por orden de creación. La corrección de la fecha de presentación (§3.2.2) la hace quien tenga la clave `assurance.tickets.pqr_received_at.correct`; por defecto solo la plantilla ADMIN (ADR-120, ola 4, D-10).
6. **Inmutable:** cancelar el ticket conserva el CUN; no hay ruta de borrado ni de reasignación.
7. **Visible** en la bandeja y el detalle, para dictarlo por teléfono, y **en pantalla en el mismo instante en que termina la radicación** (abogado, 2026-11-30: la Res. CRC 5050 exige entregarlo al presentar la PQR). El envío de la constancia por correo o SMS, con la fecha límite, puede salir por otro flujo (D-1, opción C), siempre que el plazo no se cuente desde el envío del mensaje.

   Un CUN pendiente por falta de IO incumple esa entrega inmediata: el aviso al administrador es urgente, no informativo.
8. **Migración tenant reversible:** columna, índice y tabla de contadores.

**Fuera de este encargo:** anulación con reporte a la SIC (3.10), traslado por competencia con CUN propio (3.5) y la integración con el Sistema CUN de la SIC.

**Verificado el 2026-11-30** (antes «sin verificar»): la lista de solicitudes exentas de CUN y la ausencia de reporte periódico están en la tabla de la Circular Única de abajo; el momento de entrega por canal, en el anexo técnico (§3.2, numeral 4.1.2.1). Sigue sin leerse el estado de vigencia de la Circular. Se asigna CUN a toda PQR; la propia 3.10 prevé anular por «error involuntario en tipologías exentas».

**Requisitos antes del G0:** el ISP ya tiene su IO asignado por la SIC y ninguna empresa emite hoy CUN en otro sistema (CTO, 2026-11-29), así que B y C quedan descartadas. El punto 5 está decidido. J-1 respondida el 2026-11-30: sin bloqueos.

**Exenciones (abogado, 2026-11-30):** asignar CUN a toda PQR es correcto para salir a producción: a la SIC le preocupa que se omita cuando es obligatorio, no que sobre. Riesgo a vigilar: todo CUN emitido entra al universo reportable y obliga a responder en término; si se registran como PQR consultas comerciales o cotizaciones, inflan las métricas y exponen a silencio positivo. Al afinar el filtro con la Circular Única, revisar qué se registra como PQR.

**Circular Única de la SIC, leída en texto literal el 2026-11-30** ([compilación MinTIC](https://normograma.mintic.gov.co/mintic/compilacion/docs/circular_superindustria_unica.htm); sic.gov.co falló por certificado). El CUN está en el **Título III «Servicios de comunicaciones», Capítulo Tercero** (no en el Título II, que es protección al consumidor). Última modificación visible del capítulo: Circular 5 de 2022 (numerales 3.1.1, 3.5 y 3.10); el resto viene de la Circular 6 de 2017. La compilación incluye normas de 2026 en otros títulos, pero sus notas de vigencia no se pudieron leer: no se descarta un cambio posterior que solo figure allí.

| Regla | Numeral |
| --- | --- |
| El operador asigna CUN «a toda petición, queja/reclamo» o recurso | 3.1 y 3.2.1 |
| **No se asigna CUN a:** solicitud de reconocimiento del silencio administrativo positivo; solicitudes con «respuesta inmediata y favorable al usuario»; IVR (respuesta automática de llamadas); consultas y reclamos sobre centrales de riesgo y tratamiento de datos personales; peticiones y quejas/reclamos sobre garantías de equipos | 3.2.1 |
| La relación de solicitudes sin CUN se mantiene a disposición de la SIC | 3.3 |
| Registro de PQR consolidado por mes calendario, conservado hasta 3 años y a disposición de la SIC. **No hay reporte periódico**: solo avisos por evento (anulación de un CUN, 3.10; caída del sistema de consulta en 24 horas, 3.11) | 1.5.1 a) |

**Contraste con el abogado (2026-11-30).** Las cuatro categorías que dio (comerciales o precontractuales, trámites sin inconformidad, oficios de terceros, felicitaciones o sugerencias) **no están en la lista de exentas**: son solicitudes que no son PQR, y por eso no llevan CUN. La lista literal de exentas es otra y no la mencionó. Tampoco aparece el «reporte periódico» que citó. Hay que pedirle que concilie las dos listas.

**Qué cambia para el sistema.** Nada en este encargo: «toda PQR recibe CUN» sigue siendo correcto, porque asignar de más no se sanciona. Si algún día se usan las exenciones (por ejemplo, no dar CUN a una solicitud resuelta de inmediato y a favor), el numeral 3.3 obliga a llevar la relación de solicitudes sin CUN, y eso exige diseño propio. Las solicitudes que no son PQR se registran con otro tipo de ticket; como el CUN solo se reserva para `type = PQR`, no hace falta cambiar `PqrCunService`.

### 3.2 D-2 — Fecha de presentación y plazo visible (opción B, registrada por el CTO el 2026-11-29, pendiente del G0 de su encargo)

**Hallazgo.** Al crear una PQR, `tickets.service.ts` deja nulos `slaFirstResponseAt` y `slaResolveByAt`; el plazo legal solo vive en `ticket_pqr_records.deadline_at`, que no lee ni el controlador ni la bandeja (`SLA_BREACH_CASE_SQL` usa las columnas del ticket). Una PQR aparece siempre «en plazo», aun a punto de caer en silencio positivo.

**Fuente verificada en texto literal** (Res. CRC 7811 de 2025 y Circular SIC 5 de 2022):

| Regla | Fuente |
| --- | --- |
| La respuesta vence «dentro de los 15 días hábiles siguientes a su presentación» | 2.1.24.3 (7811 art. 30) |
| El usuario presenta «en cualquier momento», sin condiciones del operador | 2.1.24.2 (7811 art. 29) |
| El año del CUN es el «en el que se registra en el sistema de recepción de peticiones» | SIC 3.1.1 |
| Línea telefónica de 5:00 a 0:00 los 7 días; canales digitales «en todo momento» | 2.1.25.3 y 2.1.25.1.2 |
| «A partir del día siguiente» solo aparece en traslados entre operadores | 2.1.24.8 y SIC 3.5 |

**No aparece en la norma:** qué cuenta como presentación en cada canal, reglas para PQR fuera de horario, fin de semana o festivo, ni obligación de conservar la constancia de la fecha (salvo las grabaciones telefónicas, 6 meses). El anexo técnico de la SIC parece tratar la «fecha y hora de radicación», pero no se leyó en texto literal.

**Opciones:** A (plazo desde la creación del ticket) descartada: la PQR registrada tarde pierde días y el riesgo es del ISP. B (fecha de presentación propia) elegida. C (fecha tomada del canal, p. ej. el correo) solo aplica a canales automáticos que hoy no existen; puede sumarse a B después.

**Diseño de la opción B**

1. **`support_tickets.pqr_received_at`**, solo para PQR. Al crear vale «ahora»; el agente puede ponerla hacia atrás, nunca en el futuro, y si la cambia debe justificarlo; la justificación queda en el historial.
2. **Corrección posterior** solo por un supervisor, con justificación en el historial; recalcula el plazo. No se corrige con la PQR cerrada.
3. **Plazo desde esa fecha**, en America/Bogota, empezando el día hábil siguiente como hoy, y venciendo al final del día hábil 15. Sin festivos (D-5).
4. **El plazo se copia a `support_tickets.sla_resolve_by_at`**: la bandeja, el estado «en riesgo / vencido» y los avisos funcionan sin otro cambio (el aviso de riesgo salta al 80 % del plazo). La prórroga por pruebas (D-7) mueve el mismo campo.
5. **PQR existentes:** se rellenan con su `created_at` y su `deadline_at` actual. Migración tenant reversible.
6. **No cambia el año del CUN:** según SIC 3.1.1 es el de la radicación en el sistema. Solo difiere si la PQR se registra en el año siguiente al de su presentación.

**Fuera de este encargo:** guardar el canal de presentación (teléfono, oficina o web, que `TicketSource` no distingue; tiene obligaciones propias como la grabación telefónica y el CUN por correo en la web) y la fecha automática por canal (opción C).

**Anexo técnico de la SIC, leído en texto literal el 2026-11-30** ([compilación MinTIC](https://normograma.mintic.gov.co/mintic/compilacion/docs/circular_superindustria_0005_2022.htm), el anexo va en la misma página):

| Regla | Anexo |
| --- | --- |
| El registro de CUN asignados contiene «fecha y hora de radicación de la PQR»; se conserva mínimo 3 años y queda a disposición de la SIC, sin reporte periódico | 3.2 |
| La fecha de asignación del CUN «nace en el momento que nace la PQR» y corresponde a «la fecha de radicación de la PQR» | 6.2.1.2 y 6.2.2.2 |
| El CUN se entrega al presentar la PQR, o a más tardar el día siguiente si llegó por la web o una red social | 4.1.2.1 |
| La constancia al usuario lleva fecha y hora, el CUN y los datos del solicitante; la de la Circular (1.3.1), además, la fecha límite de respuesta | 3.3 |
| La hora de asignación se sincroniza con la hora legal y queda en el log de auditoría | 4.1.2.3 y 4.1.1.4 |

**No aparece:** reglas por canal (teléfono, oficina, correo) ni por horario, fin de semana o festivo, ni diferencia entre la hora de presentación y la de registro. Nada contradice el diseño de abajo: G0-2 cerrado. Dos hallazgos van a otros encargos: la constancia con CUN y fecha límite (D-1, opción C) y la lista de tipologías exentas, que remite a la Circular Única (leída el 2026-11-30, §3.1). J-8 (reinicio del consecutivo) quedó respondida: 1 de enero en Bogotá.

**Fecha de presentación (abogado, 2026-11-30):** el plazo se cuenta desde la presentación real aunque sea anterior a `created_at`: es la fecha que obliga al ISP y la que cruza la SIC ante un silencio positivo. Contar desde el registro tardío le regalaría días al operador. Dos reglas: conservar por separado la fecha de presentación y la de creación del registro (para auditoría y tiempos de digitación), y si la presentación cae en sábado, domingo o festivo, contar desde el primer día hábil siguiente.

**Antes del G0:** nada pendiente; J-1 respondida.

### 3.3 D-1 — Comunicación de la respuesta (opción B y luego C, registradas por el CTO el 2026-11-29, pendientes del G0 de su encargo)

**Hallazgo.** La Circular SIC 1.3.6 da por surtida la actuación «cuando la respuesta se dé a conocer al usuario»: lo que detiene el silencio positivo es comunicar la respuesta, no resolver el ticket. Hoy el sistema no registra ese momento. Esta opción **reemplaza** la decisión del G0 de esta spec (`notified_at` nulo): pasa a registrarlo quien comunica la respuesta.

**Fuente** (texto literal; 2.1.24.6 citado desde la compilación de la Res. 5050, que incorpora la Res. 8171 art. 10):

| Regla | Fuente |
| --- | --- |
| Si el usuario dio correo, la respuesta va por ese canal, salvo que pida otro medio del operador | 2.1.24.3 (7811 art. 30) |
| La decisión va al correo o dirección de contacto dados en la PQR; a falta de ellos, al correo del contrato | 2.1.24.6 (8171 art. 10) |
| Contenido mínimo: a) resumen de los hechos; b) acciones para verificarlos; c) razones jurídicas, técnicas o económicas; d) si procede recurso y su plazo | 2.1.24.6 |
| El recurso se presenta dentro de 10 días hábiles «siguientes a la comunicación de la decisión» | 2.1.24.5 (8171 art. 9) |
| La actuación «se entiende surtida cuando la respuesta se dé a conocer al usuario» | Circular SIC 1.3.6 |

**No aparece:** si «dar a conocer» es envío o recepción (J-4), acuse de recibo, obligación de conservar evidencia del envío, ni cuál prevalece entre el «canal digital previamente informado» de la Circular (2022) y el correo del usuario de las resoluciones (2025–2026).

**Opciones:** A (`notified_at` nulo, lo de hoy) descartada: no se sabe si se cumplió el plazo ni se puede contar el del recurso. **B** elegida ya. **C** (envío desde el sistema) después, y B queda para teléfono, oficina u otro medio pedido por el usuario.

**Diseño de la opción B**

1. Para una PQR, «Resolver» pide además la fecha y hora de comunicación (no futura ni anterior a la presentación) y el medio: correo de la PQR, correo del contrato u otro medio pedido por el usuario.
2. En la misma transacción en que hoy se fija `resolved_at`, se fijan `notified_at` y el medio en el registro PQR.
3. Se guarda el medio, nunca la dirección (cero PII).
4. La nota de resolución es el resumen de la respuesta; el agente confirma con una casilla que la respuesta incluyó a–d.
5. Para una PQR, la bandeja mide el cumplimiento con `notified_at` frente al plazo, no con `resolved_at`.

**Diseño de la opción C (encargo posterior):** el sistema envía la respuesta con plantilla (a–d, CUN y texto de recursos) por `MailerService`; la dirección sale del CRM por un puerto, sin leer tablas del CRM; `notified_at` se fija cuando el servidor de correo acepta el envío, con una fila en una bitácora propia al estilo de `billing_email_log`.

### 3.4 D-7 — Prórroga por práctica de pruebas (opción B, registrada por el CTO el 2026-11-29, pendiente del G0 de su encargo)

**Fuente** (2.1.24.3, 7811 art. 30, texto literal): procede «en caso de que el operador requiera practicar pruebas»; el operador «le informará al usuario sobre esta situación», «argumentando las razones», y «tendrá 15 días hábiles adicionales para dar respuesta». La definición de PQR incluye el recurso, así que la prórroga también lo cubre. La Circular SIC no trae regla de prórroga.

**No aparece:** que el aviso deba darse antes del vencimiento, el medio del aviso, ni si puede prorrogarse más de una vez (J-5).

**Opciones:** A (no modelarla) descartada: la bandeja marcaría vencida una PQR en plazo. **B** elegida.

**Diseño de la opción B**

1. Solo antes del vencimiento: después ya corrió el silencio positivo.
2. Una sola vez, hasta que J-5 diga otra cosa.
3. Pide motivo (obligatorio), fecha del aviso al usuario y medio del aviso (las mismas opciones de D-1).
4. Mueve el plazo 15 días hábiles contados desde el vencimiento original, con el calendario de días hábiles de la empresa (§3.7).
5. El plazo original queda en el registro PQR, sin sobrescribirse; el vigente se copia a `sla_resolve_by_at` (D-2).
6. Evento de historial con plazo anterior, plazo nuevo y motivo.
7. Lo puede hacer quien hoy puede cambiar el estado del ticket.
8. Migración tenant reversible: columnas en `ticket_pqr_records` y un tipo nuevo de evento de historial.

**Antes del G0 de D-1 y D-7:** J-4 y J-5 con el abogado (J-1 respondida).

### 3.5 D-3 — Recurso dentro de la misma PQR (opción B, registrada por el CTO el 2026-11-29, pendiente del G0 de su encargo)

**Fuente** (texto literal ya leído; sin lectura nueva):

| Regla | Fuente |
| --- | --- |
| Procede contra decisiones sobre quejas por negativa del contrato, suspensión, terminación, corte o facturación | 2.1.24.1.3 |
| Si la respuesta no es favorable, el ISP informa el derecho a recurrir; reposición y en subsidio apelación, juntas, dentro de 10 días hábiles desde la comunicación | 2.1.24.5 (8171 art. 9) |
| Recurso verbal: el ISP pregunta qué recurso quiere el usuario y guarda evidencia | 2.1.24.5 |
| Si el ISP confirma su decisión, remite el expediente completo a la SIC dentro de 5 días hábiles desde la comunicación de la reposición | 2.1.24.5 |
| PQR = «petición, queja/reclamo o recurso»: el plazo de 15 días hábiles parecería aplicar a la reposición | 2.1.24.3 — lectura propia, la confirma J-2 |

**Opciones:** A (no modelarlo) descartada: el plazo del recurso y la remisión a la SIC quedan sin control. **B** (recurso dentro de la misma PQR) elegida: la norma usa el mismo CUN hasta la apelación. C (ticket nuevo enlazado) descartada: parte el trámite en dos CUN o dos plazos.

**Diseño de la opción B**

1. **Cierre bloqueado en la ventana de recurso:** una PQR no pasa a CLOSED hasta que venzan los 10 días hábiles desde `notified_at` o se resuelva el recurso. Hoy un ticket cerrado no tiene transiciones y un recurso tardío no tendría dónde registrarse.
2. **«Registrar recurso»** pide fecha de presentación, tipo (solo reposición, o reposición y en subsidio apelación: la evidencia que exige la norma si es verbal) y medio.
3. Reabre la PQR (RESOLVED → IN_PROGRESS) y crea un registro `FINAL_RESOLUTION` con plazo de 15 días hábiles (sujeto a J-2).
4. **Ningún recurso se bloquea:** un motivo registrado en la PQR (facturación, suspensión, corte…) solo sirve para avisar si no procede; rechazarlo podría ser un incumplimiento.
5. **Resolver la reposición** usa el diálogo de D-1 (fecha y medio de la comunicación) y pide el resultado: a favor, parcial o en contra.
6. **Remisión a la SIC:** con apelación y resultado no favorable, se crea un registro con plazo de 5 días hábiles y la acción «Registrar remisión a la SIC», con la fecha del envío. Exige un valor nuevo del enum `PqrDeadlineType`: `CORRECTION` ya significa subsanación requerida por el regulador.
7. Migración tenant reversible: valor del enum, motivo de la PQR y columnas del recurso.

**Retención de privacidad (decisión aparte):** `pqr-retention-read.adapter.ts` solo da por respondida una PQR con un `FINAL_RESOLUTION` contestado; con B, una PQR sin recurso nunca lo tendría. Propuesta: «todos los registros comunicados y sin ventana de recurso abierta». Toca la retención (ADR-094) y necesita su propia revisión de privacidad.

### 3.6 D-4 — Estado regulatorio calculado (opción B, registrada por el CTO el 2026-11-29, pendiente del G0 de su encargo)

**Opciones:** A (enum persistido) descartada: puede contradecir los registros. **B** elegida: función pura sobre el ticket, sus registros PQR y la hora actual.

| Estado | Cuándo |
| --- | --- |
| Radicada | Creada, con CUN o CUN pendiente |
| En trámite | Dentro del plazo, sin respuesta comunicada |
| Prorrogada | Con prórroga por pruebas (D-7) |
| **Vencida (silencio positivo)** | Plazo vencido sin `notified_at`: obliga a cumplir lo pedido en 72 horas (2.1.24.3) |
| Respondida | Respuesta comunicada, ventana de recurso abierta |
| En recurso | Recurso registrado sin resolver |
| Remitida a la SIC | Remisión registrada |
| Cerrada | Ventana de recurso vencida, o recurso resuelto sin apelación pendiente |

Se muestra en el detalle y como filtro de la bandeja, con etiquetas en español y sin enums crudos. Sin migración.

**Antes del G0 de D-3 y D-4:** J-2, J-6 y J-7 con el abogado (J-1 respondida); revisión de privacidad de la regla de retención.

### 3.7 D-5 — Calendario de días hábiles de la PQR por empresa (opción C ampliada; CTO 2026-11-30; se ejecuta con D-2 en el [plan 2026-11-30](../plans/2026-11-30-mod10-pqr-cun-y-fecha-presentacion.md), Parte C)

**Fuente.** Ley 4 de 1913, art. 62: en los plazos de días se suprimen los feriados y los de vacantes ([Función Pública](https://www1.funcionpublica.gov.co/eva/gestornormativo/norma.php?i=8426)). Festivos: Ley 51 de 1983. **Respuesta del abogado del 2026-11-30 (J-3):** domingos y festivos nacionales nunca son hábiles. El sábado no es feriado por ley: es hábil si el prestador lo tiene como jornada ordinaria de atención al usuario, y no lo es si ese día solo trabajan cuadrillas técnicas o monitoreo de red. El calendario debe coincidir exactamente con el horario de atención publicado (oficinas, web, contrato y líneas), porque es lo que revisa la SIC ante una controversia. El abogado citó Consejo de Estado (14-09-2017, exp. 2011-00635, y 30-08-2016, exp. 2011-22028) y los conceptos SSPD 279 de 2024 y 329 de 2025. **Sin verificar en texto literal**, y los de la SSPD son de servicios públicos domiciliarios: aquí se aplican por analogía.

**Por qué cambia el riesgo.** Con lunes a viernes, una empresa que atiende los sábados ve un vencimiento 2 o 3 días posterior al legal: es el caso del silencio positivo. El conteo actual solo es conservador para quien no atiende los sábados.

**Qué es fijo por ley y qué configura cada empresa**

| Regla | ¿Configurable? | Cómo |
| --- | --- | --- |
| 15 días hábiles, desde el primer día hábil siguiente a la presentación, vencen al final del día 15 | No | Código (2.1.24.3) |
| Domingo inhábil | No | Código |
| Festivos nacionales inhábiles, aunque la empresa abra | No | `colombiaHolidays(year)` (C-CAL-1) |
| Hora legal de Colombia (America/Bogota) | No | Código (anexo SIC 4.1.2.3) |
| Sábado hábil | **Sí, por empresa** | Sale del horario de atención de la empresa en MOD00 (`organization_company_business_hours`, sábado con `is_open`). No hay un parámetro aparte que pueda desalinearse del horario publicado |
| Cierres propios (excepciones de horario de MOD00) | No cuentan | La ley solo suprime feriados; contarlos dejaría a la empresa alargar plazos cerrando |
| Horario de cada sede | No cuenta | Rige el horario de la empresa |

**Diseño**

1. `colombiaHolidays(year)` en `@iwana/shared`, el calendario C-CAL-1 que ya existe (`packages/shared/src/calendar/colombia-business-calendar.ts`): festivos fijos, los trasladados al lunes por la Ley 51 de 1983, los que dependen de la Pascua y el de la Ley 2578 de 2026. No se crea otro. Sin configuración: la regla es nacional.
2. `calculatePqrDeadline(receivedAt, { saturdayIsBusinessDay })`. Assurance pregunta si el sábado está abierto a un puerto de `organization`, sin leer sus tablas.
3. El portal muestra en la configuración de la empresa, junto al código de operador del CUN, de solo lectura: «Días hábiles para PQR: lunes a sábado, según tu horario de atención», con enlace al horario. Así quien cambia el horario ve que mueve los plazos de las PQR.
4. **Cambio del sábado con PQR abiertas:** se recalcula su plazo y se queda con el **menor** entre el vigente y el recalculado. Abrir los sábados adelanta los plazos; cerrarlos no los alarga, porque los sábados ya transcurridos con atención contaron como hábiles. Cada PQR afectada lleva un evento en el historial. Los cambios de horario ya quedan auditados en MOD00.
5. Pruebas contra los festivos oficiales de 2026 y 2027 y un año con Semana Santa temprana (2008), y de plazos con y sin sábado hábil.

**Riesgos.** Un festivo nuevo creado por ley exige actualizar la función (`// atajo: festivos por ley vigente; revisar si el Congreso crea uno nuevo`). La empresa que abre el sábado solo para recaudo también lo cuenta como hábil: es el lado seguro, confirmado por el abogado (J-9).

**Empresas fuera de Colombia (G0-7 del plan).** La configuración de la empresa admite otros países, pero el régimen CRC (CUN, 15 días hábiles, festivos de la Ley 51) solo es colombiano. Este encargo lo aplica a toda empresa (CTO, 2026-11-30). Un régimen por país es un encargo propio.

Consecuencia en privacidad, sin cambio aquí: `privacy/pqr-retention-read.adapter.ts` solo da por respondida una PQR con registro `FINAL_RESOLUTION` contestado. Como nada lo crea, toda PQR sigue contando como «sin responder» para la retención aunque se resuelva con esta spec. Se resuelve con D-3.

Esta spec solo destraba el cierre: implementa la opción A con `notified_at` nulo. §3.3 (D-1 opción B) y D-2 a D-7 no se implementan aquí; cada uno es un encargo aparte con su G0.

## 4. Solicitud de campo sin cola (HLD regla 5, CA-ASS-08)

`ports/assurance-field-service.adapter.ts` sin cola solo registra un `warn` y devuelve éxito: el ticket queda en FIELD_SERVICE_REQUESTED sin que WFM lo reciba ni quede rastro en el ticket. La regla 5 pide «emitir evento o registrar bloqueo de integración».

Propuesta: sin cola, el adaptador lanza `ServiceUnavailableException`; `requestFieldService` corre en la transacción del ticket, así que el estado, el vínculo y el historial se revierten y el usuario ve el error en vez de un falso éxito. Es el mínimo que no exige tabla ni evento nuevos. `assurance.module.ts` registra la cola sin condición, así que en la aplicación la rama degradada no se alcanza hoy; el cambio impide que un cableado futuro sin cola vuelva a fallar en silencio. Si Redis cae, `queue.add` ya lanza y revierte igual.

## 5. Criterios de aceptación

- CA-1: una PQR pasa OPEN → IN_PROGRESS → RESOLVED (con nota) → CLOSED por `transitionStatus`, contra Postgres real. D-3 (§3.5.1) bloqueará RESOLVED → CLOSED durante la ventana de recurso: ese encargo ajusta esta prueba, no es una regresión.
- CA-2: tras RESOLVED, el registro `INITIAL_RESPONSE` tiene `resolved_at` y `notes`, y `notified_at` queda nulo; un registro de otro tipo sigue abierto.
- CA-3: CLOSED sigue bloqueado si el registro no está completo.
- CA-4: otro tenant no lee ni completa el registro.
- CA-5: sin cola, `requestFieldService` responde error y el ticket no cambia de estado.
- Suite de `@iwana/api` sin caché con conteo real no baja de la línea base.

## 6. Fuera de alcance

§3.3 (D-1 opción B), D-2 a D-7, UI nueva en el portal, migraciones.
