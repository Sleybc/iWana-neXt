# PRD - MOD00 Configuracion Control Plane

**Version:** 1.8
**Estado:** Aprobado (v1.8: addendum §4.3.5 aprobado por el CTO el 2026-12-01)  
**Fecha:** 2026-12-01 (v1.7: 2026-08-28)
**Modo activo:** Mixto  
**Autor:** AI-EM-ARCH  
**Modulo:** MOD00 Configuracion Control Plane  
**ADR aprobado:** docs/adrs/ADR-040-Configuracion-Control-Plane-Organizacion-Acceso.md  
**ADR relacionado:** ADR-082 (propuesto) — docs/adrs/ADR-082-Reglas-Federadas-Taxation-Settings.md  
**ADR aprobado:** ADR-083 — docs/adrs/ADR-083-Convergencia-RBAC-Granular-Modulos-Operativos.md (aprobado por el CTO el 2026-08-28); gobierna el addendum §4.3.4  
**ADR aprobado:** ADR-120 — docs/adrs/ADR-120-Permiso-Unica-Autoridad-de-Acceso-en-el-Tenant.md (aprobado por el CTO el 2026-12-01); gobierna el addendum §4.3.5 y sustituye partes de §4.3 y §4.3.4  
**HLD relacionado:** docs/hlds/HLD-MOD00-CONFIGURACION-CONTROL-PLANE-v1.0.md  
**Antecedente historico:** docs/prds/PRD-MOD03-CONFIGURACION-EMPRESA-v1.0.md  
**PRDs relacionados:** docs/prds/PRD-MOD04-USUARIOS-INTERNOS-v1.1.md, docs/prds/PRD-MOD09-PROGRAMACION-WFM-v1.0.md, docs/prds/PRD-MOD06-COMERCIAL-DEFINICION-v1.0.md

> Este PRD inaugura MOD00 como modulo rector de Configuracion Control Plane. No elimina MOD03 Configuracion Empresarial v1.1: lo conserva como antecedente historico y linea legacy de perfil/settings/cobertura inicial.

---

## 1. Contexto y problema

Configuracion Empresarial v1.1 resolvio datos base del tenant, settings operativos, cobertura comercial y planes historicos. Con la evolucion del producto, varias responsabilidades cambiaron de lugar:

- Commercial es ahora owner de catalogo y precios.
- WFM es owner de agenda y Work Orders.
- Parties es owner de terceros multi-rol.
- Users es owner de cuentas autenticadas con `UserRole` fijo.
- Inventory, Billing y RRHH entraran como modulos futuros.

El usuario necesita una experiencia simple: entrar a Configuracion y encontrar todo ordenado. Pero el sistema necesita evitar un modulo central que posea datos de todos los dominios.

Problemas actuales:

1. Las sedes WFM ya no representan solo bases de despacho; tambien pueden ser oficinas, bodegas, puntos de atencion, recaudo o NOC.
2. Cada modulo futuro podria crear su propia version de sede, responsable, horario o asignacion si no se define un maestro transversal.
3. Los roles fijos actuales no permiten perfiles configurables por tenant ni acceso granular por modulo.
4. La pantalla de settings puede volverse una lista densa de managers sin arquitectura de informacion.

Objetivo del PRD:

Definir MOD00 Configuracion como **control plane federado** del tenant, con Organizacion/Sedes como primera gran seccion y Usuarios/Acceso como pilar transversal, manteniendo ownership de datos operativos en sus modulos.

---

## 2. Alcance

### En scope

- Nueva arquitectura de Configuracion como centro administrativo del tenant.
- Seccion **Organizacion** con sedes/ubicaciones, capacidades, horarios institucionales, responsables y asignaciones de usuarios.
- Seccion **Usuarios y acceso** con usuarios, categorias base del sistema, roles de empresa configurables y permisos por modulo.
- Catalogo inicial de permisos por modulo para Configuracion, Organizacion, Users, WFM, CRM, Commercial, Assurance, Inventory y Billing futuro.
- Migracion aditiva de WFM para consumir sedes organizacionales en una fase posterior.
- UI de portal organizada por secciones y subrutas, no una unica pantalla sobrecargada.
- Auditoria de cambios sensibles en sedes, horarios, responsables, perfiles y permisos.
- Contratos backend tenant-aware con validacion Zod y OpenAPI.

### Fuera de scope

- Implementacion completa de Inventory, Billing, RRHH o NMS.
- Reemplazo total inmediato de `UserRole` por permisos dinamicos.
- Eliminacion inmediata de `WfmOperatingSite`.
- Motor avanzado de aprobaciones para cambios de configuracion.
- Integracion LDAP, AD, SAML u OIDC.
- Recaudo real de caja, kardex de inventario o evaluacion formal de productividad.
- Crear roles backend dinamicos desde UI.

### Decision de boundary

- Configuracion administra la experiencia y los datos maestros transversales aprobados.
- Organizacion/Sedes es dato maestro transversal administrado desde Configuracion.
- Usuarios y acceso configura perfiles sobre roles base, pero Users/Auth siguen siendo owners de identidad, login y cuenta autenticada.
- WFM, Inventory, Billing, Commercial y Assurance no leen tablas de Configuracion directamente; consumen puertos o eventos.

---

## 3. Personas y casos de uso

| Persona                 | Rol base                         | Necesidad                                                                               |
| ----------------------- | -------------------------------- | --------------------------------------------------------------------------------------- |
| Administrador empresa   | ADMIN                            | Configurar organizacion, sedes, usuarios, perfiles y acceso a modulos                   |
| Coordinador operaciones | NOC / SUPPORT                    | Consultar sedes, horarios y responsables; configurar reglas operativas si tiene permiso |
| Responsable inventario  | ADMIN / futuro INVENTORY_MANAGER | Ver bodegas/sedes y responsables de inventario                                          |
| Responsable recaudo     | ACCOUNTANT                       | Consultar o administrar sedes con capacidad de recaudo segun perfil                     |
| Tecnico                 | TECHNICIAN                       | Ver sus asignaciones, sede base y acceso operativo permitido                            |
| RRHH futuro             | HR                               | Relacionar empleados con sede, cargo, area y horarios laborales                         |

Casos de uso prioritarios:

