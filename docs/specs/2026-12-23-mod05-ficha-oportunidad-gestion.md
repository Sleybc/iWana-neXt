# MOD05 — Ficha de oportunidad: pestaña Gestión

**Estado:** aprobada por el dueño el 2026-12-23 sobre la maqueta
[`prototipo_gestion_oportunidad.html`](../prototipo/prototipo_gestion_oportunidad.html), que manda en
distribución y comportamiento. Los tokens y piezas son los del repo, no los de la maqueta.
Sustituye el §5.2 de `2026-06-03-mod05-expediente-vista-gestion-seguimiento-redesign-design.md`.

## 1. Por qué

- La información llega por partes: hay que poder guardar lo que se tenga y ver qué falta sin alarmas.
- Guardar una sección borraba lo escrito en las demás, sin aviso.
- «No autoriza» se guardaba como `NOT_AUTHORIZED` y la API solo reconocía `NO_AUTORIZA`.
- La pestaña medía 2.038 px a 1440 y 4.457 px a 390, con campos recortados.

## 2. Distribución

- Las pestañas ocupan todo el ancho de la ficha. Debajo empiezan alineadas las tres columnas, con
  16 px entre tarjetas. Aplica también a Vista general y Seguimiento (comparten «Datos del caso»).
- Columna 1: Identificación, Dirección (con mapa). Columna 2: Contacto, Interés del cliente,
  Viabilidad técnica. Columna 3: Datos del caso, Autorizaciones, Soportes.
- Las columnas son independientes: una tarjeta que crece solo empuja las de su columna. En lectura,
  el mapa de Dirección crece para igualar el final de las columnas 1 y 2.
- Sin ancho para dos tarjetas de contenido (se decide por el contenedor), una sola columna:
  Identificación, Contacto, Dirección, Interés, Viabilidad, Autorizaciones, Soportes. Bajo `lg`,
  Datos del caso conserva su lugar y su plegado actuales. El orden del DOM es el orden visual.
- Desaparecen la tarjeta «Secciones de la oportunidad», los porcentajes por sección y el acordeón.
- Autorizaciones sale de «Datos del caso» solo en Gestión; en las otras pestañas sigue igual.

## 3. Tarjetas de datos

- `EditableCard` (§3.14 del contrato visual): lectura, y edición en el mismo sitio. Una a la vez; en
  las demás, «Editar» y «+ Agregar» quedan deshabilitados. Sin `crm.expedientes.manage` no hay
  acciones y los datos siguen legibles.
- Un dato que cuenta para el avance y falta se muestra como «+ Agregar», que abre la edición con el
  foco en ese campo. Uno opcional vacío: «Sin registrar». Uno restringido conserva su máscara y no
  cuenta como faltante.
- Dirección, Interés y Viabilidad sin ningún dato: una frase y un botón (textos de la maqueta).
- Viabilidad en lectura: resultado como insignia, certeza con «Según {fuente}», opción recomendada,
  otras opciones viables y justificación. La opción recomendada se elige en una lista con las
  opciones marcadas.
- Coordenadas y mapa pasan a Dirección. El mapa solo se monta con coordenadas válidas. Departamento
  deja de ser un control deshabilitado y se muestra como texto.
- «Identidad verificada» pasa a Identificación. «Tratamiento de datos personales» desaparece del
  formulario: manda la autorización registrada.
- Error bajo su campo y foco en el primero; error del servidor dentro de la tarjeta, con lo escrito.
- Guardado: «Cambios guardados.» o, si aún falta algo, «Guardado. Completa el resto cuando lo tengas.»
- Con cambios sin guardar, salir de la pestaña o de la página pide confirmación (`useLeaveGuard`).
- La relectura al volver a la ventana no pisa la edición abierta. Se envían solo los campos que
  cambiaron, para no revertir lo que otra persona guardó.
- Sin permiso de lectura de un dato, tampoco se edita: la API lo descartaría en silencio.

