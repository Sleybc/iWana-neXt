# ADR-120: El permiso asignado por el administrador es la única autoridad de acceso dentro del tenant

**Versión:** 1.1
**Estado:** Aprobado
**Aprobación:** CTO, 2026-12-01 («Apruebo el ADR-120»), sobre la versión 1.1 con las revisiones de §7 incorporadas.
**Fecha:** 2026-12-01
**Autor:** AI-EM-ARCH (modo Architect)
**Aprobador requerido:** CTO.
**Revisiones:**
- AI-SEC-ENG: GO condicionado. Las condiciones C1 a C7 están incorporadas en D2, D3, D4, D7 y en «Sustituye».
- AI-DATA-ENG: factible. Sus huecos 1 a 9 están incorporados.
- El detalle está en §7.
**Origen:** pedido del usuario responsable del proyecto, 2026-12-01: «un rol que se crea desde cero le pueda dar los permisos que se crean necesarios, no importa el rol, el administrador decide quién ve qué». Dirección aprobada en el chat el mismo día.
**Módulos:** `apps/api` (`auth`, `access-control`, todos los controladores de tenant) · `packages/shared` · `apps/portal` · `packages/database` (perfiles)
**Sustituye:**
- ADR-040 D4 a D6: el rol base como techo y `baseRoleConstraint`.
- ADR-040 D7, solo dos puntos: la tercera viñeta, «permisos compatibles con el rol base del usuario destino», y el segundo párrafo, sobre el bypass de `RolesGuard`. El gobierno exclusivo de ADMIN sigue vigente y lo refuerza D3.
- ADR-083 D2, el techo `@Roles`, y D3, la matriz de compatibilidad como restricción.
- ADR-067 §9: el mapa campo × rol.
- PRD MOD05 Fase 04 §9.4 D3: el listado de suscriptores limitado por rol.

**No toca:** ADR-061, ADR-063, ADR-067 §2, §6 y §7, ni ADR-086.

## 1. Contexto

Hoy el acceso de un usuario del tenant depende de tres capas, y dos las fija el código según su rol base (`UserRole`):

| Capa | Dónde | Quién decide |
| --- | --- | --- |
| Techo por endpoint | `@Roles` + `RolesGuard` (`auth/guards/roles.guard.ts:38`), AND con `PermissionsGuard` (`access-control/guards/permissions.guard.ts:50-58`). 77 controladores con `@Roles` | El código (ADR-083 D2) |
| Qué perfiles cuentan para cada rol | La matriz `ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2` (`access-control.constants.ts:869`) solo se valida en perfiles de sistema (`access-control.service.ts:219`, `:445`). La restricción efectiva es que `baseRoleConstraint` coincida con el rol del usuario, comprobada en unos 10 sitios: cálculo de permisos (`effective-permissions.service.ts:116`, `:181`), asignación (`access-control.service.ts:523`), resumen (`:1079`), alcance por sede, avisos y supervisión de órdenes (SQL directo), bloqueo del último ADMIN (`access-governance.service.ts:187`) y vista previa e importación del portal | El código (ADR-040 D6, ADR-083 D3) |
| Permisos efectivos | Perfiles activos cuyo `baseRoleConstraint` coincide con el rol (`effective-permissions.service.ts:144-190`); ADMIN tiene todo el catálogo (`:18-20`) | El administrador |

A eso se suma un mapa de datos personales por rol: `SUBSCRIBER_LIST_FIELD_ROLE_MAP` (`crm/subscribers/subscriber-projection.ts:31-59`), el único de su tipo en el repo.

Consecuencias observadas el 2026-12-01:

- El administrador no puede dar «Suscriptores» a un técnico. El permiso `crm.subscribers.read` está en su plantilla, pero el listado lo rechaza por `@Roles` (`subscribers.controller.ts:363`). Lo cerró la decisión D3 del CTO (PRD MOD05 Fase 04 §9.4, `:335`) por la auditoría SUB-A05: con ese permiso, técnico y auditor recorrían todo el padrón con el documento completo.
- El portal mostraba módulos que el API rechazaba (Suscriptores a técnico y auditor, Usuarios a soporte, talento humano y auditor). El interino `ed6549de` copia los techos del API en el menú y en la búsqueda: es una tercera copia de la misma regla.
- Un perfil creado desde cero queda atado a un rol base. No sirve para «quien hace X», sino solo para «técnico que además hace X», y deja de valer en silencio si cambia el rol del usuario (riesgo aceptado en ADR-083, `:118`).
- Hay 104 rutas de tenant con `@Roles` y sin `@Permissions` sobre 555 (`tenant`, `wfm`, `parties`, `taxation`, `crm/attributions`, `crm/responsibilities`, parte de `expedientes`, `media`, `audit`), y otras 16 de autoservicio sin ninguno de los dos. En ellas el rol es la única autoridad y el administrador no puede ajustar nada.
- En 117 rutas, la plantilla de 253 pares rol × ruta ya concede el permiso, pero `@Roles` excluye al rol. Retirar el techo sin dividir antes el permiso daría acceso a esos pares; por ejemplo, `crm.subscribers.manage` cubre cinco escrituras con techos distintos.

El problema real es que la misma decisión vive en tres sitios, y dos de ellos no los controla el administrador. D3 no fue un error: protegía datos personales con la única herramienta que había, el rol.

## 2. Decisión

**D1. Autoridad única.** Dentro de la audiencia tenant, el acceso efectivo a un endpoint, a un campo o a un modo de búsqueda lo deciden solo los permisos efectivos del usuario. `@Roles` deja de ser techo y solo separa audiencias: tenant frente a plataforma (ADR-061).
- **Guard de audiencia.** Es *default-deny* por controlador, porque `PermissionsGuard` deja pasar cualquier token de plataforma (`permissions.guard.ts:40-42`). Ningún techo se retira antes de que exista este guard.
- **`@Permissions` obligatorio.** Todo endpoint de tenant lo declara. Un endpoint sin permiso es un defecto bloqueante, y lo detecta un gate de arquitectura como los `c3-*.arch.spec.ts`.
- **Lista blanca del gate.** Es cerrada e incluye dos grupos:
  - el autoservicio: `auth`, `users/me` y los permisos efectivos propios;
  - los endpoints de gobierno de D3, que conservan `@Roles(UserRole.ADMIN)` como única excepción explícita a D1.

**D2. El rol base es categoría y plantilla, no techo.** `UserRole` se conserva para el token, la procedencia, las etiquetas y los informes.
- **Plantilla inicial.** Al crear un usuario, su rol elige la plantilla «Acceso estándar {Categoría}» (ADR-083 D4).
- **Asignación libre.** Después, el administrador puede asignar cualquier perfil a cualquier usuario interno. Un perfil creado desde cero no depende de ningún rol: es lo que el usuario llama «un rol desde cero».
- **Fin de la regla de compatibilidad.** La regla «el perfil cuenta solo si `baseRoleConstraint` coincide con el rol» se elimina a la vez en todos sus sitios (§1) y la sustituye un único predicado compartido. La columna ya admite nulos (`037_create_configuration_control_plane.ts:174`) y queda como dato informativo.
- **La matriz V2 se conserva** como fuente de las plantillas y del acceso completo de ADMIN. Deja de ser restricción.
- **Cambio de categoría.** Sustituye, en la misma transacción y con auditoría, la plantilla estándar anterior por la nueva, y conserva los perfiles propios. Sin esto, un ADMIN degradado conservaría «Administrador general».
- **Categorías externas** (`SUBSCRIBER`, `PARTNER`, `INVESTOR`): no reciben permisos de datos personales ni de gobierno. Para `CONTRACTOR`, que actúa como encargado del tratamiento, decide el CTO. *Requiere verificación con fuente oficial:* transferencia a terceros (Ley 1581).

**D3. Gobierno del acceso, fuera del modelo por permisos.** Nada de lo siguiente se puede conceder con un perfil:

1. **Permisos de gobierno.** Son `access.profiles.manage`, `access.assignments.manage` y los que cambian rol, credenciales o estado de usuarios. Forman una clase de catálogo `ADMIN_ONLY`:
   - no se asignan a perfiles;
   - los da solo el acceso completo de ADMIN;
   - el cálculo de permisos los descarta para quien no es ADMIN, antes de guardar en caché;
   - sus endpoints conservan `@Roles(UserRole.ADMIN)`.