1. El ADMIN crea una sede con capacidades de bodega y despacho tecnico.
2. El ADMIN define horario institucional de la sede.
3. El ADMIN asigna responsables: inventario, recaudo, operacion y administracion.
4. El ADMIN asigna usuarios a una sede.
5. El ADMIN crea un rol de empresa `Tecnico instalador fibra` con permisos WFM especificos.
6. El ADMIN asigna el rol de empresa a usuarios con categoria base `TECHNICIAN`.
7. WFM consume sedes organizacionales para seleccionar sede de despacho.
8. Inventory futuro consume sedes con capacidad `WAREHOUSE`.
9. Billing futuro consume sedes con capacidad `COLLECTION_POINT`.

---

## 4. Requerimientos funcionales

### 4.1 Control plane de Configuracion

- RF-CFG-01 — La ruta `/dashboard/settings` debe actuar como centro de configuracion con secciones visibles y navegables. Prioridad: MVP.
- RF-CFG-02 — La navegacion debe separar Organizacion, Usuarios y acceso, Marca, Calendario, Reglas, Operacion de campo y modulos futuros visibles. Prioridad: MVP.
- RF-CFG-03 — Las secciones futuras pueden mostrarse como no disponibles si su modulo aun no existe, sin simular funcionalidad. Prioridad: MVP.
- RF-CFG-04 — Cada seccion debe declarar el modulo owner de los datos que administra o consume. Prioridad: MVP.
- RF-CFG-05 — La seccion **Reglas** (`/dashboard/settings/rules`) federada reune Reemplazos, Impuestos, Aplicacion de impuestos y Simulador sin que Configuracion posea `tax_definitions`, `tax_rules` ni `catalog_compatibility_rules`. Owners: Taxation (MOD07) y Commercial (MOD06). Prioridad: MVP. Ref: ADR-082 (propuesto).

La politica global MFA del tenant se consolida dentro de `Usuarios y acceso`; `Seguridad` no se considera una seccion activa independiente del shell federado.

### 4.2 Organizacion y sedes

| ID        | Requerimiento                                                                                                                                            | Prioridad |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| RF-ORG-01 | El tenant puede crear, editar, activar/desactivar y consultar sedes organizacionales.                                                                    | MVP       |
| RF-ORG-02 | Una sede debe tener nombre, codigo, tipo principal, direccion opcional, municipio, departamento, pais, coordenadas opcionales y estado.                  | MVP       |
| RF-ORG-03 | Una sede puede tener multiples capacidades: `CUSTOMER_SERVICE`, `TECH_DISPATCH`, `WAREHOUSE`, `COLLECTION_POINT`, `ADMIN_OFFICE`, `NOC`, `SALES_OFFICE`. | MVP       |
| RF-ORG-04 | El sistema debe permitir marcar una sede principal del tenant.                                                                                           | MVP       |
| RF-ORG-05 | El sistema debe definir horarios institucionales por sede y dia de semana.                                                                               | MVP       |
| RF-ORG-06 | El sistema debe permitir asignar responsables por tipo: administrativo, inventario, recaudo, operacion y atencion.                                       | MVP       |
| RF-ORG-07 | El sistema debe permitir asignar usuarios a sede con vigencia y rol operativo local.                                                                     | MVP       |
| RF-ORG-08 | Toda escritura sobre sedes, capacidades, horarios o responsables debe auditarse.                                                                         | MVP       |

### 4.2.1 Addendum propuesto 2026-05-23 - sedes y nodos NMS

Este addendum queda sujeto a `docs/adrs/ADR-044-Separacion-OrganizationSite-NmsNode.md` y documenta la direccion objetivo para el siguiente refinamiento de MOD00.

- `RF-ORG-09` — Toda sede nueva o editada debe capturar coordenadas y contacto operativo local del sitio como dato maestro, sujeto a migracion aditiva aprobada. Prioridad: `MVP+`.
- `RF-ORG-10` — El concepto de nodo tecnico consumido por NMS no debe modelarse como `siteType` principal de `OrganizationSite`. Prioridad: `MVP+`.
- `RF-ORG-11` — Un modulo NMS futuro puede relacionar uno o varios nodos tecnicos con una sede organizacional mediante entidad y contrato propios. Prioridad: `MVP+`.
- `RF-ORG-12` — `CommercialNode` legacy de cobertura/comercial no se reutiliza como sustituto de sede organizacional ni como nodo tecnico NMS. Prioridad: `MVP+`.

### 4.3 Usuarios, roles de empresa y permisos

- `RF-ACC-01` — Configuracion debe mostrar roles base del sistema como solo lectura operacional. Prioridad: `MVP`.
- `RF-ACC-02` — El tenant puede crear roles de empresa configurables, implementados sobre perfiles configurables y basados en permisos permitidos. Prioridad: `MVP`.
- `RF-ACC-03` — Un rol de empresa debe tener nombre, descripcion, categoria base compatible, estado, permisos y alcance opcional por sede. Prioridad: `MVP`.
- `RF-ACC-04` — Un usuario puede tener uno o mas roles de empresa dentro del tenant, siempre que sean compatibles con su categoria base. Prioridad: `MVP`. *(Sustituido por §4.3.5, ADR-120.)*
- `RF-ACC-05` — Los permisos deben declararse por modulo con claves estables tipo `wfm.schedule.manage`. Prioridad: `MVP`.
- `RF-ACC-06` — El backend debe impedir asignar permisos incompatibles con el rol base del usuario. Prioridad: `MVP`. *(Sustituido por §4.3.5, ADR-120.)*
- `RF-ACC-07` — Cambios de perfiles y asignaciones deben auditar `oldValue/newValue`. Prioridad: `MVP`.
- `RF-ACC-08` — La UI no debe permitir crear roles backend dinamicos equivalentes a `UserRole`. Prioridad: `MVP`.
- `RF-ACC-09` — El catalogo inicial de permisos debe versionarse como `MOD00_ACCESS_V1` y distinguir permisos asignables de permisos reservados. Prioridad: `MVP`.
- `RF-ACC-10` — En Fase 01, todo rol de empresa tenant-created debe declarar `baseRoleConstraint`; el backend valida permisos contra esa categoria y contra la categoria real del usuario al asignarlo. Prioridad: `MVP`. *(Sustituido por §4.3.5, ADR-120.)*
- `RF-ACC-11` — El sistema debe exponer plantillas iniciales de roles de empresa para que el tenant no empiece desde cero. Prioridad: `MVP+`.
- `RF-ACC-12` — La pantalla de Usuarios debe consumir roles de empresa compatibles al crear o editar usuarios y permitir asignarlos sin salir del flujo operativo. Prioridad: `MVP+`.
- `RF-ACC-13` — La UI debe presentar `UserRole` como categoria base y `AccessProfile` como rol de empresa; no debe reutilizar el termino rol base para las plantillas iniciales. Prioridad: `MVP`.

