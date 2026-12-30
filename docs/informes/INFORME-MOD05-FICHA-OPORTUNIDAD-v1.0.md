# INFORME — MOD05 Ficha de oportunidad

**Versión:** 1.0 · **Fecha:** 2026-12-24 · **Actualizado:** 2026-12-30 · **Estado:** Las tres pestañas publicadas y desplegadas en el estable; la regla de «Listo para instalación», también (`550f55ad`, G6.5 GO); su comprobación en Programación, publicada y desplegada (`3c46e877`, G6.5 GO) · **Emitido por:** AI-EM-ARCH
**Definición:** [spec de Vista general](../specs/2026-12-22-mod05-ficha-oportunidad-vista-general.md) · [spec de Gestión](../specs/2026-12-23-mod05-ficha-oportunidad-gestion.md), aprobada por el dueño el 2026-12-23 · [spec de Seguimiento](../specs/2026-12-24-mod05-ficha-oportunidad-seguimiento.md), aprobada el 2026-12-24

## 1. Entregado

| Commit     | Alcance                                                                                                                                                              |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `a5721fee` | Vista general en una sola pantalla. Publicada y desplegada en el estable                                                                                             |
| `3e999554` | Gestión con tarjetas que se editan en su sitio, guardado parcial y avisos por importancia; autorización registrada y `NOT_AUTHORIZED` en la preparación del servicio |
| `247b31f3` | Volver a autorizar el tratamiento quita el bloqueo; una persona no reabre una etapa cerrada (409 `EXPEDIENTE_STAGE_CLOSED`, ADR-026)                                 |

Vista general y Gestión no traen migraciones ni endpoints.

**Seguimiento** (`f1721ba7`): contacto e historial en una pantalla, próximo contacto, páginas de 8 líneas contadas en la API, y autorizaciones, visitas y revocación del origen en el historial. Trae la migración tenant 243 (`next_contact_at`, aditiva y reversible) y `PATCH /crm/expedientes/:id/next-contact`. Migración aplicada en el estable el 2026-12-24 (acta en `iwana-release-f1721ba7.N6dl`).

**Regla de autorización** (commit `fix(crm)` del 2026-12-24): «Contacto operativo» ya no otorga ni retira el tratamiento de datos, ni en la oportunidad ni al crear el suscriptor ([ADR-094](../adrs/ADR-094-Modelo-Proteccion-Datos-Personales-Habeas-Data.md), enmienda 1.2, aprobada por el dueño). Sin migración ni cambio de pantalla. Evidencia: módulo comercial 2.223 pruebas en 133 suites, sin omitidas; sin el arreglo fallan 8 unitarias y 2 de integración. Después se sumó el caso «tratamiento revocado y operativo aceptado» en ambos niveles: suscriptores 130 de 130 y conversión con PostgreSQL real 23 de 23. Contratos y seguridad: aprobado.

**Registrar y retirar autorizaciones** (commit `fix(crm)` siguiente, 2026-12-24; [spec de Gestión](../specs/2026-12-23-mod05-ficha-oportunidad-gestion.md) §5): se puede volver a autorizar tras un rechazo o un pendiente; solo se revoca la aceptación vigente; con suscriptor, el retiro se remite a Cumplimiento (409), también al registrar un rechazo o un pendiente; el alta no admite «revocado». Sin migración. Evidencia: comercial y control de acceso 2.824 unitarias; integración comercial con PostgreSQL real 385 pasan y 6 omitidas (`contract-signature`); supresión de textos 10 de 10; portal, oportunidades 422. Sin el arreglo fallan 18 unitarias y 5 de integración. Seguridad: aprobado; retiro y conversión simultáneos se serializan.

**Autorización del titular al convertir y reactivar** (commit `fix(crm)` siguiente, 2026-12-24; misma spec, §5): convertir, calificar un suscriptor en LEAD ligado a la oportunidad o reactivar uno cancelado exige el tratamiento vigente del titular en Cumplimiento (422 `SUBSCRIBER_DATA_AUTHORIZATION_REQUIRED`, con `reason`). A igual fecha gana el retiro, y un cerrojo por titular serializa retiro y conversión. Sin migración. Evidencia: comercial y privacidad 2.529 unitarias; PostgreSQL real 498 pasan y 6 omitidas; portal, oportunidades 520. Seguridad: aprobado con una condición, ya cerrada.

**Requisitos de «Listo para instalación»** (`550f55ad`, desplegado el 2026-12-29; G6.5 GO, corrida 52658971670; [spec](../specs/2026-12-29-mod05-listo-para-instalacion.md), aprobada por el dueño). Una lista de requisitos sustituye al 75 % de avance en la API, la ficha y Programación; la API la comprueba también sobre la fila bloqueada. «Validación técnica requerida» permite avanzar con aviso y «No viable» bloquea. Sin migración. API y portal se publican juntos: con una API anterior no aparece el aviso de validar en sitio. Las oportunidades del estable (2, conteo agregado) no quedan bloqueadas. Evidencia: sobre `7159c3cf` más este cambio, API 12.643 unitarias pasan y 11 omitidas (freno de ingreso con Redis real, que corre el CI); portal 8.654 pasan y 1 omitida, ajena; integración del módulo comercial con PostgreSQL real 449 de 449; E2E con API real 3 de 3 y simulados de ficha y tarea-visita 84 de 84. Antes de los últimos ajustes de texto pasaron otros 9 archivos E2E con API real y 5 simulados. Revisión de pruebas ajustadas: ninguna oculta una regresión.