2. **El rol ADMIN.** Escribir `users.role = ADMIN` exige que el actor sea ADMIN, en el servicio y en cada ruta: alta, edición y carga masiva. Hoy `update()` lo aplica sin mirar al actor (`users.service.ts:1337`). Nadie cambia su propio rol. Quitar ADMIN sigue la barrera E-01.
3. **Barreras que se mantienen:** E-01 entre administradores (`users.service.ts:1305`, `:1612`, `:1716`, `:1851`) y el administrador principal (ADR-063). `LAST_ADMIN_ACCESS_LOCKOUT` se redefine sobre `users.role = ADMIN` activo y su acceso completo, sin depender de `baseRoleConstraint` (hoy depende: `access-governance.service.ts:187`).
4. **Plataforma.** Lo exclusivo de plataforma (ADR-061) no se asigna desde el tenant.
5. **Anti escalada.** Es una invariante sobre permisos efectivos: ninguna operación de un actor que no sea ADMIN deja a un usuario, incluido el propio actor, con permisos efectivos fuera de los del actor.
   - Se evalúa al crear, editar, ampliar el alcance o reactivar un perfil, y al asignarlo.
   - Un actor que no sea ADMIN tampoco puede reiniciar la clave, cambiar el correo de acceso, desactivar el MFA ni reactivar a un usuario cuyos permisos efectivos no sean un subconjunto de los suyos.
   - Se implementa en la base común (§6), antes del primer corte.

**D4. Datos personales por permiso, no por rol.**
- `SUBSCRIBER_LIST_FIELD_ROLE_MAP` se sustituye por grupos de campos protegidos con permisos propios. Ejemplo indicativo:
  - contacto (correo y teléfonos);
  - dirección y coordenadas;
  - documento: ya existe `crm.subscribers.document.read`.
- El catálogo final lo cierra el addendum del PRD-MOD00.
- La búsqueda por cédula, teléfono o correo pasa a ser un permiso propio, distinto de la lectura. Así se separa lo que señaló AI-SEC-ENG: confirmar a quién pertenece una cédula no equivale a leer un listado de nombres.
- La búsqueda por identificador responde lo mínimo (id y nombre visible) y registra cada consulta, también las que no encuentran nada.
- Cuando hoy endpoints del mismo recurso tienen techos distintos, se separan en permisos distintos, en lectura y en escritura: «ficha por id» frente a «listado y búsqueda», y las escrituras que hoy cubre `crm.subscribers.manage` con techos diferentes. La búsqueda por texto del portal cuenta como «listado y búsqueda».
- **Alcance de la ficha y del contacto.** El catálogo los ofrece en dos alcances:
  - **asignados:** OT o visita activa del usuario;
  - **todos.**

  La plantilla del técnico y del contratista solo mantiene el alcance «todos», por la equivalencia de D7, si el CTO lo ratifica expresamente.
- **Superficies cubiertas.** Los grupos de campos se aplican a toda superficie que devuelva datos del suscriptor: ficha, 360, listado, búsqueda del portal, exportación y lo que incrustan otros módulos (OT, tickets).
- **Clasificación obligatoria.** El addendum clasifica todos los campos personales de `SubscriberRecord`, incluidos fecha de nacimiento, representante legal, contacto alterno y coordenadas. Una prueba falla si aparece un campo sin grupo.
- La proyección se calcula con los permisos efectivos que el guard deja en el request, nunca con el rol ni con una segunda lectura de caché.
- Un permiso con alcance de sede solo vale en endpoints cuyo servicio filtra por esa misma sede. El `siteId` lo envía el cliente (`permissions.guard.ts:64-80`).