Aclaraciones operativas obligatorias del dominio de acceso:

- el gobierno operativo del tenant recae en usuarios con rol base `ADMIN`;
- el administrador del tenant debe poder crear usuarios internos, organizar perfiles configurables y asignar acceso a modulos usando permisos compatibles con el rol base;
- dar acceso a un modulo significa asignar perfiles y permisos del catalogo aprobado, no crear roles backend dinamicos ni depender del ocultamiento en UI para autorizar acciones.

Reglas de seguridad para Fase 01:

- Un permiso desconocido o no incluido en `MOD00_ACCESS_V1` se rechaza con error de validacion.
- Un permiso en estado `RESERVED` puede mostrarse como ruta futura, pero no puede asignarse a perfiles.
- Un perfil solo puede contener permisos compatibles con su `baseRoleConstraint`. *(Sustituido por §4.3.5, ADR-120.)*
- Un usuario solo puede recibir perfiles cuyo `baseRoleConstraint` coincida con su `UserRole` base. *(Sustituido por §4.3.5, ADR-120.)*
- Un perfil configurable no sustituye el rol base `ADMIN` en endpoints de gobierno del tenant.
- `SYSTEM_ADMIN` e `IWANA_SUPPORT` son roles de plataforma y no se asignan desde portal tenant.
- `SUBSCRIBER`, `PARTNER` e `INVESTOR` quedan fuera de perfiles administrativos MOD00 en Fase 01.

### 4.3.2 Addendum de refinamiento 2026-05-25 - categoria base, roles de empresa y plantillas iniciales

Para evitar ambiguedad entre seguridad, negocio y UX, se fija la siguiente lectura operativa obligatoria:

- `UserRole` se presenta al administrador como **categoria base**.
- `AccessProfile` se presenta al administrador como **rol de empresa**.
- Las semillas que el sistema expone por defecto para acelerar la adopcion se presentan como **plantillas iniciales de roles de empresa**.
- El termino **rol base** queda reservado al lenguaje tecnico del backend y no debe reutilizarse en la UI para nombrar presets o plantillas iniciales.

Consecuencias de este refinamiento:

1. **Usuarios y acceso** se consolida como la superficie dueña del CRUD de roles de empresa, de sus permisos y de sus plantillas iniciales.
2. **Usuarios** se consolida como la superficie operativa de alta y mantenimiento de cuentas, consumiendo las categorias base y los roles de empresa compatibles para asignacion.
3. El sistema debe ofrecer un set inicial de plantillas de roles de empresa como punto de partida, por ejemplo: Administrador general, NOC monitoreo, Soporte nivel 1, Tecnico instalador, Contratista tecnico y Auditor operativo.
4. Las plantillas iniciales pueden duplicarse y adaptarse por tenant, pero no sustituyen el catalogo tecnico `UserRole` ni habilitan crear enums backend dinamicos.
5. La vista de Usuarios debe poder mostrar permisos efectivos resultantes de categoria base + roles de empresa antes de confirmar cambios.

### 4.3.1 Addendum de refinamiento post-ejecucion 2026-05-22

Tras revisar la ejecucion de Fase 01-05 y validar la aclaracion de negocio, se fija la siguiente lectura operativa para Fullstack:

- `ADMIN` es el gobernador operativo del tenant para usuarios, perfiles y acceso modular.
- Los perfiles configurables refinan el acceso dentro del rol base compatible; no reemplazan RBAC base. *(Sustituido por §4.3.5, ADR-120.)*
- La asignacion de acceso a usuarios debe considerarse una operacion distinta del CRUD del catalogo de perfiles en el siguiente hardening aprobado.
- El shell federado de settings debe exponer solo superficies operables para el usuario segun permisos efectivos o estado no operable explicito.
- El alcance por sede de perfiles (`scope_site_id`) debe aplicarse en la resolucion efectiva de permisos antes de considerar cerrada la capacidad.

### 4.3.4 Addendum de convergencia RBAC 2026-08-28 — permisos granulares en modulos operativos

Gobernado por ADR-083 (aprobado por el CTO el 2026-08-28): docs/adrs/ADR-083-Convergencia-RBAC-Granular-Modulos-Operativos.md. Realiza la Fase 04 del roadmap (§10.1): permisos granulares por pantalla en los modulos operativos construidos, sobre catalogo `MOD00_ACCESS_V2`.

Nuevos requerimientos:

- `RF-ACC-14` — El catalogo pasa a `MOD00_ACCESS_V2`: claves nuevas por recurso real (`crm.subscribers.*`, `crm.expedientes.*`, `inventory.purchasing.*`), promocion a ASSIGNABLE de `commercial.catalog.*`, `assurance.tickets.*` e `inventory.stock.*`, deprecacion de `crm.customers.*` (nunca asignadas) y permanencia de `billing.*` en RESERVED hasta que exista el modulo backend. Prioridad: `MVP`.
- `RF-ACC-15` — La matriz de compatibilidad `UserRole` -> permisos asignables se amplia segun la tabla de este addendum. Las ampliaciones marcadas con † no conceden acceso automatico: exigen perfil asignado por el ADMIN del tenant. Prioridad: `MVP`. *(La matriz deja de ser restricción y queda como fuente de plantillas: §4.3.5, ADR-120 D2.)*
- `RF-ACC-16` — El sistema siembra plantillas iniciales **"Acceso estandar {Categoria}"** por cada categoria base con perfiles, replicando la union de accesos vigentes por `@Roles`. En la migracion del corte, todo usuario activo no-ADMIN sin perfiles activos recibe automaticamente la plantilla estandar de su categoria: nadie pierde acceso que tenga vigente el dia del corte. Prioridad: `MVP`.
- `RF-ACC-17` — El flujo de personalizacion del administrador se conserva: crear a partir de una plantilla (estandar o sugerida) y adaptarla, o crear un perfil desde cero. Las plantillas estandar no se mutan in place. Prioridad: `MVP`.
- `RF-ACC-18` — Los modulos operativos (Suscriptores, Oportunidades/CRM, Assurance, Inventario, Compras, Comercial) se cablean con doble guard `@Roles` + `@Permissions` segun el mapeo del HLD §6.6. Los endpoints de escritura conservan `@Roles` estricto *(el techo `@Roles` se retira por módulo según §4.3.5 y ADR-120 D7)*. Excepciones de este ciclo: datos tributarios de suscriptor (`@Roles`-only) y lectura acotada de expediente por tecnico (fase posterior con scoping por asignacion). Prioridad: `MVP`.
- `RF-ACC-19` — Los permisos efectivos se sirven con cache Redis por usuario con invalidacion inmediata al mutar perfiles, permisos o asignaciones. Prioridad: `MVP`.
- `RF-ACC-20` — La navegacion del portal y los gates de pagina se derivan de permisos efectivos (patron `requiredPermissions` del hub de Configuracion), reemplazando los roles estaticos del Sidebar. Prioridad: `MVP`.
- `RF-ACC-21` — La vista de accesos efectivos de un usuario distingue el origen de cada permiso: plantilla estandar o perfil personalizado. Prioridad: `MVP+`.