**Programación exige los mismos requisitos** (2026-12-30, `3c46e877`, G6.5 GO: corrida 52753674946; en el estable desde ese día a las 08:11, sin probar con sesión iniciada; misma spec, §5.1). Dar fecha a una visita de instalación ligada a una oportunidad comprueba etapa y requisitos en el servidor, por un puerto de lectura de CRM: al crear la visita, al agendar una solicitud, al ligarla a otra oportunidad y al usar una orden existente. Si el vínculo y el origen son oportunidades distintas, se comprueban las dos. Sin migración ni cambios en el portal. Evidencia, en una copia de `39fd1b24` con solo este cambio: tipos y lint sin errores; API 12.673 unitarias pasan y 11 omitidas; integración afectada con PostgreSQL real 256 de 256; E2E con API real de Seguimiento y Privacidad 14 de 14. Límites entre módulos sin violaciones; ninguna prueba ajustada oculta una regresión. Sin medir cobertura.

## 2. Evidencia de Gestión

Informada por la sesión que la construyó, sobre `247b31f3`; no repetida al redactar este informe.

| Prueba                                   | Resultado                                                              |
| ---------------------------------------- | ---------------------------------------------------------------------- |
| Unitarias del módulo comercial en la API | 2190 pasan                                                             |
| Integración con PostgreSQL real          | 35 pasan; incluyen revocar y volver a autorizar, y las etapas cerradas |
| Portal, oportunidades                    | 499 pasan                                                              |
| E2E con respuestas simuladas             | 41 pasan (174 sobre `3e999554`)                                        |
| Sin los arreglos de la API               | Fallan las pruebas nuevas, como se espera                              |

La prueba de contacto alterno era inestable: recargaba mientras la guardia de salida retiraba su entrada del historial. Se corrigió la prueba.

## 3. Evidencia de Seguimiento

| Prueba                                                     | Resultado                                                                                                                 |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| API: CRM, WFM, tareas, privacidad, control de acceso y CLI | 5.076 pasan; tras el último ajuste, CRM y control de acceso: 2.776                                                        |
| Integración con PostgreSQL real                            | 732 pasan y 7 omitidas; 4 fallaron por faltar el rol `iwana_app` en la base desechable y pasan con él                     |
| Portal y `@iwana/ui`                                       | 7.380 pasan y 1 omitida; 1.524 pasan                                                                                      |
| E2E con respuestas simuladas                               | Ficha 44, sobre la versión final; expedientes, contacto y gestión comercial 28, antes del último ajuste de «Reprogramado» |
| E2E con API, base y portal reales                          | `portal-crm-seguimiento-live` 9 de 9, antes de ese ajuste; `portal-privacy-fase-1b-live` 5 de 5                           |
| Alto a 1440 / 390, con los datos de la prueba              | 1.126 / 1.832 px (antes 1.619 / 2.296)                                                                                    |

Revisión independiente de boundaries, seguridad y pruebas ajustadas: sin hallazgos críticos ni altos; corregido lo que tocaba a este cambio.

Límites del historial: una hora de visita editada sin «reagendar» no deja registro, y tampoco tienen fecha fiable la visita vencida por el barrido ni la reemplazada al reagendar desde pendientes. No salen.

**Privacidad de responsable y origen** (`c3eceff5` y `560946c8`, desplegados el 2026-12-24). Se corrigieron tres problemas preexistentes: las escrituras y lecturas de ambos respetan el bloqueo y la supresión del titular; la nota del origen ya no se copia a la auditoría; y el resumen del historial sin parámetros exige `personal.read` para las notas del responsable. CRM, control de acceso, privacidad y auditoría: 3.252 pruebas pasan; PostgreSQL real: 26. Revisión de seguridad sin hallazgos críticos ni altos. El estable tiene 0 asientos antiguos con esas notas.

## 4. Pendiente y sin verificar