**D5. Finalidad declarada y responsabilidad (Ley 1581, ADR-067 §2).**
- Cada permiso que expone datos personales declara su finalidad en el catálogo, a nivel de producto.
- Para asignar un permiso así a un perfil, el administrador escribe la finalidad de ese perfil.
- **Auditoría de cambios de acceso.** Cuando se crea, edita o asigna un perfil, se registra el delta de permisos efectivos de cada usuario afectado, solo las claves. Hoy se guardan ids de perfil (`access-control.service.ts:572-586`).
- La lectura sigue registrando `LIST_ACCESS` y `RECORD_ACCESS`.
- **Control detectivo.** Un umbral de `RECORD_ACCESS` por actor y por ventana de tiempo genera una alerta. No bloquea, porque D8 no cambia los topes.
- *Requiere verificación con fuente oficial o asesoría jurídica:* si la finalidad escrita por el responsable del tratamiento (el tenant) satisface el principio de finalidad y el de acceso restringido en cada caso, en especial para la auditoría interna. Este ADR no interpreta la ley.

**D6. Menú y búsqueda del portal.**
- El menú y la búsqueda global se derivan solo de los permisos efectivos.
- Se retiran los `allowedRoles` de `portal-nav.ts`.
- `PORTAL_SEARCH_REQUIRED_ROLES_BY_GROUP` se sustituye por el permiso que cada proveedor ya declara (`requiredPermission`), más el permiso de búsqueda por identificador de D4.
- Se retira a la vez que el techo del API del módulo correspondiente, nunca antes.

**D7. Corte por módulo sin pérdida ni ganancia de acceso.** Cada ola de un módulo:

1. **Declarar y dividir permisos.** Declara `@Permissions` donde falte y divide los permisos según D4. Lo hace hasta que ningún par rol × ruta gane acceso al retirar el techo.
2. **Ajustar plantillas.** Las plantillas estándar se ajustan para que cada rol conserve exactamente el acceso que tiene hoy, también en campos. El técnico estándar no recibe el listado de suscriptores: el efecto de D3 se conserva por defecto y pasa a ser decisión del administrador.
   - Cada ajuste va en una migración tenant junto con el cambio en la constante, en el mismo commit. Hoy `listProfiles` reescribe las plantillas desde la constante (`access-control.service.ts:125`, `:733-756`).
   - Esa reescritura compara conjuntos e invalida la caché de los afectados.
   - Al dividir una clave, la migración traduce la clave anterior a las nuevas también en los perfiles propios y en los perfiles de sistema que no son plantilla. Por ejemplo, los de las migraciones 147, 151 y 162. La traducción sigue los roles que hoy admite el techo.
3. **Demostrar la equivalencia.** Se compara contra una foto congelada generada antes de la primera retirada: ruta, rol, permitido o no, más los campos y los modos de búsqueda. Se versiona como fixture y solo admite diferencias listadas.
   - Se construye desde los metadatos de NestJS sin levantar el sistema, con el patrón de `crm-blocked-mutations.arch.spec.ts`.
   - Un `*.integration.spec.ts` por ola compara la base migrada con la constante.
   - Las decisiones por rol dentro de servicios (unas 50 en unos 25 archivos, como `tasks.service.ts`, `visit-requests.service.ts` y `comment-visibility.ts`) se convierten en permisos o se excluyen expresamente en el plan de la ola.
4. **Suspender lo que ganaría efecto.** Por tenant se calcula qué permisos y qué usuarios ganarían efecto con el corte: los permisos dormidos bajo el techo en perfiles propios y los perfiles afectados por un cambio de rol. No se aplican hasta que el administrador los confirme con la finalidad de D5. Antes de cada corte en el estable se cuentan las asignaciones con rol distinto al del perfil (al 2026-12-01: 0).
5. **Retirar el techo.** Se retira el techo `@Roles` del módulo.

El orden lo fija el plan de fase. La ola 0 es la base común y no retira techos. CRM Suscriptores va después, porque es el caso que disparó este ADR.

**D8. Sin cambios en:**
- Topes de paginación (ADR-067 §6).
- Exportación como acto aparte (ADR-067 §7).
- Clave y TTL de la caché de permisos efectivos (ADR-083 D5). La invalidación al cambiar de rol (`users.service.ts:1376-1384`) pasa a ser obligatoria. Tras migrar plantillas, se acepta el TTL de 60 s o se vacía la caché del tenant con `SCAN` + `DEL`.
- Aislamiento por schema.
- Derecho del titular sobre su propio documento (ADR-086).

## 3. Alternativas descartadas