Matriz V2 de permisos nuevos y promovidos (fuente: union de `@Roles` vigentes por modulo; † = ampliacion deliberada segun PRD maestro §13.3 y PRD-MOD05-CRM-SUBSCRIBERS):

| Permiso V2 | Uso visible | Categorias base asignables |
| --- | --- | --- |
| `crm.subscribers.read` | Ver Suscriptores | ADMIN, NOC, SALES, SUPPORT, ACCOUNTANT, TECHNICIAN†, AUDITOR† |
| `crm.subscribers.manage` | Crear y editar Suscriptores | ADMIN, SALES, SUPPORT, ACCOUNTANT |
| `crm.expedientes.read` | Ver Oportunidades | ADMIN, NOC, SALES, SUPPORT, AUDITOR† |
| `crm.expedientes.manage` | Gestionar Oportunidades | ADMIN, SALES, SUPPORT |
| `assurance.tickets.read` | Ver tickets y PQR | ADMIN, NOC, SUPPORT, TECHNICIAN, CONTRACTOR, AUDITOR† |
| `assurance.tickets.manage` | Gestionar tickets y PQR | ADMIN, NOC, SUPPORT |
| `inventory.stock.read` | Ver inventario | ADMIN, NOC, SUPPORT, TECHNICIAN†, AUDITOR† |
| `inventory.stock.manage` | Gestionar inventario | ADMIN, NOC, SUPPORT |
| `inventory.purchasing.read` | Ver compras y cotizaciones | ADMIN, NOC, SUPPORT, AUDITOR† |
| `inventory.purchasing.manage` | Gestionar compras y cotizaciones | ADMIN, NOC, SUPPORT |
| `commercial.catalog.read` | Ver catalogo comercial | ADMIN, NOC, SALES, SUPPORT, ACCOUNTANT, AUDITOR† |
| `commercial.catalog.manage` | Gestionar catalogo, precios, bundles y promociones | ADMIN, ACCOUNTANT |

Plantillas estandar V2 (contenido = matriz de su categoria; "actuales" = permisos V1 ya asignables):

| Categoria base | Contenido de "Acceso estandar {Categoria}" |
| --- | --- |
| ADMIN | Todos los ASSIGNABLE (la plantilla "Administrador general" se actualiza a V2) |
| NOC | 7 actuales + `crm.subscribers.read`, `crm.expedientes.read`, `assurance.tickets.read/manage`, `inventory.stock.read/manage`, `inventory.purchasing.read/manage`, `commercial.catalog.read` |
| SUPPORT | 7 actuales + `crm.subscribers.read/manage`, `crm.expedientes.read/manage`, `assurance.tickets.read/manage`, `inventory.stock.read/manage`, `inventory.purchasing.read/manage`, `commercial.catalog.read` |
| SALES | 4 actuales + `crm.subscribers.read/manage`, `crm.expedientes.read/manage`, `commercial.catalog.read` |
| TECHNICIAN | 8 actuales + `crm.subscribers.read`, `assurance.tickets.read`, `inventory.stock.read` |
| ACCOUNTANT | 2 actuales + `crm.subscribers.read/manage`, `commercial.catalog.read/manage` |
| HR | 3 actuales (sin cambio) |
| CONTRACTOR | 7 actuales + `assurance.tickets.read` |
| AUDITOR | 5 actuales + los 6 permisos `*.read` nuevos/promovidos |
| SUBSCRIBER / PARTNER / INVESTOR | Sin perfiles administrativos (sin cambio) |

Criterios de aceptacion del addendum:

1. Un ADMIN crea un perfil categoria `TECHNICIAN` a partir de la plantilla "Tecnico de campo", agrega "Ver Suscriptores" y lo asigna a un tecnico: el tecnico ve Suscriptores en el menu y puede consultarlos; un tecnico sin ese permiso no.
2. Ningun usuario activo pierde accesos vigentes tras la migracion del corte (verificado por tests de seed/migracion).
3. Los invariantes del catalogo cubren las claves V2, la matriz y las plantillas estandar.



### 4.3.5 Addendum de autoridad por permiso 2026-12-01 — ADR-120

**Estado:** Aprobado por el CTO el 2026-12-01 («Apruebo y reconozco P-5»), que reconoce también P-5. AI-SEC-ENG dio GO condicionado el mismo día, y sus correcciones de texto (SR-1, SR-4, SR-7, SR-8 y SR-9) están incorporadas. Gobernado por [ADR-120](../adrs/ADR-120-Permiso-Unica-Autoridad-de-Acceso-en-el-Tenant.md) (aprobado por el CTO el 2026-12-01). Plan: [2026-12-01-adr120-permiso-autoridad-unica](../plans/2026-12-01-adr120-permiso-autoridad-unica.md).

Sustituye RF-ACC-04, RF-ACC-06, RF-ACC-10, las dos reglas de `baseRoleConstraint` de «Reglas de seguridad para Fase 01», la segunda viñeta de §4.3.1 y el carácter restrictivo de RF-ACC-15. El techo `@Roles` de RF-ACC-18 se retira por módulo según ADR-120 D7.