- Terceros (MOD08, sin uso en el portal; `parties.read` y `parties.manage`). Las rutas de `/parties` respetan el bloqueo y la supresión: contactos y ficha desde `560946c8`; listado, edición, borrado, roles, auditoría y puertos desde `ab7c305b`; todo desplegado. Leer a un bloqueado exige `privacy.read`, opción restrictiva porque ADR-094 y ADR-120 no lo definen. Pruebas: 3.758 unitarias y HTTP, 266 en PostgreSQL real (dos corridas). Revisión de seguridad sin hallazgos críticos ni altos.
  - Altas y proveedores (`eec29cea`, desplegado el 2026-12-29; G6.5 GO, corrida 52542972751): un tercero bloqueado no se registra como suscriptor, proveedor ni representante legal (409 `PRIVACY_DATA_BLOCKED`; en la conversión, fallo reintentable; en la importación, rechazo `TITULAR_BLOQUEADO` de ese registro). Inventario recibe «Datos bloqueados» y el código, sin identidad, contactos ni notas, y no lo encuentra por nombre ni documento. Pruebas: 4.106 unitarias y HTTP de la API, 117 en PostgreSQL real, 2.787 del portal y 139 E2E simulados de inventario. Revisión de seguridad sin hallazgos críticos ni altos.
  - Compras nuevas (decisión del dueño; `f353d20a`, desplegado el 2026-12-29 con `7550cb26`; G6.5 GO, corrida 52607476613): con un proveedor de datos bloqueados o eliminados se rechaza (409) invitar, cotizar sin invitación, la compra de mostrador, adjudicar sin cotización y la orden sin adjudicación suya. Lo que ya estaba en curso termina, incluso subir la cantidad de una adjudicación. En el portal, el bloqueado sigue visible con «No disponible para compras nuevas». Pruebas: 1.170 unitarias y HTTP de inventario y terceros, 169 en PostgreSQL real, 1.326 del portal y 144 E2E simulados. Revisión de seguridad de la API sin hallazgos medios o mayores.
    - Sin salida con un bloqueado: registrar la cotización de una ronda ya cerrada, rehacer una adjudicación sin cotización que se revocó y recrear una orden sin creador registrado que no venga de adjudicación.
    - atajo: la opción no elegible vive en `SearchablePicker`; subirla a `Combobox` de `@iwana/ui` cuando otra pantalla la necesite.
  - A decisión del dueño: los PDF de un proveedor bloqueado, también al reimprimir, salen a nombre de «Datos bloqueados»; la validez de ese documento requiere fuente oficial. En Inventario nadie ve la identidad, ni con `privacy.read`.
  - Para la fase de supresión, en curso: `pendingTitular` debe bloquear la ficha al rechazar por `DEBER_LEGAL_CONSERVACION` (hoy un alta simultánea puede pasar), y la supresión debe tomar las oportunidades antes que la ficha para no interbloquearse con una conversión.
  - Riesgos bajos: la simulación de importación no anticipa a los bloqueados; una ficha bloqueada y dada de baja no impide un alta nueva; el alta con documento repetido o bloqueado revela que existe; la constancia del listado guarda el conteo, no los identificadores; la tabla de reabastecimiento no muestra el código de un bloqueado.
  - Asientos antiguos de auditoría: 0 con notas de origen o huellas en el estable; otras bases sin revisar.
  - Tres suites de integración y el arranque fallaron en una primera corrida y no se reprodujeron en dos; causa sin demostrar.
  - `crm/contacts` está desmontado y sin tabla (D-CONT): código muerto, no explotable.
- Riesgos bajos aceptados por ahora: la marca de bloqueo se lee fuera de la transacción de escritura; el asiento de auditoría no es atómico con el cambio; el responsable no se valida contra usuarios existentes.
- Seguimiento sin CI, sin prueba con usuario real en el estable y sin lector de pantalla a mano.
- `next_contact_at` no está en el catálogo del disparador de la migración 178: incluirla cuando se vuelva a tocar.

- G6.5 de Vista general y Gestión: **GO**. Corrida 51576778231 sobre `d28c660b`, en verde al primer intento.
- Regla de autorización: Quedan tres preguntas de dictamen (ADR-094 §7, punto 3). Sin E2E propio.
- Autorizaciones, preexistente y sin corregir: (1) crear un contrato lee la vigencia sin el cerrojo por titular: un retiro simultáneo puede colarse; (2) los retiros hechos antes en oportunidades ya convertidas no llegaron a `data_authorizations`: en el estable no hay ninguno; (3) el valor antiguo `AUTHORIZED` da por cumplido el consentimiento en la preparación del servicio aunque la última respuesta sea un rechazo; (4) si se deshabilita «Contacto comercial» después de aceptarlo, la conversión responde 422; (5) la importación masiva crea prospectos sin autorización, y activar un prospecto no la vuelve a comprobar; (6) si un retiro entra entre las dos transacciones de la reactivación, la oportunidad queda reactivada y el suscriptor cancelado, con el fallo registrado y reintentable.
- Suscriptores cancelados sin autorización registrada no se reactivan hasta registrarla en Cumplimiento.
- Registrar y retirar autorizaciones: sin E2E ni revisión en navegador.
- Conteo en el estable (2026-12-24, agregado y de solo lectura, hecho **después** de desplegar `560946c8`): 2 oportunidades y 4 suscriptores. Ninguna oportunidad pierde la autorización; ningún retiro quedó sin llegar ni tapado; ningún cancelado sin autorización. En 2 titulares el último hecho viene de «Contacto operativo», y ambos tienen además su «Tratamiento de datos» vigente.
- Mapa real sin comprobar.
- No se comprobó si otros E2E que guardan y recargan de inmediato tienen la misma carrera.
- Requisitos de «Listo para instalación»: el retroceso automático de una visita cancelada no los exige, salvo la autorización, como antes. Programación lee la oportunidad sin bloquearla: un descarte o un retiro simultáneo puede confirmarse entre la comprobación y el guardado de la visita; la visita se puede cancelar.