| Alternativa | Por qué no |
| --- | --- |
| A. Mantener los techos y ampliar caso por caso (enmendar D3 para técnico y auditor) | Cada caso exige un cambio de código y un ADR. No cumple que el administrador decida, y deja tres copias de la regla. |
| B. Roles base creados por el tenant (un `UserRole` dinámico) | `UserRole` viaja en el token, en la procedencia (ADR-061) y en informes. Un enum por tenant rompe esos contratos, y los perfiles sin rol (D2) ya cubren el pedido. |
| C. ABAC por atributos (sede, asignación, horario) como modelo general | Es más de lo pedido. Se conservan los alcances por sede de los perfiles y se añade solo el alcance «asignados» de D4 donde hace falta. |

## 4. Consecuencias

**Positivas**
- El administrador decide quién ve qué, con perfiles reutilizables independientes del rol.
- La regla vive en un solo sitio, los permisos efectivos, que consumen el API, el menú y la búsqueda.
- Los datos personales quedan con control por campo y por modo de búsqueda, con finalidad escrita.

**Costos**
- 104 rutas sin `@Permissions`, más 16 de autoservicio en lista blanca, y 77 controladores con techo que retirar en olas por módulo.
- Antes de retirar el techo hay que dividir permisos en 253 pares rol × ruta (117 rutas).
- La regla de compatibilidad se reemplaza en unos 10 sitios.
- Hacen falta un catálogo nuevo de permisos de PII, la migración tenant de las plantillas y una foto congelada de equivalencia.
- La pantalla de perfiles cambia: finalidad obligatoria y sin rol requerido.
- Se reescriben, invertidas y no borradas, las pruebas que hoy fijan techos por rol:
  - CA-NAV-02 y CA-S404-10;
  - `canonical-access.spec.ts`;
  - `access-permission-catalog.invariant.spec.ts:445`, `:461` y `:537`;
  - las de denegación del listado de suscriptores.

**Riesgos aceptados**
- El acceso a datos personales pasa a depender del criterio del administrador del tenant. Lo mitigan la plantilla conservadora por defecto, la finalidad obligatoria, la auditoría de asignación y de lectura, y la anti escalada.
- Durante la transición conviven módulos con techo y sin techo. Se mitiga con el corte por módulo y con D6, que espera al API.

**Impacto**
- **OpenAPI:** sin endpoints nuevos. Cambian las respuestas 403 documentadas y la proyección del listado.
- **Migraciones tenant** (desde la 225):
  - `access_profiles.purpose`;
  - marca de dato personal y finalidad en el catálogo;
  - el valor `ADMIN_ONLY` en el CHECK de disponibilidad;
  - la traducción de claves divididas.

  `base_role_constraint` no cambia de estructura. Todas son reversibles, salvo que el `down` pierde las finalidades escritas; la fuente para recuperarlas es la auditoría de D5.
- **Documentos que enmendar al aprobar:** PRD-MOD00 addendum §4.3.4, spec `2026-10-11-mod05-subscriber-list-field-role-map.md`, adenda C-API-1 §5, spec de convergencia de navegación (CA-NAV-02) y ADR-119 D5.

## 5. Fuera de alcance

- Hallazgo aparte: `transferPrincipalAdmin` no comprueba que quien transfiere sea el principal actual (`users.controller.ts:580-582`, `users.service.ts:1761`). Se trata por separado.
- Hallazgo aparte, confirmado por AI-SEC-ENG (S-13, severidad alta y vigente hoy): el `nit` del suscriptor sale sin la regla de `crm.subscribers.document.read`.
  - Ficha: `subscribers.controller.ts:1213`.
  - Listado: `subscriber-projection.ts:190`.

  En persona natural con RUT coincide con la cédula. Se corrige en un trabajo propio, sin esperar a este ADR.
- Consola de plataforma (`apps/web`) y roles de plataforma.

## 6. Plan de ejecución (resumen)