## 4. Avisos por importancia

Insignia de la cabecera. El nivel sale de las reglas de Vista general (`getPendingRows`), sin
duplicarlas:

| Situación | Insignia |
| --- | --- |
| Nada pendiente | Visto verde con texto accesible «Completa» |
| Algún pendiente `blocks` | «Bloquea avanzar» (`error`) |
| Algún pendiente `activation` | «Frena la activación» (`warning`) |
| Resto en secciones de datos | «Falta 1» / «Faltan N» (`neutral`) |
| Soportes | «Recomendado» (`neutral`) |

Con «No viable», las opciones y la certeza no se piden ni se cuentan en la insignia.
Los enlaces de «Pendientes» llevan a su tarjeta; los de cumplimiento legal, a Identificación
(identidad) o a Autorizaciones.

## 5. Autorizaciones y Soportes

- Autorizaciones: una fila por finalidad con su estado y una sola acción, que abre el panel de
  autorizaciones existente. No hay registro nuevo ni reglas nuevas.
- Registrar y retirar (aprobado por el dueño, 2026-12-24):
  - Se puede volver a autorizar siempre que el **último** registro de esa finalidad no sea una
    aceptación vigente. Si lo es, `CONSENT_ALREADY_ACCEPTED`.
  - Solo se revoca una aceptación vigente; lo demás responde 409 `CONSENT_NOT_REVOCABLE`. El botón
    «Revocar» sale solo en ese caso.
  - Con suscriptor creado, el tratamiento y el contacto comercial no se retiran aquí, ni revocando
    ni registrando un rechazo o un pendiente: 409 `CONSENT_MANAGED_BY_SUBSCRIBER`, que remite a la
    solicitud del titular en Cumplimiento (ADR-094 §D2, regla 2).
  - El alta no admite el estado «revocado»: revocar es una acción propia. Un registro antiguo
    revocado sin fecha de retiro no cuenta como otorgado, y a igual fecha gana el retiro.
  - Convertir la oportunidad o reactivar un suscriptor cancelado exige que el **titular** tenga
    vigente el tratamiento en Cumplimiento (ADR-094 §D2, reglas 1 y 3; aprobado 2026-12-24). Cuenta
    el último hecho por fecha: una aceptación en la oportunidad posterior al retiro sí autoriza la
    conversión. Si no, 422 `SUBSCRIBER_DATA_AUTHORIZATION_REQUIRED` y nada se crea ni se reactiva.
- Soportes: una fila por documento. Sin archivo, solo «Subir». Con archivo: su estado, «Aprobar» si
  está por revisar, y «Más» (`DropdownMenu`) con Ver, Reemplazar, Observar, Rechazar, Historial y
  Eliminar. Se conservan permisos, confirmaciones y validación de archivo. Sin
  permiso de lectura la tarjeta no se muestra.

## 6. API

1. **Identificación parcial.** Se exige el tipo de persona y el nombre (nombres o apellidos; razón
   social en jurídica). El resto es opcional: ausente o vacío conserva lo guardado, nunca lo borra.
   Lo enviado se valida como hoy. La sección acepta `identityVerified` (`VERIFIED` |
   `NOT_VERIFIED`); otro valor es 400. Se conserva la regla S-13 del documento restringido.
2. **Avance.** Siguen siendo siete secciones. El umbral del 75 % se retiró el 2026-12-29
   ([regla vigente](2026-12-29-mod05-listo-para-instalacion.md)). Las claves de sección no cambian.
   - `identification` suma `identityVerified`, cumplido solo con `VERIFIED` (sin distinguir
     mayúsculas).
   - `address` suma `coordinates`; `technicalFeasibility` lo pierde.
   - `legalCompliance` se rotula «Autorizaciones» y pide solo `dataTreatment`: la última
     autorización de tratamiento vigente, con **la misma regla** que exige el paso a «Listo para
     instalación». Se extrae a una función única que usan ambos. «Contacto operativo» no cuenta
     (ADR-094, enmienda 1.2).