**Requerimientos**

| Id | Requerimiento | Ola | Prioridad |
| --- | --- | --- | --- |
| `RF-ACC-22` | El administrador asigna cualquier rol de empresa activo a cualquier usuario interno, sin importar su categoría base. Un rol de empresa nuevo no exige categoría; si la tiene, es informativa. Los usuarios externos (`SUBSCRIBER`, `PARTNER`, `INVESTOR`) siguen sin recibir roles de empresa, como en la Fase 01. Es más estricto que el mínimo de ADR-120 D2, que solo les excluye permisos de datos personales y de gobierno. | 0 | `MVP` |
| `RF-ACC-23` | Un único predicado compartido (`@iwana/shared`) decide si un rol de empresa cuenta para un usuario. Lo usan el cálculo de permisos efectivos, la asignación, el resumen, el alcance por sede, los avisos, la supervisión de órdenes, el bloqueo del último administrador y el portal. | 0 | `MVP` |
| `RF-ACC-24` | El catálogo agrega la disponibilidad `ADMIN_ONLY`. Esos permisos no se asignan a roles de empresa, solo los da el acceso completo de `ADMIN` y el cálculo de permisos los descarta para quien no es `ADMIN` antes de guardar en caché. Sus endpoints conservan `@Roles(UserRole.ADMIN)`. | 0 | `MVP` |
| `RF-ACC-25` | Solo un `ADMIN` escribe la categoría `ADMIN`, en el alta, la edición, el alta masiva y la importación UISP. Nadie cambia su propia categoría. Quitar `ADMIN` sigue la barrera E-01. El rol del actor se vuelve a comprobar al procesar el alta masiva y la importación. Los tokens de plataforma conservan lo que hoy admite cada endpoint (P-5). | 0 | `MVP` |
| `RF-ACC-26` | Al crear un usuario interno, el sistema le asigna la plantilla «Acceso estándar {Categoría}». Al cambiar su categoría, en la misma transacción y con auditoría, sustituye la plantilla anterior por la nueva, conserva los roles de empresa propios e invalida la caché de permisos del usuario. La invalidación va después del commit; si falla, se registra un aviso y se reintenta, sin deshacer el cambio, con el TTL de 60 s como tope. Se aplica también en el alta masiva y en la importación UISP. Los usuarios creados antes sin plantilla no se rellenan: el administrador se la asigna. Las categorías internas incluyen `WAREHOUSE` («Compras y almacén»), pedida por el dueño el 2026-12-28: su plantilla lleva siete claves de catálogo, inventario, compras y usuarios, sin `inventory.stock.adjust`, y no se importa desde UISP. | 0 | `MVP` |
| `RF-ACC-27` | Anti escalada: ninguna operación de un actor que no sea `ADMIN` deja a un usuario, incluido el propio actor, con permisos efectivos fuera de los del actor (ADR-120 D3.5). Cubre también las asignaciones y responsabilidades de sede que dan alcance: el actor no se las asigna a sí mismo ni concede un alcance que no tiene. | 0 | `MVP` |
| `RF-ACC-28` | El bloqueo del último administrador se calcula sobre usuarios activos con categoría `ADMIN`, sin depender de `baseRoleConstraint`. | 0 | `MVP` |
| `RF-ACC-29` | Cada permiso que expone datos personales lo declara en el catálogo, junto con su finalidad a nivel de producto. Un rol de empresa que contenga alguno exige una finalidad escrita por el administrador (entre 20 y 500 caracteres). | 0 | `MVP` |
| `RF-ACC-30` | Al crear, editar o asignar un rol de empresa, la auditoría registra, por cada usuario afectado, las claves de permiso efectivo que gana y las que pierde, también en la auditoría del tenant cuando el actor es de plataforma. | 0 | `MVP` |
| `RF-ACC-31` | Cada endpoint de tenant declara su audiencia: tenant y, si aplica, el conjunto exacto de roles de plataforma que hoy admite. Un guard la aplica con denegación por defecto. Todo endpoint de tenant declara `@Permissions`, salvo la lista blanca cerrada de ADR-120 D1. Mientras duren las olas, las rutas que aún no lo declaran forman la lista de pendientes de ADR-120 D7.1. Esa lista solo baja (línea base: 106 rutas, contadas en la ola 0 sobre `0d7f8708`; ADR-120 estimaba 104) y queda vacía al cerrar la ola 8. Una prueba de arquitectura lo verifica. | 0 | `MVP` |
| `RF-ACC-32` | Los datos personales del suscriptor se ven por grupo de campos con permiso propio (tabla siguiente), en toda superficie que los devuelva: ficha, 360, listado, búsqueda del portal, exportación y lo que incrustan órdenes y tickets. | 1 | `MVP` |
| `RF-ACC-33` | La búsqueda de suscriptores por cédula, teléfono o correo es un permiso propio. Responde solo id y nombre visible, y registra cada consulta, también las que no encuentran nada. | 1 | `MVP` |
| `RF-ACC-34` | Un umbral de lecturas de ficha (`RECORD_ACCESS`) por actor y por ventana de tiempo genera una alerta. No bloquea. | 1 | `MVP+` |
| `RF-ACC-35` | El menú y la búsqueda global del portal se derivan solo de los permisos efectivos. Se retiran a la vez que el techo del API de cada módulo, nunca antes. | 1-8 | `MVP` |

**Catálogo de gobierno (`ADMIN_ONLY`)**

| Clave | Motivo |
| --- | --- |
| `access.profiles.manage` | Crea y edita roles de empresa |
| `access.assignments.manage` | Asigna roles de empresa. Hoy se puede meter en un rol de empresa propio (`access-control.service.ts:940` solo bloquea `access.profiles.manage`) |
| `users.manage` | Alta, rol, estado, MFA, correo de acceso, clave, borrado y administrador principal (`users.controller.ts`, `users-bulk.controller.ts`). Hoy también se puede meter en un rol de empresa propio. Separar el alta de datos del gobierno queda para la ola 7 |
| `migration.users.import.manage` | La importación de usuarios de UISP crea usuarios con categoría, incluida `ADMIN`, y asigna roles de empresa (ola 2, SR2-08). Conserva `@Roles(UserRole.ADMIN)` |
| `migration.uisp_connection.manage` | Guarda la credencial de la API de UISP con la que se leen usuarios y clientes (ola 2, SR2-08). Conserva `@Roles(UserRole.ADMIN)` |
| `organization.assignments.manage` | Asigna supervisores y responsables de sede, y eso da alcance: la supervisión de órdenes depende de ello (`organization-operational-access.adapter.ts:66-86`) |