1. Aprobación del CTO: hecha el 2026-12-01.
2. Addendum del PRD-MOD00: catálogo de permisos de PII y de gobierno, finalidades, alcance «asignados», plantillas equivalentes y la decisión sobre `CONTRACTOR`.
3. Plan de fase en `docs/plans/`, con este orden propuesto por AI-DATA-ENG (rutas aproximadas):

   | Ola | Alcance | Rutas |
   | --- | --- | --- |
   | 0 | Base común, sin retirar techos: guard de audiencia, predicado único, `ADMIN_ONLY`, rol ADMIN solo por ADMIN, cambio de categoría, anti escalada, finalidad, auditoría del delta, foto congelada y gate | 0 |
   | 1 | CRM Suscriptores, D4 y D6 del grupo | 26 |
   | 2 | network, migration, privacy | 83 |
   | 3 | inventory, billing, organization | 139 |
   | 4 | tasks, assurance | 65 |
   | 5 | Resto de CRM | 93 |
   | 6 | commercial, taxation | 52 |
   | 7 | Gobierno y transversales: users, access-control, configuration, search, audit, media, tenant, parties | 63 |
   | 8 | WFM | 34 |

4. En cada ola: equivalencia demostrada (D7), retiro de techos en API y portal, y enmienda documental.

Antes de cortar CRM Suscriptores deben quedar cerrados S-10 (alcance por sede), S-12 (auditoría del delta) y S-13 (`nit`).

## 7. Revisiones

**AI-SEC-ENG, 2026-12-01: GO condicionado.** Sus condiciones quedan incorporadas:

| Condición | Dónde |
| --- | --- |
| C1, clase de gobierno no asignable | D1 y D3.1 |
| C2, rol ADMIN solo por ADMIN | D3.2 |
| C3, anti escalada como invariante | D3.5 |
| C4, suspender lo que ganaría efecto | D7.4 |
| C5, superficies, búsqueda mínima y alcance «asignados» | D4 |
| C6, categorías externas | D2 |
| C7, bloqueo del último ADMIN y ADR-040 D7 | D3.3 y «Sustituye» |

S-10 a S-12 quedan en D4, D5 y D1. Corrigió la fila 2 de §1: la matriz solo restringe perfiles de sistema. Sin verificar: latencia de revocación con la caché de 60 s.

**AI-DATA-ENG, 2026-12-01: factible.**
- Incorporado:
  - predicado único en todos los sitios;
  - matriz conservada como fuente;
  - cambio de categoría;
  - plantillas en migración y constante;
  - traducción de claves;
  - foto congelada;
  - reglas por rol en servicios;
  - caché;
  - migraciones y conteos verificados.
- Estable (`tenant_iwana`): 12 perfiles, todos de sistema, y 0 asignaciones con rol distinto al del perfil.
- Sin verificar: otros tenants y los roles de 34 rutas de commercial.

**Pendiente de fuente oficial:** D2 (categorías externas) y D5 (finalidad escrita por el tenant y auditoría interna).

## Referencias

- [ADR-040](ADR-040-Configuracion-Control-Plane-Organizacion-Acceso.md) D4 a D7
- [ADR-061](ADR-061-Frontera-de-Audiencias-JWT-y-Procedencia-de-Roles.md)
- [ADR-063](ADR-063-Admin-Principal-Explicito-MOD04.md)
- [ADR-067](ADR-067-Proyeccion-PII-Listados-Operativos.md) §2, §6, §7 y §9
- [ADR-083](ADR-083-Convergencia-RBAC-Granular-Modulos-Operativos.md) D2 a D7
- [ADR-086](ADR-086-Acceso-Titular-Documento-Perfil-Propio.md)
- [ADR-119](ADR-119-Busqueda-Global-del-Portal-sobre-PostgreSQL.md) D5
- [PRD-MOD00](../prds/PRD-MOD00-CONFIGURACION-CONTROL-PLANE-v1.0.md) addendum §4.3.4
- [PRD MOD05 Fase 04](../prds/PRD-MOD05-CRM-SUBSCRIBERS-FASE-04-v1.0.md) §9.4 D3 y RNF-S404-02
- [Spec mapa campo × rol](../specs/2026-10-11-mod05-subscriber-list-field-role-map.md)
- [Informe de la búsqueda del portal](../informes/INFORME-TRANSVERSAL-BUSQUEDA-PORTAL-v1.0.md), estado interino del 2026-12-01