3. **Bloqueo legal.** `NOT_AUTHORIZED` bloquea igual que `NO_AUTORIZA`. Como el campo deja de
   editarse, una autorización registrada y vigente prevalece sobre un valor antiguo negativo.
4. **Consentimiento mínimo** (`buildProvisioningReadiness`, oportunidad y suscriptor): sin
   revocación, identidad verificada, y autorización registrada vigente **o** valor antiguo
   `AUTHORIZED`. «Sin verificar» deja de contar como verificada.
5. `calculateLegal` compara la identidad sin distinguir mayúsculas.

6. Al pasar a «Listo para instalación» sin autorización vigente responde 422
   `EXPEDIENTE_DATA_AUTHORIZATION_REQUIRED`, aunque también falte avance.
7. **Volver a autorizar.** Registrar una autorización de tratamiento aceptada quita, en la misma
   transacción, la marca `dataConsentRevoked` que puso la revocación. Otras finalidades no la quitan.
8. **Etapas cerradas** (transiciones de ADR-026). «Descartado» solo se deja con «Reactivar
   oportunidad»; «Cliente activo» solo puede pasar a «Descartado». Otro cambio pedido por una persona
   responde 409 `EXPEDIENTE_STAGE_CLOSED`, antes de revisar datos faltantes. El portal no ofrece lo
   que la API rechaza. Entre etapas abiertas se sigue pudiendo saltar o retroceder, y los procesos
   automáticos no cambian.

Sin migración: las columnas se conservan. Sin endpoints nuevos.

**Datos afectados** (estable, consulta agregada de solo lectura, 2026-12-23): 2 oportunidades, ambas
con identidad verificada, autorización registrada y coordenadas. Ninguna pierde el umbral.

## 7. Campos que no se pueden vaciar

La API ignora un vacío en varios campos (documento, teléfono y correo principales, dirección,
municipio, sector), y hoy la pantalla dice «guardado» aunque nada cambió. Si había un valor y se
deja en blanco: «Este dato no se puede dejar vacío. Corrígelo o cancela.»

## 8. Criterios de aceptación

- **CA-01** A 1440 las tres columnas empiezan a la misma altura, bajo la línea de las pestañas.
- **CA-02** A 1440, 1280, 1024, 768 y 390 no hay desborde horizontal ni valores recortados.
- **CA-03** Con los datos de la prueba, Gestión en lectura mide a 1440 como máximo 1.150 px.
- **CA-04** Se guarda Identificación solo con nombre y número de documento, y queda en pantalla.
- **CA-05** Una sola tarjeta en edición; con cambios, cambiar de pestaña o salir pide confirmación.
- **CA-06** «Viable» sin sustento marca cada campo que falta y no llama a la API.
- **CA-07** Sin autorización de tratamiento: «Bloquea avanzar» y sección incompleta; con ella, completa.
- **CA-08** `NOT_AUTHORIZED` sin autorización vigente bloquea la preparación; con ella, no.
- **CA-09** Las coordenadas cuentan en Dirección y se guardan con una sola llamada.
- **CA-10** Sin permiso de gestión no hay acciones de edición; los datos restringidos siguen ocultos.
- **CA-11** Teclado, foco y axe sin violaciones serias, en claro y oscuro.
- **CA-12** Revocar y volver a autorizar el tratamiento deja de bloquear la preparación del servicio;
  volver a autorizar solo otra finalidad, no.
- **CA-13** Una oportunidad descartada o de cliente activo no llega a «Listo para instalación» con
  «Cambiar etapa», aunque cumpla avance y autorización; reactivar y descartar siguen funcionando.

## 9. Fuera de alcance

Elegir el punto en el mapa, exigir menos datos en el avance de «No viable» (lo acercaría a «Listo
para instalación») y retirar las columnas antiguas de cumplimiento legal.