- **Importación de clientes (ola 2):** `migration.clients.import.manage` es `ASSIGNABLE` y sustituye, junto con las dos de arriba, a `migration.import.manage`, que queda inactiva. Escribe en CRM, facturación, soporte y órdenes de trabajo y complementa titulares existentes; revertir exige además `crm.subscribers.delete`. Riesgo aceptado por AI-EM-ARCH: el complemento añade facturas y pagos sin claves de facturación; por defecto solo ADMIN tiene la clave.
- **Siguen asignables:** `users.read`, `access.permissions.read` y `access.profiles.read`. La matriz ya los da a SUPPORT, HR y AUDITOR. La exportación de usuarios y sus campos de seguridad se separan en la ola 7.
- **Acceso completo de `ADMIN`:** son las claves `ASSIGNABLE` más las `ADMIN_ONLY`. Las plantillas solo llevan `ASSIGNABLE`.
- **Migración:** quita las claves `ADMIN_ONLY` de todos los roles de empresa, incluido «Administrador general», y guarda las filas quitadas para que el `down` las restaure.

**Permisos con datos personales en la ola 0**

Llevan la marca de dato personal y su finalidad de producto:
- CRM: `crm.subscribers.read`, `crm.subscribers.manage`, `crm.subscribers.document.read`, `crm.blocked_data.read`, `crm.expedientes.read` y `crm.expedientes.manage`;
- usuarios e importación: `users.read`, `users.manage` y `migration.import.manage`;
- `privacy.*`, `assurance.tickets.read`, `assurance.tickets.manage` y `billing.*`;
- operaciones y compras: `operations.execution_orders.*`, `wfm.schedule.read` e `inventory.purchasing.*`;
- por verificar: `network.provisioning.*`, `operations.tasks.*` y `crm.contracts.pending_signature.notify`.

AI-SR-FULL verifica cada clave contra sus endpoints y reporta como `[BLOQUEO]` las que no cuadren, sin decidirlas. El texto de cada finalidad *requiere verificación con fuente oficial o asesoría jurídica* (ADR-120 D5).

**Grupos de campos del suscriptor (ola 1)**

| Grupo | Permiso | Campos |
| --- | --- | --- |
| Identidad básica | El de la superficie (`crm.subscribers.read` o `crm.subscribers.list`) | `firstName`, `lastName`, `businessName`, `commercialName`, `documentType`, `legalRepresentative`, `externalId`, y en la 360 `expedienteSummary.fullName` |
| Documento | `crm.subscribers.document.read` (existe) | `documentNumber`, y `nit` y `nitVerificationDigit` de persona natural (`4ad431b7`) |
| Contacto | `crm.subscribers.contact.read` | `email`, `phone`, `whatsapp`, `altContactName`, `altContactPhone` |
| Dirección | `crm.subscribers.address.read` | `address`, `neighborhood`, `city`, `department`, `postalCode`, `latitude`, `longitude`, `coverageNodeId` |
| Datos complementarios | `crm.subscribers.personal.read` | `birthDate`, `stratum`, `tags`, `manualOverrideReason`, y en la 360 `commercialNotes` |
| Datos tributarios | `crm.subscribers.tax.read` | `taxRegime`, `vatResponsibility`, `rutResponsibilities`, `vatTreatment` |

- **Lectura dividida.** `crm.subscribers.read` queda para la ficha y la 360 por id. `crm.subscribers.list` cubre el listado y la búsqueda por texto. `crm.subscribers.lookup` cubre la búsqueda por identificador.
- **Grupo por superficie (P-3).** Contacto y dirección se dividen en una clave de ficha (`.read`) y otra de listado (`.list`). Así cada plantilla conserva exactamente lo que ve hoy en cada superficie.
- **Alcance.** La ficha, el contacto y la dirección se ofrecen también en alcance «asignados» (OT o visita activa del usuario), con el sufijo `_assigned`.
- **Escrituras.** `crm.subscribers.manage` se divide con la regla de ADR-120 D7.1. La división exacta la fija el plan de la ola 1 contra la foto congelada.
- **Prueba de cierre.** Una prueba falla si un campo personal de `SubscriberRecord` queda sin grupo.
- **Equivalencia.** La migración traduce `crm.subscribers.read` según los roles que hoy admite cada techo:
  - recibe `list`, `read` y `lookup`: ADMIN, SALES, SUPPORT, ACCOUNTANT;
  - recibe `list` y `lookup`: NOC, porque hoy no tiene ficha ni 360;
  - recibe solo `read`: TECHNICIAN, AUDITOR.

**Decisiones del CTO** (P-5 reconocida el 2026-12-01 y su cierre decidido el 2026-12-03; P-1 a P-4 decididas el 2026-12-02)

| # | Decisión | Recomendación | Bloquea |
| --- | --- | --- | --- |
| P-1 | Datos personales para `CONTRACTOR`, que actúa como encargado del tratamiento | **Decidido por el CTO (2026-12-02): sí.** El administrador puede dar a `CONTRACTOR` permisos de datos personales con un rol de empresa y su finalidad. Su plantilla estándar no los incluye por defecto. *Sigue pendiente la verificación con fuente oficial del contrato de transmisión con el encargado (Ley 1581)* | No |
| P-2 | Alcance de la ficha del técnico y del contratista | **Decidido por el CTO (2026-12-02): «asignados» por defecto.** La plantilla del técnico recibe `crm.subscribers.read_assigned`. Para un técnico avanzado, el administrador habilita «todos» (`crm.subscribers.read`) en su rol de empresa. Es una diferencia listada de la ola 1: reduce el acceso por defecto que tiene hoy el técnico | No |
| P-3 | Contacto y dirección: ficha frente a listado | **Decidido por el CTO (2026-12-02): claves por superficie.** `.read` para la ficha y `.list` para el listado. Conserva la equivalencia sin ampliar la exposición masiva | No |
| P-4 | Validez legal de la finalidad escrita por el tenant | **Decidido por el CTO (2026-12-02):** se mantiene el campo de texto libre (20 a 500 caracteres) y las finalidades de producto del catálogo, redactadas como descripción de uso y sin citar normas. No bloquea el estable con datos de prueba. Antes de producción con tenants reales, asesoría jurídica valida los textos del catálogo y la ayuda del campo | No en el estable; sí antes de producción |
| P-5 | Excepción a ADR-120 D3.2: los tokens de plataforma (`SYSTEM_ADMIN`) siguen pudiendo crear y promover a ADMIN y saltar E-01. Su auditoría hoy solo queda en plataforma | Reconocerla para las olas 0 a 6, con el delta de permisos también en la auditoría del tenant, y cerrarla en la ola 7 con una ruta propia de recuperación de plataforma | Reconocida por el CTO el 2026-12-01. **Cierre decidido por el usuario responsable (2026-12-03): opción A, «barreras + recuperación».** La plataforma conserva la lectura, y el alta y la edición de usuarios que no son `ADMIN`, con todas las barreras del tenant: D3.2, E-01, anti escalada, último `ADMIN` y principal. Lo de nivel `ADMIN` pasa a `POST /tenants/:id/admin-recovery`, con motivo obligatorio y auditoría en plataforma y en el tenant. Esa ruta absorbe `regenerate-admin-credentials`. Se ejecuta en la ola 7 ([encargo](../prompts/PROMPT-MOD00-PERMISO-UNICO-OLA7-v1.0.md) §D-7) |

**Criterios de aceptación**

1. Un ADMIN crea un rol de empresa sin categoría, con «Ver Suscriptores» y una finalidad, y lo asigna a un técnico y a un contador. Ambos reciben esos permisos dentro de lo que el techo del módulo admita mientras siga vigente.
2. Un rol de empresa con `users.manage`, `access.profiles.manage`, `access.assignments.manage`, `migration.users.import.manage`, `migration.uisp_connection.manage` u `organization.assignments.manage` se rechaza al crearlo o editarlo. Un usuario que no es ADMIN no recibe esas claves aunque una migración antigua las haya dejado en un perfil.
3. Un ADMIN no puede cambiar su propia categoría. Un actor que no es ADMIN no puede escribir la categoría `ADMIN` por ninguna ruta.
4. Al pasar de SUPPORT a NOC, el usuario pierde «Acceso estándar Soporte», recibe «Acceso estándar NOC», conserva sus roles de empresa propios y la auditoría registra el delta de claves.
5. Un usuario creado como TECHNICIAN tiene desde el alta los permisos de «Acceso estándar Técnico».
6. Un controlador de tenant sin audiencia declarada, o un handler sin `@Permissions` fuera de la lista blanca, hace fallar la prueba de arquitectura. Lo mismo ocurre si la lista de pendientes crece.
7. La foto congelada de acceso (ruta × categoría, campos y modos de búsqueda) solo cambia en las diferencias listadas en el plan de la ola.

### 4.4 Integracion con WFM

| ID            | Requerimiento                                                                                            | Prioridad |
| ------------- | -------------------------------------------------------------------------------------------------------- | --------- |
| RF-WFM-CFG-01 | WFM debe poder listar sedes organizacionales activas con capacidad `TECH_DISPATCH`.                      | MVP       |
| RF-WFM-CFG-02 | La migracion desde `WfmOperatingSite` a `OrganizationSite` debe ser aditiva y reversible.                | MVP       |
| RF-WFM-CFG-03 | WFM conserva reglas de ventana de despacho, overrides y Work Orders.                                     | MVP       |
| RF-WFM-CFG-04 | La UI de Operacion de campo debe moverse progresivamente a una seccion dedicada dentro de Configuracion. | MVP       |

---

## 5. Requerimientos no funcionales

| Categoria      | Requerimiento                                                                        |
| -------------- | ------------------------------------------------------------------------------------ |
| Seguridad      | JWT, TenantMiddleware, RBAC base y permisos granulares validados en backend.         |
| Multi-tenancy  | Tablas tenant-aware resueltas por `SET LOCAL search_path`; sin tenant hardcodeado.   |
| Auditoria      | Retencion segun politica vigente; oldValue/newValue sin secretos ni PII innecesaria. |
| Performance    | Listados de sedes y perfiles < 200 ms p95 con 200 registros por tenant.              |
| Mantenibilidad | Configuracion no debe importar internals de modulos consumidores.                    |
| UX             | Pantallas densas pero escaneables, con subrutas y estados claros.                    |
| Accesibilidad  | Cumplimiento WCAG AA en formularios, tablas, tabs y modales.                         |
| Testing        | Unit + HTTP para backend, Jest frontend para helpers, Playwright para flujos ADMIN.  |

---

## 6. Modelo conceptual

### 6.1 Entidades de Organizacion

| Entidad                              | Responsabilidad                                       |
| ------------------------------------ | ----------------------------------------------------- |
| `organization_sites`                 | Dato maestro de sede o ubicacion operativa del tenant |
| `organization_site_capabilities`     | Capacidades habilitadas por sede                      |
| `organization_site_business_hours`   | Horario institucional por sede y dia                  |
| `organization_site_assignments`      | Vinculo usuario-sede con vigencia y funcion local     |
| `organization_site_responsibilities` | Responsable por tipo de responsabilidad               |

### 6.2 Entidades de Acceso

| Entidad                      | Responsabilidad                            |
| ---------------------------- | ------------------------------------------ |
| `access_permission_catalog`  | Catalogo versionado de permisos por modulo |
| `access_profiles`            | Perfil configurable por tenant             |
| `access_profile_permissions` | Permisos habilitados en cada perfil        |
| `user_access_profiles`       | Asignacion de perfiles a usuarios          |

### 6.3 Separacion de conceptos

| Concepto                     | Owner                        |
| ---------------------------- | ---------------------------- |
| Cuenta autenticada           | Users/Auth                   |
| Rol base del sistema         | Shared/Auth/Users            |
| Rol de empresa configurable  | Configuracion/Access Control |
| Tercero empleado/contratista | Parties + RRHH futuro        |
| Sede organizacional          | Configuracion/Organizacion   |
| Nodo tecnico NMS             | NMS futuro                   |
| Nodo comercial/cobertura     | TenantModule legacy / MOD03  |
| Ventana de despacho tecnico  | WFM                          |
| Inventario fisico            | Inventory futuro             |
| Recaudo/caja                 | Billing futuro               |

---

## 7. UX objetivo

Configuracion debe evolucionar de tabs simples hacia una estructura de centro administrativo:

```text
/dashboard/settings
  /organization
    /company
    /sites
    /sites/[siteId]
    /hours
    /responsibilities
  /access
    /roles
    /assignments
    /permissions
  /branding
  /field-operations
  /commercial
  /billing
  /inventory
  /integrations
```

La ruta legacy `/dashboard/settings/security` puede mantenerse solo como redireccion controlada hacia `/dashboard/settings/access#politicas-de-autenticacion`; no se considera una seccion activa del shell federado.

MVP recomendado:

1. Mantener `/dashboard/settings` como entrada.
2. Crear seccion `Organizacion` con sedes y horarios institucionales.
3. Crear seccion `Usuarios y acceso` con perfiles configurables iniciales.
4. Reubicar visualmente WFM como `Operacion de campo`, aunque siga consumiendo endpoints WFM.
5. Mostrar modulos futuros como tarjetas de ruta futura, sin formularios falsos.

---

## 8. Criterios de aceptacion

1. El ADR-040 y este PRD quedan aprobados sin conflictos con ADR-030 ni ADR-037.
2. El fullstack puede ejecutar Fase 01 sin decidir nuevamente boundaries.
3. Un ADMIN puede crear una sede, asignarle capacidades y horario institucional.
4. Un ADMIN puede crear un perfil de acceso y asignarlo a un usuario.
5. Un usuario sin permiso de gestion no puede mutar sedes ni perfiles aunque manipule el frontend.
6. WFM puede consultar sedes de despacho por puerto sin leer tablas directamente.
7. La UI de Configuracion distingue owner de datos y no mezcla inventario, recaudo o Work Orders dentro de sedes.
8. Toda mutacion relevante queda auditada.

---

## 9. Riesgos y mitigaciones

| Riesgo                                        | Impacto | Mitigacion                                                    |
| --------------------------------------------- | ------- | ------------------------------------------------------------- |
| Configuracion se vuelve modulo dios           | Alto    | ADR-040 fija control plane federado y ownership distribuido   |
| Permisos dinamicos debilitan seguridad        | Alto    | Mantener `UserRole` base y permisos como refinamiento backend |
| Duplicidad temporal de sedes WFM/Organizacion | Medio   | Migracion aditiva con mapping y compatibilidad por fases      |
| UI de settings demasiado densa                | Medio   | Subrutas y managers dedicados por seccion                     |
| Modulos futuros piden campos no previstos     | Medio   | Capacidades extensibles y puertos por modulo                  |

---

## 10. Handoff

### 10.1 Roadmap de fases

| Fase    | Objetivo            | Resultado esperado                                                                                                |
| ------- | ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Fase 01 | Fundacion MOD00     | Organizacion/Sedes, perfiles de acceso, tablas tenant-aware, backend, portal y pruebas focalizadas                |
| Fase 02 | Integracion WFM     | WFM consume `OrganizationSiteReadPort`, mapea sedes legacy y evita nuevas sedes operativas duplicadas             |
| Fase 03 | Settings por modulo | Configuracion muestra secciones federadas para Commercial, WFM, Inventory, Billing y Reglas (Taxation + Commercial) sin poseer sus datos internos |
| Fase 04 | Gobierno avanzado   | Auditoria enriquecida, checklist de cambios sensibles, permisos granulares por pantalla y hardening operativo     |

Fase 01 es la unica autorizada para ejecucion inmediata. Las fases posteriores requieren validacion de alcance antes de tocar codigo.

Nota v1.7 (2026-08-28): el alcance de la Fase 04 en permisos granulares por pantalla queda definido y extendido por el addendum §4.3.4 y por ADR-083 (aprobado por el CTO el 2026-08-28): docs/adrs/ADR-083-Convergencia-RBAC-Granular-Modulos-Operativos.md.

Nota v1.8 (2026-12-01): ADR-120 hace del permiso la única autoridad de acceso dentro del tenant. Requerimientos en §4.3.5; ejecución en olas en `docs/plans/2026-12-01-adr120-permiso-autoridad-unica.md`.

Para aprobacion CTO:

- Revisar ADR-040.
- Validar que MOD00 puede introducir Organizacion/Sedes y Access Profiles como capacidades transversales administradas desde Configuracion.
- Confirmar que WFM migrara sedes de forma aditiva.

Para ejecucion fullstack:

- Usar HLD MOD00 v1.0 como arquitectura tecnica.
- Usar plan `docs/plans/2026-05-19-mod00-configuracion-control-plane.md`.
- Usar prompt `docs/prompts/PROMPT-MOD00-CONFIGURACION-FASE-01-v1.0.md`.
- Usar checklist `docs/quality/CHECKLIST-MOD00-CONFIGURACION-FASE-01-v1.0.md` como gate de calidad.

Artefactos operativos por fase posterior:

| Fase    | Plan                                                                      | Prompt                                                    | Checklist                                                    |
| ------- | ------------------------------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------ |
| Fase 02 | `docs/plans/2026-05-19-mod00-configuracion-fase-02-wfm-integration.md`    | `docs/prompts/PROMPT-MOD00-CONFIGURACION-FASE-02-v1.0.md` | `docs/quality/CHECKLIST-MOD00-CONFIGURACION-FASE-02-v1.0.md` |
| Fase 03 | `docs/plans/2026-05-19-mod00-configuracion-fase-03-settings-federados.md` | `docs/prompts/PROMPT-MOD00-CONFIGURACION-FASE-03-v1.0.md` | `docs/quality/CHECKLIST-MOD00-CONFIGURACION-FASE-03-v1.0.md` |
| Fase 04 | `docs/plans/2026-05-19-mod00-configuracion-fase-04-gobierno-avanzado.md`  | `docs/prompts/PROMPT-MOD00-CONFIGURACION-FASE-04-v1.0.md` | `docs/quality/CHECKLIST-MOD00-CONFIGURACION-FASE-04-v1.0.md` |
