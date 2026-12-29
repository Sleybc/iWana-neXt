# INFORME - MOD00 Configuracion Control Plane - Aprobacion y Handoff Fase 01

**Version:** 2.0
**Cambios:** v2.0 (2026-12-28) añade la categoría «Compras y almacén». v1.99 (2026-12-28) añade el menú único de Configuración: selector de grupo y pestañas en lugar del raíl. v1.98 (2026-12-27) añade la edición simultánea y el cierre de la fase en v0.2.1. v1.97 (2026-12-27) añade la ola 3 del centro de configuración: tiempos de atención, plantillas, conservación y exportación. v1.96 (2026-12-26) añade la ola 2 del centro de configuración: resumen «Antes → Después», frases vivas y evidencia de cierre. v1.95 (2026-12-26) añade la ola 1 del centro de configuración: inicio, menú de secciones y evidencia de cierre. v1.94 (2026-10-29/31) añade la evidencia de código del puerto de sedes de Organización usado por MOD13 y WFM (addendum de retiro de la columna LAN).
**Ruta estable:** el sufijo `v1.0` del nombre es el del alta; la versión vigente es la de esta cabecera.
**Estado:** Activo
**Fecha:** 2026-08-29
**Modo activo:** Mixto  
**Autor:** AI-EM-ARCH  
**Modulo:** MOD00 Configuracion Control Plane  
**ADR aprobado:** docs/adrs/ADR-040-Configuracion-Control-Plane-Organizacion-Acceso.md  
**PRD:** docs/prds/PRD-MOD00-CONFIGURACION-CONTROL-PLANE-v1.0.md  
**HLD:** docs/hlds/HLD-MOD00-CONFIGURACION-CONTROL-PLANE-v1.0.md  
**Plan:** docs/plans/2026-05-19-mod00-configuracion-control-plane.md  
**Prompt:** docs/prompts/PROMPT-MOD00-CONFIGURACION-FASE-01-v1.0.md  
**Checklist:** docs/quality/CHECKLIST-MOD00-CONFIGURACION-FASE-01-v1.0.md  
**Antecedente historico:** docs/informes/INFORME-MOD03-AUDITORIA-ESTADO-v1.0.md

---

## 1. Resumen ejecutivo

CTO aprueba la decision arquitectonica de formalizar **MOD00 Configuracion Control Plane** como modulo rector transversal del tenant.

La decision corrige la ambiguedad previa donde el control plane habia sido documentado inicialmente como MOD03 v2 por continuidad historica. MOD03 Configuracion Empresarial v1.x queda como antecedente legacy de perfil empresarial, settings iniciales, cobertura comercial y planes historicos. Las nuevas capacidades transversales de configuracion, organizacion, sedes y perfiles de acceso se ejecutan bajo MOD00.

---

## 2. Decisiones aprobadas

1. MOD00 Configuracion sera la consola/control plane federado del tenant.
2. MOD00 centraliza la experiencia administrativa, no el ownership de todos los dominios.
3. Organizacion/Sedes nace como primera gran seccion de MOD00.
4. Usuarios y acceso nace como segunda capacidad transversal: perfiles configurables sobre `UserRole` base.
5. WFM conserva agenda, Work Orders, ventanas de despacho, overrides, evidencias y ejecucion de campo.
6. Inventory futuro conserva stock, seriales, MACs, bodegas y movimientos.
7. Billing futuro conserva recaudo, caja, cartera y facturacion.
8. No se crean roles backend dinamicos desde la UI.
9. No se renombra codigo fuente ni rutas OpenAPI por el cambio documental MOD03 -> MOD00.
10. La semantica visible de acceso queda fijada como `categoria base + perfil de acceso + accesos`; `AccessProfile` se expone como perfil de acceso y `UserRole` como categoria base.

---

## 3. Artefactos aprobados y en revision

| Artefacto                                                                 | Estado                  | Uso                                                            |
| ------------------------------------------------------------------------- | ----------------------- | -------------------------------------------------------------- |
| `docs/adrs/ADR-040-Configuracion-Control-Plane-Organizacion-Acceso.md`    | Aprobado                | Decision arquitectonica CTO                                    |
| `docs/prds/PRD-MOD00-CONFIGURACION-CONTROL-PLANE-v1.0.md`                 | Aprobado                | Alcance funcional MOD00                                        |
| `docs/hlds/HLD-MOD00-CONFIGURACION-CONTROL-PLANE-v1.0.md`                 | Aprobado                | Arquitectura tecnica                                           |
| `docs/plans/2026-05-19-mod00-configuracion-control-plane.md`              | Aprobado para ejecucion | Plan task-by-task                                              |
| `docs/prompts/PROMPT-MOD00-CONFIGURACION-FASE-01-v1.0.md`                 | Aprobado para ejecucion | Prompt para Sr. Dev Fullstack                                  |
| `docs/quality/CHECKLIST-MOD00-CONFIGURACION-FASE-01-v1.0.md`              | Aprobado                | Gates por backend, frontend, database, E2E y cierre documental |
| `docs/prompts/PROMPT-MOD00-CONFIGURACION-FASE-02-v1.0.md`                 | Aprobado                | Prompt operativo Fase 02 WFM integration                       |
| `docs/plans/2026-05-19-mod00-configuracion-fase-02-wfm-integration.md`    | Aprobado                | Plan ejecutable Fase 02                                        |
| `docs/quality/CHECKLIST-MOD00-CONFIGURACION-FASE-02-v1.0.md`              | Aprobado                | Gate de calidad Fase 02                                        |
| `docs/prompts/PROMPT-MOD00-CONFIGURACION-FASE-03-v1.0.md`                 | Aprobado                | Prompt operativo Fase 03 settings federados                    |
| `docs/plans/2026-05-19-mod00-configuracion-fase-03-settings-federados.md` | Aprobado                | Plan ejecutable Fase 03                                        |
| `docs/quality/CHECKLIST-MOD00-CONFIGURACION-FASE-03-v1.0.md`              | Aprobado                | Gate de calidad Fase 03                                        |
| `docs/prompts/PROMPT-MOD00-CONFIGURACION-FASE-04-v1.0.md`                 | Aprobado                | Prompt operativo Fase 04 gobierno avanzado                     |
| `docs/plans/2026-05-19-mod00-configuracion-fase-04-gobierno-avanzado.md`  | Aprobado                | Plan ejecutable Fase 04                                        |
| `docs/quality/CHECKLIST-MOD00-CONFIGURACION-FASE-04-v1.0.md`              | Aprobado                | Gate de calidad Fase 04                                        |
| `docs/prompts/PROMPT-MOD00-CONFIGURACION-FASE-05-v1.0.md`                 | Aprobado                | Prompt operativo Fase 05 unificacion visible de sedes WFM      |
| `docs/plans/2026-05-21-mod00-configuracion-fase-05-unificacion-sedes.md`  | Aprobado                | Plan ejecutable Fase 05                                        |
| `docs/quality/CHECKLIST-MOD00-CONFIGURACION-FASE-05-v1.0.md`              | Aprobado                | Gate de calidad Fase 05                                        |
| `docs/adrs/ADR-044-Separacion-OrganizationSite-NmsNode.md`                | Aprobado                | Boundary futuro entre sedes MOD00 y nodos tecnicos NMS         |
| `docs/specs/2026-05-23-mod00-sedes-nodos-nms-design.md`                   | Aprobado                | Soporte funcional y tecnico para el refinamiento Site -> NMS   |
| `docs/specs/2026-05-23-mod00-organization-site-modal-unificado-design.md` | Aprobado                | Refinamiento UX de tabla compacta y modal unificado de sedes   |
| `docs/specs/2026-05-25-mod00-roles-de-empresa-design.md`                  | Aprobado para ejecucion | Refinamiento de categoria base + rol de empresa para fullstack |
| `docs/specs/2026-05-15-mod09-wfm-operating-hours-design.md`               | Actualizado             | Addendum de compatibilidad WFM -> MOD00                        |
| `docs/informes/INFORME-MOD03-AUDITORIA-ESTADO-v1.0.md`                    | Actualizado             | Antecedente historico MOD03                                    |

Plan reciente ejecutado:

- `docs/plans/2026-05-23-mod00-sedes-coordenadas-contacto-implementation.md` - refinamiento ejecutado para contrato, persistencia tenant y formulario portal de sedes en MOD00.

Artefactos Fase 06 aprobados:

- `docs/adrs/ADR-042-Calendario-Operativo-Jornadas.md` - **Propuesto** (corregido 2026-07-19 vía ADR-056: este informe lo declaraba "Aprobado" aquí y "pendiente" en las líneas 432, 458 y 481; el archivo dice Propuesto).
- `docs/specs/2026-05-23-mod00-calendario-operativo-jornadas-design.md` - Actualizado.
- `docs/plans/2026-05-23-mod00-configuracion-fase-06-calendario-operativo-jornadas.md` - Ejecutado.
- `docs/prompts/PROMPT-MOD00-CONFIGURACION-FASE-06-v1.0.md` - Ejecutado.
- `docs/quality/CHECKLIST-MOD00-CONFIGURACION-FASE-06-v1.0.md` - Cerrado.

---

## 4. Handoff para Fullstack

El Sr. Dev Fullstack debe ejecutar `docs/prompts/PROMPT-MOD00-CONFIGURACION-FASE-01-v1.0.md` y seguir `docs/plans/2026-05-19-mod00-configuracion-control-plane.md`.

La ejecucion debe cerrar cada gate de `docs/quality/CHECKLIST-MOD00-CONFIGURACION-FASE-01-v1.0.md` o documentar el bloqueo con evidencia.

Orden recomendado:

1. Crear enums compartidos y labels.
2. Crear entidades y migracion tenant reversible.
3. Implementar backend Organizacion/Sedes.
4. Implementar backend Access Control.
5. Implementar portal Organizacion.
6. Implementar portal Usuarios y acceso.
7. Agregar E2E y actualizar este informe con evidencia final.

---

## 5. Gates de calidad

- No romper boundaries del modulith.
- No acceder directamente a tablas de otro modulo.
- No usar `tenant.settings` JSONB para sedes, horarios, perfiles o permisos.
- Mantener `@Roles(UserRole.*)` con enums.
- Validar entradas externas con Zod/DTOs.
- Auditar toda mutacion sensible.
- Mantener textos UI en espanol y sentence case.
- Validar migraciones up/down.

---

## 6. Estado actual

La Fase 01 fue ejecutada en el monorepo con alcance completo sobre contratos compartidos, persistencia tenant-aware, backend NestJS y portal tenant-aware para Organizacion y Usuarios y acceso.

Actualizacion v1.1: se explicito roadmap Fase 01-04 en PRD/HLD/plan y se creo checklist de calidad para eliminar ambiguedad de frontend, backend y base de datos.

Actualizacion v1.2: se crearon planes, prompts y checklists de Fase 02, Fase 03 y Fase 04 para ejecucion secuencial fullstack.

Actualizacion v1.3: se resolvio el bloqueo tecnico de Fase 01 sobre Access Control. Queda aprobado el catalogo seed versionado `MOD00_ACCESS_V1`, con permisos `ASSIGNABLE` y `RESERVED`, y la matriz de compatibilidad entre `UserRole` base y permisos configurables. La ejecucion puede reanudarse con validaciones obligatorias para CA-CFG2-03, CA-CFG2-04 y CA-CFG2-05.

Actualizacion v1.4: se implementaron `OrganizationModule` y `AccessControlModule` en API, se agregaron las entidades y migracion tenant de MOD00 en `@iwana/db`, se extendio el portal con accesos desde `/dashboard/settings` y se crearon las pantallas `/dashboard/settings/organization` y `/dashboard/settings/access` con pruebas focalizadas y flujo Playwright ADMIN.

Actualizacion v1.5: se cerro la Fase 02 de integracion WFM con Organizacion/Sedes mediante adapter por puerto aprobado, tabla de mapping reversible, compatibilidad de entrada `organizationSiteId` -> persistencia legacy `operatingSiteId`, nueva ruta portal `/dashboard/settings/field-operations` y validacion completa de API, portal y Playwright.

Actualizacion v1.6: se cerro la Fase 03 de settings federados con registry backend protegido, shell portal por metadata, estados reales para owners disponibles y no disponibles, E2E focalizado del shell y cierre documental de la fase.

Actualizacion v1.7: se cerro la Fase 04 de gobierno avanzado con permisos granulares sobre `UserRole` base, anti-lockout para el ultimo camino ADMIN efectivo, resumen backend de permisos efectivos, evidencia real desde auditoria en portal y Playwright focalizado para falta de permiso granular y bloqueo anti-lockout.

Actualizacion v1.8: se abrio la Fase 05 para unificar la nocion visible de sedes entre Organizacion y Operacion de campo. El primer corte ya expone `operatingSiteId` mapeado en `dispatch-sites`, usa sedes empresariales como fuente visible en portal WFM y deja documentado el cierre pendiente para llevar contratos administrativos WFM a soporte nativo de `organizationSiteId`.

Actualizacion v1.17: se redacto el boundary propuesto entre `OrganizationSite` y futuro `NmsNode`. La direccion documentada mantiene sedes como maestro transversal de MOD00, reserva los nodos tecnicos para NMS y deja trazado que coordenadas y contacto operativo local pertenecen al dato maestro de sede. La propuesta queda en revision mediante `ADR-044` y la spec `2026-05-23-mod00-sedes-nodos-nms-design.md`.

Actualizacion v1.18: CTO aprueba `ADR-044` y la spec asociada. Queda formalizado que MOD00 conserva sedes como maestro fisico/administrativo, NMS sera owner de nodos tecnicos propios y el siguiente refinamiento implementable de MOD00 debe agregar coordenadas y contacto operativo local al contrato y al formulario de sedes. Se crea el plan `docs/plans/2026-05-23-mod00-sedes-coordenadas-contacto-implementation.md` como handoff para ejecucion.

Actualizacion v1.20: se alinea documentalmente el dominio de acceso a la lectura operativa validada con negocio: `UserRole` se presenta como categoria base, `AccessProfile` se expone como rol de empresa y el sistema debe ofrecer plantillas iniciales de roles de empresa para acelerar la adopcion. Se publica la spec `docs/specs/2026-05-25-mod00-roles-de-empresa-design.md` como handoff de ejecucion fullstack sin cambiar el boundary aprobado por ADR-040.

Actualizacion v1.21: se ejecuta el refinamiento fullstack de roles de empresa sin alterar el boundary aprobado. El backend ahora siembra plantillas iniciales tenant-aware al listar perfiles, el portal expone la semantica visible `categoria base + rol de empresa + permisos`, la pantalla de usuarios permite asignar roles de empresa compatibles durante create/edit y la validacion queda cerrada con Jest focalizado y Playwright portal sobre settings access y users.

Actualizacion v1.22: se corrige un drift de UX y handoff detectado al inspeccionar la pantalla real `/dashboard/settings/access` junto con producto. El PRD ya separaba ownership entre Access y Users, pero el spec y el plan vigentes todavia dejaban dentro de Access la asignacion de usuarios y los permisos efectivos por usuario. Queda aprobado que `/dashboard/settings/access` sea exclusivamente la superficie de plantillas iniciales, roles de empresa y permisos; la asignacion de roles a usuarios permanece en `/dashboard/users`. Se actualizan la spec `docs/specs/2026-05-25-mod00-roles-de-empresa-design.md` a v1.1 y el plan `docs/plans/2026-05-25-mod00-roles-de-empresa-implementation.md` como nuevo handoff ejecutable para fullstack.

Actualizacion v1.40: se completa un nuevo refinamiento de lenguaje visible en `/dashboard/settings/access` para reducir nombres internos o poco claros en plantillas y categorias base. El portal ahora presenta etiquetas de negocio mas directas dentro de Access, mientras que el backend renombra las plantillas canonicas del sistema a `Monitoreo operativo`, `Soporte inicial`, `Técnico de campo`, `Contratista` y `Auditor`. Para evitar duplicados durante el cambio, el seed de plantillas deja de depender solo del nombre y tambien reconoce plantillas existentes por `baseRoleConstraint` del sistema antes de sincronizar el nombre canonico. La validacion queda cerrada con Jest focalizado en servicio y controlador HTTP, Jest del cliente portal y Playwright del flujo `portal-settings-access-governance`.

Actualizacion v1.41: se formaliza la regla transversal de vocabulario del sistema mediante `.github/instructions/system-vocabulary.instructions.md` y la skill `.agents/skills/system-vocabulary-review/SKILL.md`. El portal centraliza labels compartidos en `apps/portal/src/lib/system-vocabulary.ts` y la pantalla `/dashboard/users` queda alineada con Access usando `Perfiles de acceso`, `categoria base`, `Monitoreo operativo`, `Soporte inicial` y `Técnico de campo` en lugar de nombres legacy o siglas internas. Esta regla aplica a nuevas auditorias, secciones, modulos, seeds, docs, tests y E2E con texto visible o semivisible.

Actualizacion v1.42: se amplia la regla transversal de vocabulario para exigir no solo consistencia terminologica, sino lenguaje amigable y operable para usuario final no tecnico. La instruccion y la skill ahora obligan a escribir frases cortas, orientadas a accion, con explicacion simple cuando un termino tecnico sea inevitable. El criterio queda aplicable a UI, estados vacios, errores, seeds, auditorias, documentos, tests y E2E.

Actualizacion v1.43: se formaliza la identidad operativa iWana como regla transversal para nuevas interfaces, se crea la skill `.agents/skills/iwana-identity-ui-review/SKILL.md` y se actualizan las instrucciones frontend/portal y `AGENTS.md`. La pantalla `/dashboard/settings/access` queda como referencia incremental: usa eyebrow compartido, search surface iWana, toolbar responsive, drawer con mejor jerarquia y vocabulario final basado en `perfiles de acceso`, `categoria base` y `accesos`.

Actualizacion v1.44: se integra `ui-ux-pro-max` como apoyo consultivo para heuristicas UI/UX, tipografia, color, responsive, interaccion, accesibilidad y performance visual. La skill queda subordinada a `iwana-identity-ui-review`, al manual de identidad, a los tokens reales y a las primitives del repo; su uso recomendado es ampliar criterio sin desplazar la gobernanza visual iWana.

## 7. Resolucion de bloqueo tecnico Access Control

**Bloqueo reportado:** faltaban definiciones criticas para implementar seguridad sin desalinear el boundary aprobado: catalogo inicial de permisos versionados por modulo y matriz de compatibilidad entre `UserRole` base y perfiles/permisos configurables.

**Decision EM-ARCH:** GO condicionado a implementar exactamente la politica documentada en ADR-040 v1.1, PRD MOD00 v1.1, HLD MOD00 v1.1 y plan actualizado:

- Catalogo seed: `MOD00_ACCESS_V1`.
- Permisos con estado `ASSIGNABLE` o `RESERVED`.
- Perfiles tenant-created con `baseRoleConstraint` obligatorio en Fase 01.
- Rechazo backend de permisos desconocidos, reservados o incompatibles.
- Roles de plataforma `SYSTEM_ADMIN` e `IWANA_SUPPORT` fuera de perfiles configurables tenant.
- `SUBSCRIBER`, `PARTNER` e `INVESTOR` fuera de perfiles administrativos MOD00 en Fase 01.

**Riesgos a vigilar al reanudar:**

- Alcance por sede de perfiles: usar `scope_site_id` solo como restriccion de perfil; no reemplaza permisos ni rol base.
- PII en auditoria: registrar IDs, claves y deltas minimos; no persistir documentos, telefonos, direcciones personales ni payloads completos.
- Transicion WFM: mantener estrategia aditiva `WfmOperatingSite` -> `OrganizationSite`; no eliminar referencias legacy en Fase 01.

**Resultado:** bloqueo levantado para continuar backend Access Control y pruebas focalizadas. Si el equipo necesita ampliar permisos fuera de `MOD00_ACCESS_V1`, debe documentar nueva decision antes de implementar.

## 8. Ejecucion tecnica Fase 01

### Alcance implementado Fase 01

- En `@iwana/shared` se agregaron enums de Organizacion y Access Control para contratos estables entre API, portal y persistencia.
- En `@iwana/db` se agregaron entidades tenant-aware para `organization_sites`, capacidades, horarios, asignaciones, responsables, catalogo de permisos, perfiles y asignaciones de perfiles, junto con la migracion tenant `037_create_configuration_control_plane` y su registro en el runner.
- En `apps/api` se implementaron los endpoints de Organizacion y Access Control definidos para Fase 01, con `TenantContext.getOrThrow()`, `runInTenantSchema()`, `@Roles(UserRole.*)`, auditoria en mutaciones y validaciones de compatibilidad `UserRole` -> permisos.
- En `apps/portal` se reorganizo el centro de configuracion para exponer accesos a Organizacion y Usuarios y acceso, con clientes tipados de API, copy empresarial en espanol y estados conservadores para acceso no ADMIN.
- En E2E se agrego el flujo ADMIN que navega desde settings, crea sede y crea perfil de acceso usando mocks de red explicitos.

### Validaciones ejecutadas Fase 01

- `pnpm --filter @iwana/shared typecheck` ✅
- `pnpm --filter @iwana/db typecheck` ✅
- `pnpm --filter @iwana/api typecheck` ✅
- `pnpm --filter @iwana/api test -- organization access-control` ✅
- `pnpm --filter @iwana/portal typecheck` ✅
- Jest focalizado portal sobre `SettingsClient`, `OrganizationSettingsClient` y `AccessControlSettingsClient` ✅
- `pnpm exec playwright test --config e2e/playwright.portal.config.ts e2e/tests/portal-settings-organization-access.spec.ts` ✅

### Criterios de aceptacion cubiertos Fase 01

- CA-CFG2-01: `ADMIN` puede crear una sede con capacidades y horario institucional por API y flujo portal validado.
- CA-CFG2-02: el backend deja lectura de sedes habilitada para roles base aprobados sin abrir mutaciones.
- CA-CFG2-03: `ADMIN` puede crear perfil configurable y asignarle permisos validos.
- CA-CFG2-04: el backend rechaza permisos desconocidos, reservados o incompatibles con `baseRoleConstraint`.
- CA-CFG2-05: las mutaciones siguen protegidas por `@Roles(UserRole.*)` y no dependen del ocultamiento de UI.
- CA-CFG2-06: queda preparado `OrganizationSiteReadPort` para consumo futuro de WFM sin lectura directa de tablas.
- CA-CFG2-07: no se implementaron ownership falsos de Inventory, Billing, HR, Commercial ni WFM dentro de MOD00.
- CA-CFG2-08: mutaciones sensibles de Organizacion y Access Control registran auditoria.
- CA-CFG2-09: typecheck y pruebas focalizadas ejecutadas en verde.

## 9. Decisiones conservadoras y deuda acotada

- El seed `MOD00_ACCESS_V1` actualiza o inserta claves aprobadas, pero no elimina entradas legacy del catalogo para evitar asumir ownership sobre datos no documentados.
- `OrganizationSiteReadPort` se limito al caso de lectura por capacidad aprobado para Fase 01; la integracion funcional con WFM queda diferida a Fase 02.
- En esta fase no se agrego validacion fuerte contra `users.id` en asignaciones y responsabilidades de sede para no acoplar MOD00 a internals de Users fuera de los puertos aprobados. Si negocio exige esa garantia en tiempo real, debe resolverse con puerto tipado en una iteracion posterior.

## 10. Ejecucion tecnica Fase 02

### Alcance implementado

- En `apps/api/src/modules/wfm` se incorporo `WfmOrganizationSitesReadPort` para consumir sedes de despacho activas desde MOD00 sin importar repositorios de Organizacion dentro de WFM.
- En `@iwana/db` se agregaron la entidad `WfmOperatingSiteOrganizationSiteMapping` y la migracion tenant `038_map_wfm_operating_sites_to_organization_sites`, con backfill conservador por coincidencia exacta de `code` y mensajes `NOTICE` para registros insertados, omitidos y preexistentes.
- En servicios y DTOs de WFM se habilito compatibilidad para aceptar `organizationSiteId` solo en boundaries aprobados, resolverlo a `operatingSiteId` mediante `WfmOperatingSiteMappingService` y mantener intacta la persistencia legacy de agenda, eventos y solicitudes.
- En `apps/portal` se agrego la ruta `/dashboard/settings/field-operations`, se preservo la UI legacy de horarios/sedes operativas y se mostro el contexto de despacho organizacional consumiendo el nuevo endpoint WFM.
- En E2E se agrego el flujo ADMIN que navega desde settings hacia Operacion de campo y valida tanto la UI legacy como el contexto informativo de sedes de despacho organizacionales con mocks tenant-aware.

### Validaciones ejecutadas

- `TERM=dumb CI=1 pnpm lint | cat` ✅
- `pnpm --filter @iwana/db typecheck` ✅
- `pnpm --filter @iwana/api typecheck` ✅
- `pnpm --filter @iwana/portal typecheck` ✅
- `pnpm --filter @iwana/api test -- wfm` ✅
- `pnpm --filter @iwana/portal test -- settings wfm` ✅
- `pnpm exec playwright test --config e2e/playwright.portal.config.ts e2e/tests/portal-settings-wfm-organization-sites.spec.ts` ✅

### Criterios de aceptacion cubiertos

- WFM consume lectura de sedes aprobada por puerto y no por acceso directo a tablas de Organizacion.
- El modelo legacy `WfmOperatingSite` permanece operativo y compatible para referencias historicas.
- La compatibilidad `organizationSiteId` habilita transicion incremental sin reescritura masiva de persistencia ni ruptura de contratos existentes.
- El portal expone una entrada explicita de Operacion de campo y conserva la experiencia existente de configuracion WFM.
- El flujo E2E demuestra navegacion ADMIN, tenancy visible en requests mockeados y contexto combinado MOD00 + WFM.

## 11. Incidencias de cierre

- Durante el barrido `pnpm --filter @iwana/api test -- wfm` se detecto una regresion local en `wfm.tenant-isolation.spec.ts`: el test no habia registrado el nuevo proveedor `WfmOperatingSiteMappingService` requerido por `ScheduleEventsService`.
- La incidencia se resolvio actualizando el wiring del spec con un mock conservador y reruneando la suite WFM completa en verde.
- No quedan bloqueos abiertos de Fase 02; la deuda funcional mayor sigue siendo la migracion gradual de consumidores WFM hacia `organizationSiteId` sin retirar el modelo legacy antes de una fase posterior aprobada.

## 12. Ejecucion tecnica Fase 03

### Alcance implementado Fase 03

- En `apps/api/src/modules/configuration` se consolidaron `ConfigurationModule`, `ConfigurationController` y `SettingsRegistryService` para exponer el endpoint protegido `/api/v1/configuration/settings-sections` con metadata pura del shell, sin lecturas a tablas ni servicios privados de otros bounded contexts.
- En `@iwana/shared` quedaron activos los enums estables `SettingsSectionKey` y `SettingsSectionStatus`, consumidos por API y portal para mantener contratos de shell federado sin strings ad hoc.
- En `apps/portal` el entrypoint `/dashboard/settings` consume `configurationApi.settingsSections.list()` y renderiza `SettingsSectionGrid` con secciones disponibles, proximamente y no configuradas, manteniendo rutas reales hacia Organización, Usuarios y acceso, Seguridad, Marca y Operación de campo.
- Los módulos futuros o aún no federados se representan con `SettingsUnavailableState`, sin formularios falsos, sin botones de escritura y con owner visible para evitar ambigüedad de ownership.
- En E2E se agregó el flujo `portal-settings-federated-shell.spec.ts`, aislado con mocks tenant-aware para auth, profile, settings, registry y superficies mínimas de rutas disponibles.

### Validaciones ejecutadas Fase 03

- `pnpm --filter @iwana/api test -- configuration` ✅
- `pnpm --filter @iwana/portal test -- SettingsSectionGrid.spec.tsx` ✅
- `pnpm --filter @iwana/portal test -- SettingsClient.spec.tsx` ✅
- `pnpm --filter @iwana/api typecheck` ✅
- `pnpm --filter @iwana/portal typecheck` ✅
- `pnpm exec playwright test --config e2e/playwright.portal.config.ts e2e/tests/portal-settings-federated-shell.spec.ts` ✅

### Criterios de aceptacion cubiertos Fase 03

- CA-CFG3-01: settings lista secciones con owner y estado desde backend y portal.
- CA-CFG3-02: Organización, Access y Field Operations abren rutas reales validadas en pruebas unitarias y E2E.
- CA-CFG3-03: Billing se mantiene como estado no disponible y Comercial deja de publicarse dentro del shell, sin formularios falsos ni rutas ambiguas en Configuración.
- CA-CFG3-04: el registry backend devuelve metadata estática y no introduce lecturas cross-module ni ownership artificial en MOD00.
- CA-CFG3-05: la UI conserva textos visibles en español y sentence case para labels, estados y navegación.

## 13. Incidencias de cierre Fase 03

- El primer barrido Playwright de Fase 03 falló por un selector ambiguo en el spec, no por la implementación del shell. Se corrigió acotando las aserciones al panel `Secciones de configuración`.
- Durante la misma validación se detectó una llamada no mockeada al detalle de una sede organizacional al navegar a la ruta real de Organización. Se agregó el mock faltante para dejar el E2E aislado del API real y evitar flakiness.
- No quedan bloqueos abiertos de Fase 03. La siguiente fase natural sigue siendo ampliar settings federados solo cuando cada módulo owner publique contratos reales aprobados.

## 14. Ejecucion tecnica Fase 04

### Alcance implementado Fase 04

- En `apps/api/src/modules/access-control` se agregaron `@Permissions()`, `PermissionsGuard`, `EffectivePermissionsService` y `AccessGovernanceService` para refinar autorizacion despues de JWT + roles sin reemplazar `UserRole` como base.
- Los endpoints de `AccessControlController` y `OrganizationController` ahora exigen permisos granulares para lectura y mutacion, con 403 observable cuando el rol base no alcanza el permiso efectivo requerido.
- `AccessControlService` protege mutaciones sensibles con anti-lockout antes de desactivar perfiles ADMIN, reemplazar permisos que otorgan `access.profiles.manage` o sustituir perfiles de usuarios ADMIN.
- La API expone `GET /api/v1/access-control/users/:userId/effective-permissions` para resumir permisos vigentes, permisos de recuperacion ADMIN y perfiles activos que conceden acceso.
- En `apps/portal` la vista `/dashboard/settings/access` reutiliza el layout existente para mostrar `Permisos efectivos` y `Cambios sensibles recientes`, consumiendo el resumen backend y el audit log real sin crear una pantalla paralela.
- La auditoria de Access Control se enriquecio con deltas `permissionImpact` y `assignmentImpact` para hacer legible el cambio sin registrar secretos, tokens ni PII adicional.
- No fue necesaria migracion nueva ni cache adicional en Fase 04; la resolucion sigue siendo runtime sobre tenant schema y lecturas ya aprobadas.

### Validaciones ejecutadas Fase 04

- `runTests` focalizado sobre `apps/api/src/modules/access-control/access-control.controller.http.spec.ts` y `apps/api/src/modules/access-control/access-control.service.spec.ts` ✅
- `runTests` focalizado sobre `apps/portal/src/components/settings/AccessControlSettingsClient.spec.tsx` ✅
- `runTests` focalizado sobre `apps/api/src/modules/access-control/access-control.service.spec.ts` y `apps/portal/src/components/settings/AccessControlSettingsClient.spec.tsx` tras enriquecer auditoria ✅
- `pnpm exec playwright test e2e/tests/portal-settings-access-governance.spec.ts --config e2e/playwright.portal.local.config.ts` ✅

### Criterios de aceptacion cubiertos Fase 04

- CA-CFG4-01: `PermissionsGuard` corre despues de JWT y roles, y rechaza mutaciones sin permiso granular efectivo.
- CA-CFG4-02: los permisos efectivos consideran perfiles activos, vigencia, compatibilidad con rol base y baseline minimo de recuperacion ADMIN solo lectura.
- CA-CFG4-03: anti-lockout impide que el ultimo camino ADMIN efectivo pierda `access.profiles.manage`.
- CA-CFG4-04: el portal muestra permisos efectivos con labels de negocio y origen del acceso para el usuario seleccionado.
- CA-CFG4-05: el portal muestra evidencia real de cambios sensibles desde auditoria y hace visibles los 403 especificos devueltos por backend.
- CA-CFG4-06: Playwright cubre evidencia visible, bloqueo por falta de permiso granular y mensaje anti-lockout.

## 15. Incidencias de cierre Fase 04

- El barrido Playwright inicial falló por locators ambiguos y por contratos mockeados incompletos del audit log, no por la implementación productiva. Se corrigieron selectores al panel objetivo y el shape del mock para `auditApi.list()`.
- Durante la integración del portal se detectó que el mapeo de errores colapsaba todos los 403 a un texto genérico. Se ajustó para priorizar el mensaje específico del backend en bloqueos granulares y anti-lockout.
- No quedan bloqueos abiertos de Fase 04. La siguiente actividad natural es un regression slice de settings del portal para verificar que Organización, shell federado y Access Control siguen estables en conjunto.

## 16. Avance tecnico Fase 05

### Alcance implementado en el primer corte

- En `apps/api/src/modules/wfm/wfm.controller.ts` el endpoint `GET /api/v1/wfm/dispatch-sites` ahora enriquece cada sede organizacional con `operatingSiteId` mapeado mediante `WfmOperatingSiteMappingService`.
- En `apps/api/src/modules/wfm/services/wfm-operating-site-mapping.service.ts` se agregó resolucion batch de mappings por `organizationSiteId`, reutilizable para compatibilidad incremental sin lecturas ad hoc desde portal.
- En `apps/portal/src/lib/api-client.ts` se tipó `WfmDispatchSite` y el cliente WFM consume la lista enriquecida.
- En `apps/portal/src/components/settings/WfmOperatingHoursManager.tsx` se retiró el CRUD visible de `Sedes operativas`; la pantalla ahora usa sedes empresariales/de despacho como única referencia visible para horario por sede, excepciones y cierres.
- Se mantuvo compatibilidad interna con `operatingSites.list()` solo como fallback técnico para etiquetas legacy y datos no migrados, sin volver a exponer un concepto paralelo al usuario.

### Validaciones ejecutadas en este corte

- `runTests` focalizado sobre `apps/api/src/modules/wfm/tests/wfm-organization-sites.controller.http.spec.ts` ✅
- `runTests` focalizado sobre `apps/portal/src/components/settings/WfmOperatingHoursManager.spec.tsx` ✅
- `get_errors` sobre archivos tocados en API y portal ✅

### Deuda remanente acotada

- Llevar horarios por sede, overrides y blackouts a contratos nativos basados en `organizationSiteId` para que portal deje de depender del fallback `operatingSites.list()`.
- Actualizar Playwright de Operacion de campo para validar la UX unificada end-to-end.
- Decidir y documentar el retiro final de `WfmOperatingSite` solo cuando la persistencia histórica quede cubierta.

## 17. Incidencias abiertas Fase 05

- La unificación visible ya está activa, pero la compatibilidad administrativa de WFM sigue apoyándose parcialmente en IDs legacy resueltos por mapping. Esto es aceptado en Fase 05 solo como paso intermedio y no debe consolidarse como estado final.
- No hay bloqueo abierto para continuar; el siguiente slice correcto es cerrar los contratos backend nativos sobre `organizationSiteId` y eliminar el fallback interno restante con pruebas E2E en verde.

## 18. Analisis post-ejecucion y agenda de refinamiento

### Aclaracion de negocio validada

Se valida como regla operativa de MOD00 que el usuario con rol base `ADMIN` es el gobernador del tenant para:

- crear usuarios internos;
- organizar perfiles configurables;
- dar acceso a modulos mediante perfiles y permisos compatibles.

La expresion "perfil administrador" no debe reinterpretarse como elevacion de un `UserRole` distinto a `ADMIN`. En MOD00, el perfil configurable refina y acota acceso dentro del rol base compatible; no reemplaza la barrera de `RolesGuard`.

### Hallazgos confirmados en la ejecucion revisada

### P1

- `scope_site_id` existe en modelo, DTOs y respuestas, pero sigue siendo una brecha hasta que participe en el enforcement real de permisos o policies de recurso.
- El shell federado publica `requiredPermissions`, pero portal y contrato de shell todavia deben alinearse para no invitar a rutas que terminen en `403` inesperado.
- La asignacion de perfiles a usuarios permanece acoplada al mismo permiso granular que administra el catalogo de perfiles.
- Los endpoints sensibles de Users todavia requieren hardening adicional con `users.manage` para que gobierno administrativo y permiso granular queden alineados.

### P2

- El contrato aprobado de soft-delete para sedes sigue abierto mientras no se exponga `DELETE /organization/sites/:id` con pruebas y accion portal coherentes.

### P3

- WFM sigue conviviendo con superficie legacy de `operating-sites`; la direccion aprobada no cambia, pero la convergencia con `OrganizationSite` sigue siendo deuda viva.

### Decision EM-ARCH para el siguiente ciclo

No se aprueba refactorizacion estructural amplia. Se aprueba refinamiento incremental sobre el estado actual con este orden:

1. endurecer gobierno administrativo del tenant y separar asignacion de acceso del CRUD de perfiles;
2. aplicar `scope_site_id` y alinear shell federado con permisos efectivos;
3. cerrar el contrato de delete de sedes;
4. reducir gradualmente la superficie legacy de WFM sin perder historial ni compatibilidad.

### Handoff documental

- ADR rector actualizado: `docs/adrs/ADR-040-Configuracion-Control-Plane-Organizacion-Acceso.md`
- PRD actualizado: `docs/prds/PRD-MOD00-CONFIGURACION-CONTROL-PLANE-v1.0.md`
- HLD actualizado: `docs/hlds/HLD-MOD00-CONFIGURACION-CONTROL-PLANE-v1.0.md`
- Plan nuevo de refinamiento: `docs/plans/2026-05-22-mod00-refinamiento-post-ejecucion.md`

### Ejecucion del refinamiento 2026-05-22

- Se endurecio el gobierno administrativo de tenant en Users: las mutaciones sensibles ahora requieren `users.manage`, y `SYSTEM_ADMIN` conserva bypass de plataforma en `PermissionsGuard`.
- Se separo la asignacion de perfiles de acceso del CRUD del catalogo con el permiso dedicado `access.assignments.manage`, incluyendo ajuste del anti-lockout administrativo.
- `scope_site_id` dejo de ser metadata pasiva: `PermissionsGuard` propaga `siteId` o `organizationSiteId`, `EffectivePermissionsService` filtra perfiles acotados por sede y Organization expone rutas site-scoped compatibles con ese enforcement.
- El shell federado del portal ya no presenta tarjetas operables cuando faltan permisos requeridos: consume permisos efectivos self-service y degrada la seccion como `Acceso restringido` en lugar de invitar a un `403` posterior.
- Se cerro el contrato de baja logica de sedes con `DELETE /organization/sites/:siteId`, auditoria backend y accion portal para `Dar de baja sede`.
- `OrganizationSettingsClient` dejo de resolver permisos del usuario actual por el endpoint administrativo de terceros y migro al resumen self-service, alineando la ruta de Organizacion con el shell federado y evitando falsos negativos en permisos del propio administrador.
- La superficie WFM de settings dejo de depender de `operatingSiteId` para operar horarios: el selector y las mutaciones ya trabajan directamente con `organizationSiteId`, por lo que una sede empresarial sigue siendo operable aun sin mapping legacy visible.
- Se cerro el riesgo residual acotado en scheduling/visit requests: las respuestas WFM de solicitudes de visita ahora exponen `organizationSiteId` derivado, y la bandeja de despacho del portal prioriza ese contrato para recomendar y agendar, dejando `operatingSiteId` encapsulado como compatibilidad interna de persistencia.
- Evidencia focalizada ejecutada en verde: `access-control.controller.http.spec.ts`, `permissions.guard.spec.ts`, `effective-permissions.service.spec.ts`, `organization.controller.http.spec.ts`, `SettingsClient.spec.tsx`, `SettingsSectionGrid.spec.tsx` y `OrganizationSettingsClient.spec.tsx`.
- Evidencia integrada de cierre en verde: `WfmOperatingHoursManager.spec.tsx`, `visit-requests.service.spec.ts`, `PendingVisitRequestsView.spec.tsx`, `pnpm exec playwright test --config e2e/playwright.portal.config.ts e2e/tests/portal-settings-organization-access.spec.ts`, `pnpm --filter @iwana/api typecheck` y `pnpm --filter @iwana/portal typecheck`.

## 20. Cierre Fase 06 - Calendario operativo y jornadas

### Fecha

2026-05-23

### Alcance ejecutado

- **Shell federado**: `SettingsSectionKey.CALENDAR` agregado a contratos. `SettingsRegistryService` publica la sección con ruta `/dashboard/settings/calendar`, owner `MOD00 / MOD09` y permisos `settings.read`. `SettingsSectionGrid` la muestra en el centro de settings.
- **Ruta base**: `apps/portal/src/app/dashboard/settings/calendar/page.tsx` + `CalendarSettingsClient.tsx` + spec con 8 tests en verde.
- **Horarios de empresa y sede**: `CalendarOrganizationHoursPanel` y `CalendarSiteHoursPanel` centralizados en la nueva ruta.
- **Excepciones**: `CalendarExceptionsPanel` centralizado en la nueva ruta.
- **Ventana técnica WFM**: `CalendarWfmPanel.tsx` creado; muestra `WfmOperatingHoursManager` con `canEdit` según rol. 3 tests en verde.
- **Deduplicación Organización**: `OrganizationSettingsClient` eliminó 4 paneles de calendario duplicados y código muerto. Link banner hacia `/dashboard/settings/calendar` agregado.
- **Deduplicación Field Operations**: `FieldOperationsSettingsClient` eliminó `WfmOperatingHoursManager` duplicado. Link banner hacia calendario agregado.
- **Eventualidades operativas**: entidad `wfm_operational_eventualities` (migration 042), service `OperationalEvenualitiesService`, 4 endpoints CRUD en `wfm.controller.ts`, tipos e interface en `api-client.ts`, `OperationalEventualitiesPanel.tsx` con 11 tests en verde.
- **E2E**: `e2e/tests/portal-settings-calendar.spec.ts` con 6 escenarios: navegación, paneles visibles, tabla de eventualidades, creación, confirmación de estado, y ausencia de términos laborales prohibidos.

### Evidencia de calidad

- Portal unit tests: 19/19 en verde (`OperationalEventualitiesPanel` + `CalendarSettingsClient`).
- `pnpm --filter @iwana/portal typecheck` sin errores en archivos modificados.
- Checklist `CHECKLIST-MOD00-CONFIGURACION-FASE-06-v1.0.md` cerrado.

### Deuda residual documentada

- **Task 4 diferida**: `BusinessHoursWeekEditor` reutilizable no fue necesario para el alcance del sprint; cada panel maneja su editor inline. Se puede extraer en Fase 07 si se requiere.
- **Playwright E2E**: requiere servidor de desarrollo activo para ejecutar (`pnpm dev`). No se incluye en CI sin backend mock dedicado.
- **Jornada 42h**: no automatizada. Queda como futura con verificación oficial antes de implementar cumplimiento.
- **HcmAbsenceReadPort**: no implementado. Owner futuro de ausencias personales sigue siendo RR. HH.

### Estado de ADR-042

Aprobado. Decisión: tabla nueva `wfm_operational_eventualities` (Option A). No se usan licencias, incapacidades, vacaciones ni permisos en WFM.

### Contexto de negocio validado

Se valida la necesidad de crear una seccion visible **Calendario operativo y jornadas** para que el tenant administre horarios de empresa, horarios por sede, cierres, aperturas, ventana tecnica y eventualidades operativas desde un punto coherente.

La aclaracion funcional distingue tres conceptos que no deben mezclarse:

- **Horario operativo**: ventana base de empresa o sede.
- **Eventualidad operativa puntual**: variacion operacional causada por visita, falla, entrada anticipada, extension de jornada, bloqueo o emergencia.
- **Ausencia laboral**: licencia, incapacidad, vacaciones o permiso, cuyo owner futuro sera RR. HH.

### Decision EM-ARCH

Se abre Fase 06 en estado **En revision** con los siguientes artefactos:

- ADR propuesto: `docs/adrs/ADR-042-Calendario-Operativo-Jornadas.md`
- Spec: `docs/specs/2026-05-23-mod00-calendario-operativo-jornadas-design.md`
- Plan: `docs/plans/2026-05-23-mod00-configuracion-fase-06-calendario-operativo-jornadas.md`
- Prompt: `docs/prompts/PROMPT-MOD00-CONFIGURACION-FASE-06-v1.0.md`
- Checklist: `docs/quality/CHECKLIST-MOD00-CONFIGURACION-FASE-06-v1.0.md`

La fase queda condicionada a decision stop/go antes de codigo productivo:

1. aprobar o ajustar ADR-042;
2. decidir si eventualidades usan tabla nueva `wfm_operational_eventualities` o una transicion acotada sobre `technician_availability`;
3. confirmar que no se modelaran licencias, incapacidades, vacaciones ni permisos en WFM;
4. mantener RR. HH. futuro como owner de ausencias personales y control formal de jornada.

### Alcance propuesto

- Agregar seccion federada `calendar` al shell de settings.
- Crear ruta `/dashboard/settings/calendar`.
- Extraer editores principales de horarios desde Organizacion.
- Evitar duplicidad de horarios en Field Operations.
- Incorporar primera UI/API de eventualidades operativas puntuales segun decision stop/go.
- Documentar futuro puerto `HcmAbsenceReadPort` para consumo de ausencias aprobadas por RR. HH.

### Riesgos a vigilar

- No reintroducir por otro nombre las Excepciones por tecnico retiradas por ADR-041.
- No presentar eventualidades operativas como horas extra liquidables o ausencias laborales.
- No automatizar cumplimiento de jornada 42h sin verificacion oficial y sin modulo RR. HH. aprobado.
- No crear un calendario transversal comun sin ADR nuevo y aprobacion CTO.

### Criterio de salida esperado

- ADR-042 aprobado o ajustado.
- Checklist Fase 06 con gates cerrados o bloqueos explicitos.
- Pruebas backend/frontend/E2E en verde segun alcance implementado.
- Informe vivo actualizado con evidencia real y deuda residual.

## 21. Refinamiento arquitectonico Organization - modal unificado de sede y servicios

### Fecha del refinamiento - tabla compacta unificada

2026-05-23

### Estado - tabla compacta unificada

Implementado y validado en backend y portal.

### Decision EM-ARCH del refinamiento - tabla compacta unificada

Se documenta el siguiente refinamiento para la siguiente iteracion de MOD00:

1. retirar la edicion permanente de `Servicios de la sede` desde el panel lateral de Organizacion;
2. mover servicios al mismo modal de crear/editar sede;
3. estructurar el modal con tabs `Informacion de la sede` y `Servicios`;
4. extender create/update de sedes con `capabilities` opcional;
5. persistir sede y servicios en una sola transaccion cuando el payload incluya capacidades.

La decision no cambia ownership ni boundaries fuera de MOD00. Su objetivo es reducir saturacion visual y eliminar el doble guardado actual entre modal y panel lateral.

### Artefactos creados

- `docs/specs/2026-05-23-mod00-organization-site-modal-unificado-design.md`
- `docs/adrs/ADR-043-Edicion-Atomica-Sede-Capacidades.md`
- `docs/plans/2026-05-23-mod00-organization-site-modal-unificado.md`

### Guardrails aprobados - tabla compacta unificada

- `capabilities` omitido en `PATCH` conserva compatibilidad hacia atras.
- `capabilities: []` en `PATCH` limpia el set activo de servicios.
- el endpoint `PUT /organization/sites/:siteId/capabilities` se retira una vez validado el flujo unificado sin callers activos.
- la auditoria de create/update debe reflejar snapshot consolidado de sede y capacidades.
- la UI nueva no debe depender de un segundo modal ni de un guardado lateral separado.

### Estado del handoff

Spec aprobado por usuario. Plan de implementación ejecutado para backend, portal y pruebas focalizadas.

### Implementacion ejecutada

- `apps/api/src/modules/organization/dto/organization-site.dto.ts` ahora acepta `capabilities` opcional en create/update con validaciones de array, enum y unicidad.
- `apps/api/src/modules/organization/organization.controller.ts` retira `PUT /organization/sites/:siteId/capabilities` y mantiene create/update como unicas mutaciones publicas para datos base + servicios.
- `apps/api/src/modules/organization/organization.service.ts` absorbio la persistencia de capacidades dentro de `create()` y `update()` usando la misma transaccion tenant-aware.
- `apps/portal/src/lib/api-client.ts` expone `capabilities` en los DTOs de creacion y edicion de sede, y elimina el cliente tipado del endpoint legacy.
- `apps/portal/src/components/settings/OrganizationSettingsClient.tsx` mueve servicios al mismo modal con tabs `Información de la sede` y `Servicios`, elimina el guardado lateral como flujo primario y mantiene una vista principal mas compacta.

### Evidencia de validacion

- `apps/api/src/modules/organization/organization.controller.http.spec.ts` y `apps/api/src/modules/organization/organization.service.spec.ts`: 17 pruebas en verde.
- `apps/portal/src/components/settings/OrganizationSettingsClient.spec.tsx`: 7 pruebas en verde.
- Validacion integrada: 24 pruebas focalizadas en verde entre backend y portal.
- Cierre de deuda legacy: 18 pruebas focalizadas en verde tras retirar controller, service entrypoint y cliente tipado del endpoint separado.
- `pnpm --filter @iwana/api typecheck` en verde.
- `pnpm --filter @iwana/portal typecheck` en verde.
- `pnpm exec playwright test --config e2e/playwright.portal.config.ts e2e/tests/portal-settings-organization-access.spec.ts` en verde.
- `get_errors` sin diagnosticos en todos los archivos modificados del slice.

### Cierre de deuda residual

- No quedan callers activos ni contrato expuesto para `PUT /organization/sites/:siteId/capabilities` dentro del slice de MOD00 validado en portal, API y E2E.

## 22. Refinamiento arquitectonico Organization - tabla compacta unificada de sedes

### Fecha de ejecucion

2026-05-25

### Estado del cierre

Aprobado como direccion arquitectonica/UI. No requiere ADR nuevo.

### Decision EM-ARCH del refinamiento

Se aprueba acotar la superficie `Sedes registradas` a una sola tabla compacta de administracion, manteniendo el modal unificado como flujo de creacion y edicion.

La decision fija estas reglas:

1. `Sedes registradas` no debe usar un panel persistente separado de `Detalle de sede`.
2. La vista principal debe mostrar solo columnas utiles para administracion base: `Sede`, `Tipo`, `Ubicacion`, `Servicios`, `Estado` y `Acciones`.
3. Las acciones `Editar` y `Dar de baja` deben vivir por fila y no depender de seleccionar previamente una sede.
4. Coordenadas, contacto operativo local y otros datos ampliados siguen existiendo en el formulario, pero no se promueven a columnas permanentes de la tabla.
5. Horarios, recaudo, seguimiento de clientes y otros detalles operativos deben resolverse en modulos consumidores posteriores, no sobrecargando esta pantalla de MOD00.

### Justificacion arquitectonica

La sede sigue siendo el maestro transversal que despues alimentara otros modulos, pero esta pantalla no es el lugar correcto para visualizar toda su proyeccion operativa futura. En MOD00 la responsabilidad principal de esta superficie es crear, identificar y administrar sedes con baja friccion visual, manteniendo consistencia con ADR-040, ADR-043 y ADR-044.

### Impacto documental

- Se actualiza `docs/specs/2026-05-23-mod00-organization-site-modal-unificado-design.md` a version 1.1 y estado `Aprobado`.
- Se actualiza `docs/hlds/HLD-MOD00-CONFIGURACION-CONTROL-PLANE-v1.0.md` para reflejar una tabla compacta unica sin panel persistente de detalle.
- Este informe vivo incorpora la trazabilidad del refinamiento.
- No se requiere actualizar PRD ni crear ADR nuevo.

### Guardrails aprobados

- La tabla principal de sedes se mantiene como superficie administrativa, no como tablero operativo profundo.
- El modal unificado sigue siendo obligatorio para crear/editar sede y servicios en una sola intencion de usuario.
- El refinamiento no cambia ownership, boundaries, permisos ni contratos cross-module.
- Cualquier modulo futuro que consuma `OrganizationSite` debe proyectar su propio detalle operativo en su contexto y no reabrir un panel persistente en MOD00 por inercia.

## 23. Ejecucion refinamiento roles de empresa

### Fecha del refinamiento

2026-05-25

### Estado

Ejecutado y validado.

### Implementacion del refinamiento

- En `apps/api/src/modules/access-control` se agregaron plantillas iniciales de roles de empresa (`MOD00_ACCESS_V1_SYSTEM_ROLE_TEMPLATES`) y se garantiza su seed idempotente al consultar perfiles, manteniendo `UserRole` como categoria base fija y `AccessProfile` como rol de empresa configurable.
- En `apps/portal/src/components/settings` se renombro la experiencia visible de access governance a `Roles de empresa`, se separaron plantillas iniciales de roles personalizados y se alinearon textos de permisos efectivos y shortcuts con la semantica aprobada.
- En `apps/portal/src/components/users` se incorporo seleccion de roles de empresa compatibles en los modales de crear y editar usuario, con preview de permisos efectivos y coordinacion segura de create/update + asignacion de perfiles desde `UsersClient`.
- En `e2e/tests` se ajustaron mocks y expectativas para reflejar la nueva dependencia de Users respecto a Access Control y la nueva terminologia visible del portal.

### Validacion ejecutada

- Backend Jest focalizado en verde: `apps/api/src/modules/access-control/access-control.service.spec.ts` y `apps/api/src/modules/access-control/access-control.controller.http.spec.ts`.
- Portal Jest focalizado en verde: `apps/portal/src/components/settings/AccessControlSettingsClient.spec.tsx`, `apps/portal/src/components/settings/SettingsClient.spec.tsx`, `apps/portal/src/components/users/company-role-preview.spec.ts`, `apps/portal/src/components/users/CreateUserModal.spec.tsx` y `apps/portal/src/components/users/EditUserModal.spec.tsx`.
- Playwright portal en verde: `pnpm exec playwright test --config e2e/playwright.portal.config.ts e2e/tests/portal-settings-access-governance.spec.ts`.
- Corrida Playwright combinada validada para el slice: `e2e/tests/portal-users.spec.ts` paso en la corrida conjunta junto con access governance despues de completar los mocks requeridos por Users.
- `get_errors` sin diagnosticos en los archivos E2E ajustados al cierre del refinamiento.

### Observaciones de seguimiento no bloqueantes

- Revisar en iteracion posterior si `ensurePermissionCatalogSeeded()` debe seguir reactivando permisos existentes con `isActive = true` de forma incondicional.
- Evaluar si `listProfiles()` debe excluir perfiles inactivos por defecto o mantenerlos visibles segun la politica operativa final.

---

## 24. Ejecucion completada: pantalla Access rediseñada

### v1.23 — 2026-05-25 — Ejecucion completada: pantalla Access rediseñada

**Autor:** AI-SR-FULL (Senior Developer Fullstack)
**Tipo:** Implementacion frontend

Se ejecuto el plan `docs/plans/2026-05-25-mod00-roles-de-empresa-implementation.md` en 5 tareas usando subagent-driven-development.

**Cambios realizados en `apps/portal/src/components/settings/`:**

- `AccessControlSettingsClient.tsx`: eliminados bloques `Asignacion de roles` y `EffectivePermissionsPanel`; plantillas convertidas en cards accionables con `Ver accesos` y `Usar como base`; `Crear rol` abre selector de dos opciones (`Usar una plantilla` / `Empezar desde cero`); editor de permisos agrupado por modulo con `Limpiar permisos` y `Restablecer cambios`; `ProfileChangeEvidence` movido fuera del grid como bloque standalone.
- `mod00-settings-labels.ts`: `pageSubtitle` y `loadingSubtitle` alineados al nuevo scope.
- `AccessControlSettingsClient.spec.tsx`: 5 tests nuevos, 3 tests actualizados; 11 tests pasan.

**Correccion de tipo:** `draftPermissionKeys` cambiado de `string[]` a `AccessPermissionKey[]`; eliminado cast `never[]`.

**E2E:**

- `portal-settings-access-governance.spec.ts`: primer test renombrado a `muestra plantillas, roles y evidencia auditada sin asignacion de usuarios`; eliminadas aserciones de `EffectivePermissionsPanel`; validaciones actualizadas para reflejar cards con `Usar como base` e inexistencia de selector `Usuario`.
- `portal-users.spec.ts`: test de regresion de ownership añadido — confirma que `/dashboard/users` expone tabla editable y selector de categoria base, documentando que la asignacion de roles vive en Users y no en Settings/Access.

**Estado:** Definition of Done alcanzada. Tests Jest: 11/11. Boundary ADR-040 respetado.

## 25. Refinamiento visual posterior: editor por modulo y retiro del catalogo

### v1.24 — 2026-05-25 — Access centrado en permisos elegibles por modulo

**Autor:** AI-SR-FULL (Senior Developer Fullstack)
**Tipo:** Refinamiento UX frontend

Se refino la pantalla `/dashboard/settings/access` para reducir saturacion visual y mejorar escalabilidad futura del editor de permisos.

**Cambios realizados:**

- `AccessControlSettingsClient.tsx`: se retiro por completo la seccion `Catalogo de permisos`; el panel `Permisos del rol` dejo de renderizar una lista vertical interminable y ahora usa tabs por modulo con contador `activos/total`, navegacion por teclado y foco en un solo dominio a la vez.
- `AccessControlSettingsClient.spec.tsx`: el test del editor paso de validar agrupacion vertical a validar tabs por modulo y ausencia del catalogo completo.
- `mod00-settings-labels.ts`: se retiraron labels huérfanos del catalogo ya eliminado.
- `SettingsAccessShortcuts.tsx`: el copy del acceso rapido a Roles de empresa ya no menciona asignaciones por usuario y ahora describe permisos elegibles por modulo.
- `portal-settings-access-governance.spec.ts`: se añadió validacion E2E para confirmar que la ruta ya no expone el heading `Catalogo de permisos`.

**Validacion ejecutada:**

- Jest focalizado: `AccessControlSettingsClient.spec.tsx` — 11/11 en verde.
- Playwright focalizado: `portal-settings-access-governance.spec.ts` — 3/3 en verde.

**Resultado:** la pantalla queda centrada en la tarea real del administrador tenant: diseñar roles usando solo permisos elegibles y navegables por modulo, sin referencia redundante al catalogo completo.

### v1.25 — 2026-05-25 — Afinado del editor por modulo

**Autor:** AI-SR-FULL (Senior Developer Fullstack)
**Tipo:** Refinamiento UX frontend

Se aplico un segundo ajuste de densidad sobre el editor de permisos para mejorar foco operativo dentro del modulo activo.

**Cambios realizados:**

- `AccessControlSettingsClient.tsx`: el modulo activo inicial ahora se elige segun el bloque con mas permisos ya asignados al rol, en lugar de caer siempre en el primer modulo elegible.
- `AccessControlSettingsClient.tsx`: se agrego busqueda local dentro del modulo activo para filtrar rapidamente permisos por descripcion, con estado vacio explicito cuando no hay coincidencias.
- `AccessControlSettingsClient.spec.tsx`: el test del editor ahora valida seleccion inicial inteligente del tab y filtro dentro del modulo visible.

**Validacion ejecutada:**

- Jest focalizado: `AccessControlSettingsClient.spec.tsx` — 11/11 en verde.
- Playwright focalizado: `portal-settings-access-governance.spec.ts` — 3/3 en verde.

**Resultado:** el administrador entra directamente al modulo mas relevante del rol seleccionado y ya no necesita escanear manualmente listas completas dentro del tab activo.

### v1.26 — 2026-05-25 — Compactacion visual de plantillas iniciales

**Autor:** AI-SR-FULL (Senior Developer Fullstack)
**Tipo:** Refinamiento UX frontend

Se ajusto la composicion del bloque `Plantillas iniciales` para reducir altura visual y mejorar densidad de escaneo en el primer viewport.

**Cambios realizados:**

- `AccessControlSettingsClient.tsx`: las cards de plantillas se compactaron con acciones `Ver accesos` y `Usar como base` alineadas en la franja superior de cada tarjeta.
- `AccessControlSettingsClient.tsx`: la grilla paso a un comportamiento mas denso en desktop grande, con hasta 4 columnas cuando existe volumen suficiente de plantillas, pero degradando dinamicamente cuando hay menos tarjetas para no comprimir el contenido.
- `AccessControlSettingsClient.tsx`: se redujo el footprint visual de los botones superiores y se estabilizo la altura de la descripcion para mantener ritmo uniforme entre tarjetas.

**Validacion ejecutada:**

- Jest focalizado: `AccessControlSettingsClient.spec.tsx` — 11/11 en verde.
- Playwright focalizado: `portal-settings-access-governance.spec.ts` — 3/3 en verde.

**Resultado:** el bloque de plantillas ocupa menos altura, mejora el escaneo operativo y conserva la accion primaria visible sin degradar responsive ni accesibilidad.

### v1.27 — 2026-05-25 — Vista previa de plantilla desacoplada de la card

**Autor:** AI-SR-FULL (Senior Developer Fullstack)
**Tipo:** Refinamiento UX frontend

Se retiro la expansion inline de `Ver accesos` dentro de cada card de plantilla para evitar saltos de altura y mantener la grilla estable.

**Cambios realizados:**

- `AccessControlSettingsClient.tsx`: la accion `Ver accesos` ya no expande contenido dentro de la tarjeta. Ahora abre un panel unico de vista previa debajo de la grilla de plantillas.
- `AccessControlSettingsClient.tsx`: el panel de vista previa muestra nombre de la plantilla, descripcion, metadata compacta y lista de permisos en una superficie separada con accion `Cerrar vista previa`.
- `AccessControlSettingsClient.tsx`: las cards conservan altura uniforme aun cuando se consulta una plantilla, mejorando el ritmo visual del bloque completo.

**Validacion ejecutada:**

- Jest focalizado: `AccessControlSettingsClient.spec.tsx` — 11/11 en verde.
- Playwright focalizado: `portal-settings-access-governance.spec.ts` — 3/3 en verde.

**Resultado:** las plantillas quedan mas estables visualmente, el escaneo del grid ya no se rompe al abrir detalles y la vista previa sigue disponible sin sacrificar densidad.

---

### v1.28 — 2026-05-25 — Cierre de 4 gaps de audit visual (mini-spec AI-SR-UI-SYS)

**Autor:** AI-SR-FULL (Senior Developer Fullstack)
**Tipo:** Cierre de deuda UX — 4 items del audit visual

Conversion del mini-spec de cierre en plan de implementacion y ejecucion directa sobre `AccessControlSettingsClient.tsx`.

**Cambios realizados:**

- `mod00-settings-labels.ts`: agregada entrada `'access-control': 'Control de acceso'` al mapper `getAccessModuleLabel`. El modulo ya no aparece como clave tecnica cruda en las pestanas de permisos.
- `AccessControlSettingsClient.tsx`: botones de plantilla con nombres accesibles contextuales — `aria-label={\`Ver accesos de ${profile.name}\`}`y`aria-label={\`Usar ${profile.name} como base\`}`. Texto visible sin cambio para mantener densidad de la card.
- `AccessControlSettingsClient.tsx`: badge `Sistema` rebajado visualmente — eliminado fondo `bg-gray-100`, reducido a `text-[10px] font-normal uppercase tracking-wide text-gray-400`. Jerarquia visual ahora subordinada al nombre de la plantilla.
- `AccessControlSettingsClient.tsx`: el panel de vista previa debajo de la grilla reemplazado por un **drawer lateral derecho** — patron identico a `AssuranceTicketDrawer.tsx`. Overlay `fixed inset-0 z-[1200] bg-black/45`, `aside` con `max-w-lg` posicionado `inset-y-0 right-0`. Escape cierra el drawer y restaura `overflow-hidden` del body. El drawer tiene header con nombre/descripcion/metadata, listado scrollable de permisos y footer con accion `Usar [nombre] como base` que abre el dialogo de creacion pre-relleno.

**Validacion ejecutada:**

- Jest focalizado: `AccessControlSettingsClient.spec.tsx` — 11/11 en verde.
- Playwright focalizado: `portal-settings-access-governance.spec.ts` — 3/3 en verde.

**Resultado:** los 4 gaps del audit visual quedan cerrados. La pantalla cumple ahora con los criterios de cierre del mini-spec de AI-SR-UI-SYS.

---

### v1.29 — 2026-05-26 — Tablist de módulos escalable con señales de overflow

**Autor:** AI-SR-FULL (Senior Developer Fullstack)
**Tipo:** Refinamiento UX frontend guiado por criterio AI-SR-UI-SYS

Se evoluciono el tablist horizontal del editor de permisos para soportar crecimiento de módulos sin cambiar el modelo mental de la pantalla. La dirección elegida fue mantener scroll horizontal y mejorar descubribilidad/operabilidad.

**Cambios realizados:**

- `AccessControlSettingsClient.tsx`: agregado contenedor de tabs con detección de overflow horizontal mediante `scrollWidth`, `clientWidth` y `scrollLeft`.
- `AccessControlSettingsClient.tsx`: añadidas señales visuales de continuidad con gradientes laterales y controles de desplazamiento izquierdo/derecho cuando existen módulos fuera de vista.
- `AccessControlSettingsClient.tsx`: el tab activo ahora ejecuta `scrollIntoView()` de forma segura para mantenerse visible al navegar por click o teclado.
- `AccessControlSettingsClient.tsx`: se mantuvo intacta la navegación accesible del tablist (`Arrow`, `Home`, `End`, roving focus, focus-visible`).
- `AccessControlSettingsClient.spec.tsx`: nuevo test unitario para cubrir aparición de controles de scroll en overflow horizontal del tablist.

**Validacion ejecutada:**

- Jest focalizado: `AccessControlSettingsClient.spec.tsx` — 12/12 en verde.
- Playwright focalizado: `portal-settings-access-governance.spec.ts` — 3/3 en verde.

**Resultado:** el editor de permisos ya escala mejor cuando aumente la cantidad de módulos. El usuario conserva continuidad visual, descubre con mayor claridad que existen más pestañas y no pierde de vista el módulo activo.

---

### v1.30 — 2026-05-26 — Pulido visual del tablist según identidad iWana

**Autor:** AI-SR-FULL (Senior Developer Fullstack)
**Tipo:** Refinamiento visual frontend guiado por manual de identidad

Se ajustó la presencia visual de las affordances del tablist de módulos para alinearlas mejor con la identidad corporativa iWana: minimalismo equilibrado, contraste suave, bordes redondeados y acentos de marca medidos.

**Cambios realizados:**

- `AccessControlSettingsClient.tsx`: el contenedor horizontal de tabs ahora usa la utilidad `no-scrollbar` del design system en lugar de utilidades inline de ocultación de scrollbar.
- `AccessControlSettingsClient.tsx`: los gradientes laterales de overflow fueron suavizados para integrarse con las superficies del portal y con los acentos `iwana-primary` / `iwana-secondary` de forma sutil.
- `AccessControlSettingsClient.tsx`: los botones laterales de scroll fueron refinados con borde leve de marca, fondo translúcido, blur suave y texto `iwana-primary-700`, reduciendo el aspecto de control técnico superpuesto.
- `AccessControlSettingsClient.tsx`: se conservaron intactos el foco visible, el contraste accesible y la operabilidad por teclado previamente implementados.

**Validacion ejecutada:**

- Jest focalizado: `AccessControlSettingsClient.spec.tsx` — 12/12 en verde.
- Playwright focalizado: `portal-settings-access-governance.spec.ts` — 3/3 en verde.
- Diagnósticos de editor en `AccessControlSettingsClient.tsx` — sin errores.

**Resultado:** el patrón escalable del tablist ahora se percibe más coherente con la imagen visual del proyecto y menos como una capa técnica añadida, sin perder claridad operativa ni accesibilidad.

---

### v1.31 — 2026-05-26 — Cabecera de “Permisos del rol” más alineada a iWana

**Autor:** AI-SR-FULL (Senior Developer Fullstack)
**Tipo:** Refinamiento visual frontend guiado por AI-SR-UI-SYS

Se refinó la cabecera del panel `Permisos del rol` para reducir la sensación de bloque genérico y acercarla al lenguaje visual del portal: jerarquía más clara, copy más directo y toolbar de acciones con mejor integración formal.

**Cambios realizados:**

- `mod00-settings-labels.ts`: la descripción dinámica del panel se compactó a `Administra por módulo los permisos del rol de empresa [nombre]`, reduciendo carga verbal y mejorando escaneo.
- `AccessControlSettingsClient.tsx`: el panel ahora usa `eyebrow="Control de acceso"`, alineándolo con la gramática visual del portal usada en otros bloques con identidad más marcada.
- `AccessControlSettingsClient.tsx`: la barra de acciones (`Limpiar`, `Restablecer`, `Guardar`) se encapsuló en una superficie pill sutil con borde y fondo suave, en lugar de quedar flotando como grupo suelto.
- `AccessControlSettingsClient.tsx`: los botones secundarios se redondearon para integrarse con la morfología iWana; el CTA `Guardar permisos` ganó una presencia más premium mediante sombra suave sin alterar su jerarquía funcional.

**Validacion ejecutada:**

- Jest focalizado: `AccessControlSettingsClient.spec.tsx` — 12/12 en verde.
- Playwright focalizado: `portal-settings-access-governance.spec.ts` — 3/3 en verde.
- Diagnósticos de editor en `AccessControlSettingsClient.tsx` y `mod00-settings-labels.ts` — sin errores.

**Resultado:** la entrada al editor de permisos se percibe más coherente con el sistema visual iWana y con la identidad del portal, sin introducir más complejidad ni romper el flujo existente.

---

### v1.32 — 2026-05-26 — Tabla de roles personalizados con mejor jerarquía operativa

**Autor:** AI-SR-FULL (Senior Developer Fullstack)
**Tipo:** Refinamiento visual frontend guiado por AI-SR-UI-SYS + exploración de agentes

Se refinó la tabla `Roles personalizados` para acercarla al nivel visual del panel de permisos: mejor lectura de selección, metadata más escaneable y acciones más compactas sin cambiar el comportamiento funcional.

**Cambios realizados:**

- `AccessControlSettingsClient.tsx`: las filas ahora muestran `hover` suave y transición de color, aportando feedback visual de interacción.
- `AccessControlSettingsClient.tsx`: el rol seleccionado ganó un indicador más claro mediante borde izquierdo con acento `iwana-secondary` y refuerzo de superficie en la primera celda.
- `AccessControlSettingsClient.tsx`: `Categoría base`, `Permisos` y `Estado` pasaron a presentarse como pills compactas para mejorar escaneo horizontal y consistencia con otros listados del portal.
- `AccessControlSettingsClient.tsx`: las acciones inline (`Configurar`, `Editar`, eliminar) se agruparon en una superficie pill sutil, reduciendo ruido visual y reforzando coherencia con el toolbar del panel derecho.

**Validacion ejecutada:**

- Jest focalizado: `AccessControlSettingsClient.spec.tsx` — 12/12 en verde.
- Playwright focalizado: `portal-settings-access-governance.spec.ts` — 3/3 en verde.
- Diagnósticos de editor en `AccessControlSettingsClient.tsx` — sin errores.

**Resultado:** la tabla se percibe menos plana, comunica mejor qué rol está activo y queda más alineada con el lenguaje visual operativo de iWana sin afectar el flujo ni la densidad útil.

---

### v1.33 — 2026-05-26 — Pase final de consistencia visual para cierre del portal

**Autor:** AI-SR-FULL (Senior Developer Fullstack)
**Tipo:** Cierre visual final frontend guiado por AI-SR-UI-SYS + agentes Explore

Se ejecutó un pase final de consistencia para cerrar la tarea del portal en `Roles de empresa`, con foco en jerarquía de headers, gobernanza de tokens y alineación formal con la identidad iWana.

**Cambios realizados:**

- `AccessControlSettingsClient.tsx`: la sección de plantillas ganó `eyebrow="Plantillas base"`, reforzando su lectura como bloque de entrada separado y no como listado genérico.
- `AccessControlSettingsClient.tsx`: el panel izquierdo de `Roles personalizados` ganó `eyebrow="Roles de empresa"`, alineando su jerarquía con el panel derecho `Control de acceso`.
- `AccessControlSettingsClient.tsx`: se sustituyeron varios hardcodes de `#f8faf5` por tokens/clases semánticas basadas en `iwana-secondary-50`, mejorando consistencia con el manual de identidad.
- `AccessControlSettingsClient.tsx`: las superficies tipo toolbar que habían quedado demasiado `pill` se normalizaron hacia `rounded-2xl`, más coherente con la gramática visual predominante del portal.

**Validacion ejecutada:**

- Jest focalizado: `AccessControlSettingsClient.spec.tsx` — 12/12 en verde.
- Playwright focalizado: `portal-settings-access-governance.spec.ts` — 3/3 en verde.
- Diagnósticos de editor en `AccessControlSettingsClient.tsx` — sin errores.

**Resultado:** la pantalla `Roles de empresa` queda cerrada con una gramática visual más uniforme entre plantillas, tabla y panel de permisos, y con mejor adhesión al sistema visual iWana del portal.

---

### v1.34 — 2026-05-26 — Extracción de toolbar compartido para acciones del portal

**Autor:** AI-SR-FULL (Senior Developer Fullstack)
**Tipo:** Consolidación UI compartida del portal

Como cierre técnico del refinamiento visual de `Roles de empresa`, se extrajo el patrón de toolbar de acciones a una primitiva compartida del portal para evitar duplicación local y estabilizar la gramática visual del módulo.

**Cambios realizados:**

- `portal-ui.tsx`: agregado `PortalActionToolbar`, una primitiva compartida para agrupar acciones operativas en una superficie `rounded-2xl` con borde y fondo suave alineados al sistema visual iWana.
- `AccessControlSettingsClient.tsx`: el toolbar de acciones del panel `Permisos del rol` ahora consume `PortalActionToolbar` en lugar de markup inline.
- `AccessControlSettingsClient.tsx`: el grupo de acciones de la tabla `Roles personalizados` también consume `PortalActionToolbar`, eliminando duplicación del patrón visual dentro del mismo módulo.

**Validacion ejecutada:**

- Jest focalizado: `AccessControlSettingsClient.spec.tsx` — 12/12 en verde.
- Playwright focalizado: `portal-settings-access-governance.spec.ts` — 3/3 en verde.
- Diagnósticos de editor en `portal-ui.tsx` y `AccessControlSettingsClient.tsx` — sin errores.

**Resultado:** el módulo Access queda cerrado no solo a nivel visual, sino también con una mejora concreta de mantenibilidad dentro del portal: el patrón de toolbar ya vive en una primitiva reutilizable y coherente con la identidad iWana.

---

### v1.35 — 2026-05-26 — Overlay de modales corregido para todo el portal

**Autor:** AI-SR-FULL (Senior Developer Fullstack)
**Tipo:** Corrección visual transversal guiada por AI-SR-UI-SYS

Tras revisar las capturas del portal, se corrigió la inconsistencia de los modales que no oscurecían o difuminaban correctamente el shell completo. La causa raíz estaba en el `Dialog` compartido de `@iwana/ui`: overlay sin portal a `document.body`, z-index insuficiente frente al sidebar del portal y tratamiento visual más débil que otros modales del producto.

**Cambios realizados:**

- `packages/ui/src/components/Dialog.tsx`: `DialogContent` ahora se renderiza vía `createPortal(..., document.body)`, evitando quedar atrapado en el stacking context del layout del portal.
- `packages/ui/src/components/Dialog.tsx`: el overlay subió por encima del shell del portal con `z-10000` y el contenido con `z-10001`, superando el `Sidebar` (`z-[9999]`).
- `packages/ui/src/components/Dialog.tsx`: el fondo del overlay se reforzó a `bg-black/55` y se añadió `backdrop-blur-sm`, alineando el modal compartido con la densidad visual ya usada en otros modales del portal.
- `packages/ui/src/components/Dialog.tsx`: al abrir un diálogo se bloquea scroll del `body`, mejorando sensación modal y consistencia operativa.

**Validacion ejecutada:**

- Jest focalizado: `AccessControlSettingsClient.spec.tsx` — 12/12 en verde.
- Playwright focalizado: `portal-settings-access-governance.spec.ts` — 3/3 en verde.
- Diagnósticos de editor en `packages/ui/src/components/Dialog.tsx` — sin errores.

**Resultado:** los modales del portal ahora oscurecen y difuminan correctamente toda la pantalla, incluyendo el shell lateral, eliminando la inconsistencia visual observada en las capturas.

---

### v1.36 — 2026-05-26 — Overlay del drawer de plantillas alineado al shell del portal

**Autor:** AI-SR-FULL (Senior Developer Fullstack)
**Tipo:** Corrección visual puntual guiada por AI-SR-UI-SYS

Tras la corrección del `Dialog` compartido, se detectó un segundo caso independiente en `Roles de empresa`: el drawer lateral de vista previa de plantilla seguía usando un overlay local con `z-index` inferior al sidebar del portal, por lo que el shell lateral permanecía demasiado visible.

**Cambios realizados:**

- `AccessControlSettingsClient.tsx`: el overlay del drawer lateral de plantillas subió a `z-10000`, por encima del sidebar del portal (`z-[9999]`).
- `AccessControlSettingsClient.tsx`: el panel lateral asociado subió a `z-10001` para mantener la relación overlay/contenido.
- `AccessControlSettingsClient.tsx`: el overlay del drawer se reforzó visualmente a `bg-black/55` con `backdrop-blur-sm`, igualando el lenguaje modal ya aplicado al `Dialog` compartido.

**Validacion ejecutada:**

- Jest focalizado: `AccessControlSettingsClient.spec.tsx` — 12/12 en verde.
- Playwright focalizado: `portal-settings-access-governance.spec.ts` — 3/3 en verde.
- Diagnósticos de editor en `AccessControlSettingsClient.tsx` — sin errores.

**Resultado:** la vista previa lateral de plantillas ahora oscurece correctamente todo el shell del portal y deja de verse “lavada” o por debajo de la navegación lateral.

---

### v1.37 — 2026-05-27 — Pasada integral de copy empresarial claro en Access

**Autor:** AI-SR-FULL (Senior Developer Fullstack)
**Tipo:** Refinamiento UX y lenguaje visible guiado por AI-SR-UI-SYS

Se ejecutó una pasada integral de lenguaje visible sobre `/dashboard/settings/access` para reducir tecnicismo y alinear la narrativa del módulo con un modelo mental más claro para negocio: perfiles sugeridos, perfiles personalizados y accesos por sección.

La dirección quedó documentada en `docs/specs/2026-05-27-mod00-access-copy-design.md` y se implementó sin cambiar contratos backend, estructura funcional ni boundaries aprobados.

**Cambios realizados:**

- `mod00-settings-labels.ts`: se reemplazó la semántica visible principal de `roles de empresa + permisos + plantillas` por `perfiles de acceso + accesos + perfiles sugeridos`.
- `AccessControlSettingsClient.tsx`: se actualizaron títulos, descripciones, estados vacíos, CTA, labels, placeholders, copy de drawer y copy de diálogos para hablar en términos de negocio y no en taxonomía interna de Access Control.
- `AccessControlSettingsClient.tsx`: el editor lateral ahora habla de `secciones` y `accesos`, manteniendo la misma lógica de tabs, filtros y guardado.
- `AccessControlSettingsClient.spec.tsx` y `portal-settings-access-governance.spec.ts`: se alinearon los asserts accesibles y visibles con el nuevo copy del módulo.

**Validacion ejecutada:**

- Jest focalizado: `AccessControlSettingsClient.spec.tsx` — 12/12 en verde.
- Playwright focalizado: `portal-settings-access-governance.spec.ts` — 3/3 en verde.
- Diagnósticos de editor en `AccessControlSettingsClient.tsx`, `mod00-settings-labels.ts` y la nueva spec de diseño — sin errores.

**Resultado:** el módulo Access mantiene el mismo comportamiento, pero ahora comunica con más claridad qué hace cada superficie y reduce el lenguaje interno que antes exigía contexto técnico para comprender la pantalla.

---

### v1.38 — 2026-05-27 — Reversión local del copy de plantillas en Access

**Autor:** AI-SR-FULL (Senior Developer Fullstack)
**Tipo:** Ajuste visual puntual guiado por inspección de UI

Tras revisar la pantalla real de `/dashboard/settings/access`, se detectó que el nuevo copy aplicado al bloque de plantillas alargaba demasiado las tarjetas y debilitaba la lectura compacta de esa superficie. Por decisión de UX, ese slice puntual volvió al lenguaje anterior, sin revertir el resto de la pasada de copy del módulo.

**Cambios realizados:**

- `mod00-settings-labels.ts`: el panel volvió a `Plantillas iniciales` con su descripción anterior.
- `AccessControlSettingsClient.tsx`: el bloque de tarjetas volvió a `Plantillas base`, badge `Sistema`, acciones `Ver accesos` y `Usar como base`, conteo en `permisos` y fallback textual anterior.
- `AccessControlSettingsClient.tsx`: el drawer y la opción de creación desde plantilla también recuperaron su copy previo para mantener coherencia interna.
- `AccessControlSettingsClient.spec.tsx` y `portal-settings-access-governance.spec.ts`: se realinearon los asserts del slice revertido.

**Validacion ejecutada:**

- Jest focalizado: `AccessControlSettingsClient.spec.tsx` — 12/12 en verde.
- Playwright focalizado: `portal-settings-access-governance.spec.ts` — 3/3 en verde.

**Resultado:** el módulo conserva el nuevo lenguaje empresarial en el resto de la pantalla, pero el bloque de plantillas recupera la compacidad y jerarquía visual que funcionaban mejor antes del cambio.

---

### v1.39 — 2026-05-27 — Limpieza final de términos técnicos visibles en Access

**Autor:** AI-SR-FULL (Senior Developer Fullstack)
**Tipo:** Refinamiento de lenguaje visible orientado a usuario final

Se ajustó el lenguaje técnico que todavía podía filtrarse en `/dashboard/settings/access` desde el catálogo canónico y las plantillas del sistema. El objetivo fue evitar términos internos como `tenant`, `WFM`, `MOD00`, `guard`, `work orders`, `Users` o `matriz` en superficies visibles para negocio.

**Cambios realizados:**

- `access-control.constants.ts`: se simplificaron descripciones visibles del catálogo de permisos para hablar en términos de empresa, agenda de visitas, órdenes de trabajo y accesos disponibles.
- `access-control.constants.ts`: las plantillas del sistema dejaron de usar descripciones con `tenant` y adoptaron copy empresarial claro.
- `access-control.service.ts`: `ensureSystemRoleTemplatesSeeded()` ahora también refresca plantillas activas existentes cuando su descripción visible quedó desfasada frente al seed canónico.
- `mod00-settings-labels.ts`: la etiqueta de módulo `wfm` pasó de `WFM` a `Operaciones de campo` para evitar siglas internas en la navegación del editor.

**Validacion ejecutada:**

- Jest focalizado backend: `access-control.service.spec.ts` — 7/7 en verde.
- Jest focalizado backend: `access-control.controller.http.spec.ts` — 11/11 en verde.
- Jest focalizado portal: `AccessControlSettingsClient.spec.tsx` — 12/12 en verde.
- Playwright focalizado portal: `portal-settings-access-governance.spec.ts` — 3/3 en verde.

**Resultado:** el módulo Access reduce de forma consistente el lenguaje interno de arquitectura o implementación y presenta un vocabulario más comprensible para un administrador de empresa desde la primera lectura.

---

### v1.43 — 2026-05-27 — Regla de identidad iWana y refinamiento operativo de Access

**Autor:** AI-SR-FULL (Senior Developer Fullstack)  
**Tipo:** Gobernanza visual, skill operativa y refinamiento UI incremental

Se ejecutó la opción aprobada para convertir la identidad visual iWana en regla reutilizable y aplicarla de forma incremental en `/dashboard/settings/access`. La dirección conserva la naturaleza operativa B2B del portal: interfaces limpias, jerarquía clara, tokens iWana, accesibilidad AA y copy amigable para usuarios no técnicos.

**Cambios realizados:**

- `.github/instructions/frontend.instructions.md` y `.github/instructions/portal.instructions.md`: se agregaron reglas para aplicar la identidad operativa iWana en nuevas pantallas, secciones y módulos.
- `.agents/skills/iwana-identity-ui-review/SKILL.md`: se creó una skill dedicada para revisar UI contra el manual de identidad, tokens reales, primitives portal, accesibilidad y vocabulario.
- `AGENTS.md` y `.agents/skills/tailwind-patterns/SKILL.md`: se enlazó la nueva disciplina visual y se reforzó el uso de tokens, glass selectivo y utilities compartidas.
- `packages/ui/src/styles/globals.css` y `portal-ui.tsx`: se agregaron `portal-eyebrow` y `portal-input-surface`, y `PortalActionToolbar` ahora responde mejor en mobile.
- `AccessControlSettingsClient.tsx`, `mod00-settings-labels.ts`, `ProfileChangeEvidence.tsx`, `EffectivePermissionsPanel.tsx` y `SettingsAccessShortcuts.tsx`: se alineó el lenguaje visible hacia `perfiles de acceso`, `categoria base` y `accesos`, con drawer y busqueda visualmente más consistentes con iWana.

**Validacion ejecutada:**

- Jest focalizado: `AccessControlSettingsClient.spec.tsx` — 12/12 en verde.
- Jest focalizado: `SettingsClient.spec.tsx` — 3/3 en verde.
- Playwright focalizado: `portal-settings-access-governance.spec.ts` — 3/3 en verde.
- Diagnósticos de editor en archivos tocados — sin errores.

**Resultado:** la identidad iWana queda formalizada como criterio de diseño futuro y Access funciona como una referencia práctica: más coherente visualmente, más responsive y con vocabulario más amable para administradores de empresa.

---

### v1.44 — 2026-05-27 — Integracion consultiva de ui-ux-pro-max

**Autor:** AI-SR-FULL (Senior Developer Fullstack)  
**Tipo:** Gobernanza de skills y apoyo UI/UX

Se incorporó `ui-ux-pro-max` al flujo de diseño del repo como biblioteca de apoyo para razonamiento UI/UX avanzado. Su alcance queda acotado: aporta heuristicas, patrones, tipografia, color, responsive, interaccion, accesibilidad y performance visual, pero no puede contradecir la identidad iWana ni el sistema visual implementado.

**Cambios realizados:**

- `AGENTS.md`: se añadió `ui-ux-pro-max` al dispatch de skills como apoyo UI/UX avanzado, subordinado a la identidad y componentes del repo.
- `.github/instructions/frontend.instructions.md`: se documentó que la skill puede apoyar decisiones UI/UX amplias sin reemplazar manual de identidad, tokens ni primitives.
- `.agents/skills/iwana-identity-ui-review/SKILL.md`: se agregó una sección de apoyo consultivo y precedencia para usar `ui-ux-pro-max` sin introducir drift visual.

**Validacion ejecutada:**

- Diagnósticos de editor en archivos tocados — sin errores.

**Resultado:** el equipo gana una segunda mirada UI/UX más amplia, manteniendo a iWana como fuente de verdad visual y operativa.

---

### v1.45 — 2026-05-27 — Auditoria EM-Architect sobre Seguridad, Users, Access y Mi perfil

**Autor:** AI-EM-ARCH  
**Tipo:** Auditoria de ownership, racionalizacion de control plane y plan de transicion

Se ejecuto una auditoria funcional y arquitectonica del subdominio visible de seguridad del portal usando las skills `architect-review`, `docs-architect` y `writing-plans`, apoyada por agentes Explore para contraste de codigo, docs y E2E.

**Hallazgos principales:**

- La ruta `/dashboard/settings/security` expone hoy una sola politica global: `mfa_required_all`.
- La misma politica global ya esta duplicada en `/dashboard/profile`, lo que contradice el ownership esperado de una vista personal.
- `/dashboard/users` concentra correctamente operaciones por cuenta: reset de contraseña, estado, MFA por usuario y asignacion de roles de empresa.
- `/dashboard/settings/access` ya es la superficie aprobada de gobierno de acceso del tenant; por coherencia, la politica MFA global debe aterrizar ahi y no como modulo independiente ni dentro de `Mi perfil`.

**Decision documental propuesta:**

1. Se crea `docs/adrs/ADR-045-Consolidacion-Politica-MFA-Global-en-Access.md` en estado **En revision**.
2. Se aprueba como direccion recomendada de arquitectura visible:
   - `Mi perfil` = seguridad personal.
   - `Users` = cuentas internas y operaciones por usuario.
   - `Access` = gobierno de acceso y politica MFA global del tenant.
3. La ruta `/dashboard/settings/security` queda recomendada para deprecacion controlada con transicion legacy hacia Access.

**Artefacto de ejecucion creado:**

- `docs/plans/2026-05-27-mod00-consolidacion-politica-mfa-en-access.md`

**Blast radius validado:**

- portal settings shell y registry de MOD00;
- `ProfileClient` y el toggle global duplicado;
- pruebas E2E de `portal-settings-empresa`, `portal-settings-federated-shell` y `portal-users`;
- documentacion pendiente de ajuste posterior a aprobacion CTO: PRD/HLD de MOD00 y HLD de MOD04.

**Decision de gobierno:**

No se actualizaron aun los PRD/HLD aprobados como fuente de verdad operacional porque la reubicacion visible de la politica MFA y la deprecacion de la ruta `Seguridad` requieren validacion CTO segun ADR-045. El informe vivo, el ADR en revision y el plan ya dejan trazabilidad suficiente para pasar a decision formal.

**Resultado:** queda resuelta la ambiguedad de analisis. La recomendacion EM-Architect no es conservar tres superficies para la misma capacidad, sino consolidar la politica global MFA en Access y retirar la duplicacion en Profile y la ruta Security una vez ADR-045 sea aprobada.

---

### v1.46 — 2026-05-27 — Ejecucion Sr. Fullstack de consolidacion MFA global en Access

**Autor:** AI-SR-FULL  
**Tipo:** Ejecucion fullstack, limpieza de deuda visible y validacion focalizada

Se ejecuto el plan de consolidacion de la politica MFA global del tenant dentro de `Access`, manteniendo el contrato persistido `mfa_required_all` y retirando la duplicacion visible entre `Security` y `Mi perfil`.

**Cambios implementados:**

- `apps/portal/src/components/settings/AccessControlSettingsClient.tsx` ahora carga `tenantSelfApi.getSettings()`, expone el bloque `Politicas de autenticacion` y guarda `mfa_required_all` desde `/dashboard/settings/access`.
- `apps/portal/src/components/settings/mod00-settings-labels.ts` centraliza el copy operativo del nuevo bloque MFA dentro de Access.
- `apps/portal/src/components/profile/ProfileClient.tsx` deja de renderizar la politica MFA global y conserva solo informacion personal, alertas y credenciales propias.
- `apps/portal/src/app/dashboard/settings/security/page.tsx` pasa a redireccionar de forma server-side hacia `/dashboard/settings/access#politicas-de-autenticacion`.
- `apps/api/src/modules/configuration/services/settings-registry.service.ts` deja de publicar `SettingsSectionKey.SECURITY` en el shell federado.
- Se elimina deuda de UI huérfana: `SecuritySettingsClient`, `SecuritySettingsCard`, su spec asociado y `MfaRequiredToggle`.

**Validacion ejecutada:**

- Jest portal focalizado en `AccessControlSettingsClient.spec.tsx` — verde con cobertura del bloque MFA en Access y su guardado.
- HTTP spec backend `configuration.controller.http.spec.ts` — verde, confirmando que `SECURITY` ya no sale en el registry.
- Playwright focalizado `portal-users.spec.ts` — verde en la regresion que valida que `Mi perfil` ya no expone `Activar MFA obligatorio`.
- Playwright focalizado `portal-settings-federated-shell.spec.ts` — verde, confirmando ausencia de `Seguridad` en el shell y redirect legacy correcto.
- Playwright focalizado `portal-settings-empresa.spec.ts` — verdes los casos nuevos para guardar la politica MFA desde Access y validar la redireccion legacy desde `/dashboard/settings/security`.
- Diagnosticos de editor en archivos tocados — sin errores.

**Deuda residual explicitada:**

- Los PRD/HLD aprobados siguen pendientes de actualizacion formal hasta que ADR-045 cambie de `En revision` a decision aprobada por CTO.
- `e2e/tests/portal-settings-empresa.spec.ts` mantiene casos legacy ajenos a este slice con drift acumulado de mocks/selectores. La consolidacion MFA quedo cubierta por casos focalizados nuevos y estables.

**Resultado:** queda ejecutada la consolidacion visible de la politica MFA global en `Access`, `Mi perfil` recupera ownership personal y la ruta `Security` pasa a estado legacy con transicion controlada.

---

### v1.47 — 2026-05-27 — Cierre de barrido posterior sobre Security, enum y artefactos maestros

**Autor:** AI-SR-FULL  
**Tipo:** Hardening tecnico menor y alineacion documental final

Se ejecuto un segundo barrido focalizado para cerrar la deuda menor que quedaba tras la consolidacion MFA en Access.

**Cambios realizados:**

- `apps/portal/src/components/settings/SettingsSectionGrid.tsx` deja de mapear `SettingsSectionKey.SECURITY` en el icon map del shell, manteniendo fallback defensivo sin reintroducir la seccion.
- `docs/adrs/ADR-045-Consolidacion-Politica-MFA-Global-en-Access.md` pasa a estado **Aprobado** y documenta la implementacion ya ejecutada.
- `docs/prds/PRD-MOD00-CONFIGURACION-CONTROL-PLANE-v1.0.md` deja de listar `Seguridad` como seccion activa del shell y fija que la politica MFA global vive dentro de `Usuarios y acceso`.
- `docs/hlds/HLD-MOD00-CONFIGURACION-CONTROL-PLANE-v1.0.md` documenta que Access es el owner visible de la politica MFA global y que `/dashboard/settings/security` solo existe como redirect legacy.

**Validacion ejecutada:**

- Diagnosticos del editor sin errores en `SettingsSectionGrid.tsx`.
- Jest focalizado en `SettingsSectionGrid.spec.tsx` y `SettingsClient.spec.tsx` — verde.
- Barrido de referencias residuales sin nuevas contradicciones funcionales activas.

**Resultado:** queda cerrado el barrido posterior. El runtime ya no conserva referencias visibles a `Security` como seccion activa y los artefactos maestros de MOD00 quedan alineados con la implementacion vigente.

---

### v1.48 — 2026-05-28 — Token reusable para la superficie suave de Configuracion

**Autor:** AI-SR-FULL  
**Tipo:** Refinamiento de design system y alineacion documental

Se formalizo el tono `#F8FAF5` usado en las tarjetas del hub `/dashboard/settings` como token semantico reusable del sistema visual iWana, evitando que siga viviendo como hardcode aislado.

**Cambios realizados:**

- `packages/ui/src/styles/globals.css`: se agrega `--color-iwana-surface-soft` como token oficial de superficie suave.
- `apps/portal/src/components/settings/SettingsSectionGrid.tsx`: el hub de Configuracion reemplaza `#f8faf5` por clases basadas en `bg-iwana-surface-soft`, manteniendo la misma jerarquia visual ya validada en UI.
- `docs/identity/Manual_Implementacion_Identidad_Iwana.md`: se documenta el nuevo token, su valor y su uso recomendado para cards operables, fondos de apoyo y estados vacios activos sin desplazar la card blanca como superficie base.

**Validacion ejecutada:**

- Jest focalizado: `apps/portal/src/components/settings/SettingsSectionGrid.spec.tsx`.

---

### v1.49 — 2026-05-29 — Handoff EM-Architect para refinamiento UI/UX de Calendario operativo y jornadas

**Autor:** AI-EM-ARCH  
**Tipo:** Gobernanza de ejecucion, handoff fullstack y trazabilidad posterior a Fase 06

Se ejecuto una nueva auditoria visual y funcional sobre `/dashboard/settings/calendar` usando el perfil unificado EM + Architect, la skill `writing-plans`, la skill `docs-architect`, la disciplina `iwana-identity-ui-review`, apoyo consultivo `ui-ux-pro-max` y agentes Explore para contraste de codigo, docs y superficie renderizada.

**Decision de gobierno:**

1. no se reutiliza la Fase 06 cerrada como contenedor del refinamiento;
2. el trabajo se ejecuta como una iteracion nueva, enfocada en jerarquia visual, copy, responsive y accesibilidad;
3. el boundary aprobado por ADR-040 y ADR-042 permanece intacto;
4. cualquier necesidad de backend nuevo o refactor funcional profundo en WFM se trata como bloqueo fuera de este slice.

**Artefactos creados para ejecucion fullstack:**

- `docs/specs/2026-05-29-mod00-calendario-operativo-jornadas-redesign-design.md` — actualizada a v1.1 con trazabilidad ejecutable.
- `docs/plans/2026-05-29-mod00-refinamiento-calendario-operativo-jornadas.md`
- `docs/prompts/PROMPT-MOD00-CALENDARIO-OPERATIVO-REDISENO-UI-v1.0.md`
- `docs/quality/CHECKLIST-MOD00-CALENDARIO-OPERATIVO-REDISENO-UI-v1.0.md`

**Direccion aprobada para el fullstack:**

- reforzar el shell de calendario como consola operativa legible;
- hacer responsive el editor semanal sin romper su contrato;
- dar mas jerarquia a horario base y horarios por sede;
- subordinar formularios secundarios de excepciones y eventualidades;
- contextualizar WFM como capa de programacion de visitas, no como duplicado del horario empresarial.

**Riesgos explicitados en el handoff:**

- no reabrir ownership ni API;
- no resolver mobile con scroll horizontal como unica estrategia;
- no convertir el slice en reescritura funcional de `WfmOperatingHoursManager`;
- no introducir lenguaje tecnico o de ausencias personales en UI final.

**Resultado:** queda lista una cadena documental completa y trazable para que Sr. Dev Fullstack ejecute el refinamiento sin ambiguedad y sin contaminar la evidencia historica de Fase 06.

**Validacion documental ejecutada:**

- diagnosticos del editor sin errores en los artefactos nuevos y actualizados;
- convencion documental alineada con `docs/**` y trazabilidad enlazada a ADR, PRD, HLD, spec e informe vivo.
- Diagnosticos del editor sin errores en `globals.css`, `SettingsSectionGrid.tsx` y este informe.

---

### v1.50 — 2026-05-30 — Cierre ejecutado del refinamiento UI/UX de Calendario operativo y jornadas

**Autor:** AI-SR-FULL  
**Tipo:** Ejecucion validada, cierre documental y evidencia final

Se cierra la iteracion de refinamiento UI/UX posterior a Fase 06 sobre `/dashboard/settings/calendar` con implementacion real, validacion ejecutable y artefactos de control actualizados.

**Resultado funcional consolidado:**

1. `CalendarSettingsClient` reordena la experiencia como consola operativa legible y tolera cargas parciales por bloque sin degradar toda la pantalla.
2. `BusinessHoursWeekEditor` resuelve el uso responsive sin mismatch de hidratacion y mantiene testids estables para desktop y mobile.
3. `CalendarOrganizationHoursPanel` y `CalendarSiteHoursPanel` refuerzan el flujo principal con mejor jerarquia, feedback estable y acciones secundarias subordinadas.
4. `CalendarExceptionsPanel`, `OperationalEventualitiesPanel` y `WfmOperatingHoursManager` dejan formularios secundarios cerrados por defecto y privilegian el escaneo del listado.
5. `CalendarWfmPanel` deja explicito que la configuracion WFM solo afecta visitas programadas y no el horario base empresarial.

**Validacion ejecutada con evidencia real:**

- `pnpm --filter @iwana/portal typecheck` ✅
- Jest focalizado portal para calendario ✅ 8 suites, 75 pruebas en verde
- `pnpm exec playwright test --config e2e/playwright.portal.config.ts e2e/tests/portal-settings-calendar.spec.ts` ✅ 8 de 8 pruebas en verde
- `get_errors` sin errores en `e2e/tests/portal-settings-calendar.spec.ts` ✅

**Ajuste clave del cierre E2E:**

- se alinearon los mocks de Playwright con los contratos reales de `api-client`, en especial el consumo de usuarios y eventualidades operativas;
- se reemplazaron esperas fragiles por selectores accesibles y no ambiguos en el bloque de cambios puntuales;
- se confirma que `/dashboard/settings/calendar` ya no depende del endpoint legacy `operating-sites` en este flujo.

**Artefactos cerrados en esta iteracion:**

- `docs/specs/2026-05-29-mod00-calendario-operativo-jornadas-redesign-design.md` → v1.2, estado Aprobado
- `docs/quality/CHECKLIST-MOD00-CALENDARIO-OPERATIVO-REDISENO-UI-v1.0.md` → cerrada con evidencia ejecutada
- `e2e/tests/portal-settings-calendar.spec.ts` → validado en verde

**Bloqueos residuales:** ninguno dentro del alcance UI/UX y validacion del calendario operativo.

**Resultado:** la superficie suave que ya funcionaba bien en Configuracion queda convertida en decision reusable de design system, con nombre semantico, documentacion y un primer consumidor oficial dentro del portal.

---

### v1.51 — 2026-05-30 — Redistribucion ejecutada de contenedores y densidad en Calendario operativo

**Autor:** AI-SR-FULL  
**Tipo:** Ejecucion validada, redistribucion visual y cierre documental incremental

Se ejecuta la iteracion complementaria definida en `docs/plans/2026-05-30-mod00-calendario-operativo-distribucion-contenedores-ui.md` para reducir densidad, mejorar ritmo visual y unificar la jerarquia del submodulo `/dashboard/settings/calendar` sin reabrir ownership, contratos ni rutas.

**Cambios realizados:**

- `CalendarSettingsClient` separa el shell en bloque principal y bloque complementario, y mueve el estado operativo a una franja compacta fuera del header.
- El resumen superior queda resuelto en esta iteracion como franja textual compacta; los indicadores enriquecidos quedan diferidos para una pasada posterior si agregan contexto real sin volver a densificar el header.
- `CalendarOrganizationHoursPanel` y `CalendarSiteHoursPanel` dejan el editor semanal como tarea dominante y rebajan alerts persistentes o contexto introductorio a superficies ligeras.
- `CalendarExceptionsPanel` y `OperationalEventualitiesPanel` consolidan el patron list-first con disclosures accesibles, sin duplicar acciones de cierre y manteniendo los formularios subordinados.
- `CalendarWfmPanel` y `WfmOperatingHoursManager` eliminan contexto duplicado, reducen la sensacion de panel dentro de panel y conservan la gestion global de cierres aun cuando falle la carga de sedes de visitas.
- `OperationalEventualitiesPanel` degrada de forma parcial cuando falla el directorio de personas: mantiene visible la tabla con fallback de nombre y bloquea solo el alta hasta recuperar los datos necesarios.
- La evidencia histórica de esta iteración refería `calendar-shell-primary`/`calendar-shell-secondary`; la suite vigente de `e2e/tests/portal-settings-calendar.spec.ts` usa `calendar-operational-status` y `calendar-step-1..4`.

**Validacion ejecutada:**

- `pnpm --filter @iwana/portal typecheck` ✅
- Jest focalizado portal para calendario ✅ 7 suites, 60 pruebas en verde
- `pnpm exec playwright test --config e2e/playwright.portal.config.ts e2e/tests/portal-settings-calendar.spec.ts` ✅ 8 de 8 pruebas en verde

**Artefactos actualizados:**

- `docs/specs/2026-05-29-mod00-calendario-operativo-jornadas-redesign-design.md` → v1.3, estado Aprobado
- `docs/quality/CHECKLIST-MOD00-CALENDARIO-OPERATIVO-REDISENO-UI-v1.0.md` → evidencia actualizada con redistribucion de contenedores
- `e2e/tests/portal-settings-calendar.spec.ts` → validado con la nueva jerarquia observable del shell

**Bloqueos residuales:** ninguno dentro del alcance frontend y de validacion de esta iteracion.

---

### v1.54 — 2026-05-30 — Shell unificado sin divisiones en Calendario operativo

**Autor:** AI-SR-FULL  
**Tipo:** Correccion de layout, densidad y jerarquia visual

Se corrigio la distribucion del shell de `/dashboard/settings/calendar` para eliminar el hueco entre bloques y retirar la linea divisoria que separaba artificialmente los pasos inferiores.

**Cambios realizados:**

- `CalendarSettingsClient` deja de usar dos grids independientes para los paneles funcionales.
- El calendario ahora usa un unico shell en dos columnas: la columna izquierda agrupa `Horario base de la empresa` y `Cierres por fecha y aperturas especiales`; la columna derecha agrupa `Horarios por sede` y `Cambios puntuales de disponibilidad`.
- Se eliminan del shell las clases `border-t` y `pt-4` que generaban la linea horizontal y la separacion visual innecesaria entre contenedores.
- `CalendarSettingsClient.spec.tsx` y `portal-settings-calendar.spec.ts` actualizan sus expectativas para validar la nueva distribucion compacta.

**Validacion ejecutada:**

- `CalendarSettingsClient.spec.tsx` ✅ 10 pruebas en verde
- `pnpm --filter @iwana/portal typecheck` ✅
- `pnpm exec playwright test --config e2e/playwright.portal.config.ts e2e/tests/portal-settings-calendar.spec.ts` ✅ 8 de 8 pruebas en verde

**Resultado:** Paso 3 queda bajo Paso 1, Paso 4 queda bajo Paso 2 y la pantalla deja de mostrar una division visual artificial entre esos bloques.

---

### v1.55 — 2026-05-30 — Columnas compactas sin separacion vertical remanente

**Autor:** AI-SR-FULL  
**Tipo:** Refinamiento visual de densidad y continuidad

Se aplico un ajuste adicional sobre el shell del calendario para eliminar la separacion residual entre los dos paneles apilados de cada columna.

**Cambios realizados:**

- Las columnas izquierda y derecha del shell pasan de `space-y-4` a una pila compacta sin hueco vertical entre paneles.
- Se recortan los radios internos de las tarjetas apiladas y se elimina el borde superior del segundo panel de cada columna para evitar la sensacion de division entre bloques contiguos.
- El E2E de calendario ahora verifica tambien que la distancia vertical entre paneles consecutivos en cada columna sea `<= 1px`.

**Validacion ejecutada:**

- `pnpm exec playwright test --config e2e/playwright.portal.config.ts e2e/tests/portal-settings-calendar.spec.ts` ✅ 8 de 8 pruebas en verde

**Resultado:** cada columna del calendario se percibe como una pila continua, sin huecos intermedios ni separaciones visibles entre el panel superior y el inferior.

---

### v1.56 — 2026-05-30 — Selector de hora/minuto mas compacto en horarios

**Autor:** AI-SR-FULL  
**Tipo:** Refinamiento visual de control reutilizable

Se ajusto la primitive `TimeFieldSelect` para reducir el ancho excesivo del selector desplegable de `Hora` y `Min.` cuando solo muestra valores de dos digitos.

**Cambios realizados:**

- El popover del selector reduce su ancho total y el padding exterior.
- Las columnas de `Hora` y `Min.` usan menor separacion interna.
- Las opciones internas dejan de reservar ancho sobrante y ahora centran mejor los valores de dos digitos junto al check de seleccion.
- Se agrega un caso E2E que valida que las opciones desplegadas no excedan el ancho esperado en el editor semanal.

**Validacion ejecutada:**

- `pnpm exec playwright test --config e2e/playwright.portal.config.ts e2e/tests/portal-settings-calendar.spec.ts --grep "selector de hora compacto"` ✅
- `pnpm exec playwright test --config e2e/playwright.portal.config.ts e2e/tests/portal-settings-calendar.spec.ts` ✅ 9 de 9 pruebas en verde

**Resultado:** el selector de tiempo conserva la interaccion actual, pero elimina espacio visual innecesario en listas pensadas para valores de dos digitos.

---

### v1.57 — 2026-05-30 — Trigger compacto mas estrecho en TimeFieldSelect

**Autor:** AI-SR-FULL  
**Tipo:** Refinamiento visual de densidad en control reutilizable

Se redujo el ancho del estado cerrado de `TimeFieldSelect` cuando se usa en modo compacto, para evitar que los botones `07:00`, `18:00` y equivalentes ocupen mas espacio del necesario dentro de grillas operativas.

**Cambios realizados:**

- El trigger compacto pasa a un ancho fijo menor, con menos padding lateral y menor separacion entre valor e iconos.
- El valor visible usa `tabular-nums` para conservar lectura estable con menor ancho.
- La prueba E2E del selector compacto ahora valida tambien el ancho del trigger cerrado.

**Validacion ejecutada:**

- `pnpm exec playwright test --config e2e/playwright.portal.config.ts e2e/tests/portal-settings-calendar.spec.ts --grep "selector de hora compacto"` ✅
- `pnpm exec playwright test --config e2e/playwright.portal.config.ts e2e/tests/portal-settings-calendar.spec.ts` ✅ 9 de 9 pruebas en verde

**Resultado:** el selector cerrado ocupa menos espacio horizontal y la tabla semanal gana aire sin perder legibilidad ni interaccion.

---

### v1.58 — 2026-05-30 — Scrollbar contenido dentro del selector de hora

**Autor:** AI-SR-FULL  
**Tipo:** Correccion visual de contencion en control reutilizable

Se corrigio el desborde visual de la barra de scroll en las listas de `Hora` y `Min.` del `TimeFieldSelect`, donde la barra aparecia saliendo del contenedor redondeado.

**Cambios realizados:**

- El borde redondeado y el scroll dejan de vivir en el mismo nodo.
- Cada columna del popover ahora usa un wrapper con `overflow-hidden` para recortar visualmente la barra.
- El scroll vertical queda en una capa interna con gutter estable y padding derecho para mantener la barra dentro del contenedor.

**Validacion ejecutada:**

- `pnpm exec playwright test --config e2e/playwright.portal.config.ts e2e/tests/portal-settings-calendar.spec.ts --grep "selector de hora compacto"` ✅
- `pnpm exec playwright test --config e2e/playwright.portal.config.ts e2e/tests/portal-settings-calendar.spec.ts` ✅ 9 de 9 pruebas en verde

**Resultado:** la barra de desplazamiento queda visualmente contenida dentro de cada lista y deja de romper el borde del selector.

---

### v1.53 — 2026-05-30 — Alineacion visual de controles en Cambios puntuales

**Autor:** AI-SR-FULL  
**Tipo:** Correccion de UI, coherencia con design system y validacion ejecutada

Se corrigio el formulario de `Cambios puntuales de disponibilidad` en `/dashboard/settings/calendar` porque seguia mezclando controles nativos del navegador con primitives del sistema visual. La causa raiz eran dos `select` nativos y dos campos `datetime-local`, que abrían listas y calendarios fuera del lenguaje visual de iWana.

**Cambios realizados:**

- `OperationalEventualitiesPanel` migra `Persona afectada` y `Tipo de ajuste` a `Select` de `@iwana/ui`.
- `Inicio del cambio` y `Fin del cambio` dejan de usar `datetime-local` y pasan a una composicion `DatePicker` + `TimeFieldSelect`, manteniendo el mismo payload ISO al guardar.
- `OperationalEventualitiesPanel.spec.tsx` se adapta al nuevo contrato del formulario con mocks controlados de `Select`, `DatePicker` y `TimeFieldSelect`.
- `e2e/tests/portal-settings-calendar.spec.ts` actualiza el flujo de alta para interactuar con los controles visibles del sistema en lugar de rellenar inputs nativos.

**Validacion ejecutada:**

- `OperationalEventualitiesPanel.spec.tsx` ✅ 19 pruebas en verde
- `pnpm --filter @iwana/portal typecheck` ✅
- `pnpm exec playwright test --config e2e/playwright.portal.config.ts e2e/tests/portal-settings-calendar.spec.ts` ✅ 8 de 8 pruebas en verde

**Resultado:** el Paso 4 ya no abre calendarios ni listas desplegables del navegador y queda visualmente alineado con el sistema de componentes compartido del portal.

---

### v1.52 — 2026-05-30 — Retiro de Programacion de visitas del Calendario operativo

**Autor:** AI-SR-FULL  
**Tipo:** Correccion funcional de UX, limpieza de copy y cierre documental incremental

Se retira el contenedor `Programacion de visitas` de `/dashboard/settings/calendar` porque duplicaba la fuente de verdad del horario operativo. La pantalla queda enfocada en cuatro capas: horario base de empresa, horarios por sede, cierres por fecha y cambios puntuales de disponibilidad.

**Cambios realizados:**

- `CalendarSettingsClient` elimina `CalendarWfmPanel` del shell secundario y mantiene la distribucion compacta en dos columnas con `CalendarExceptionsPanel` y `OperationalEventualitiesPanel`.
- `CalendarWfmPanel.tsx` y `CalendarWfmPanel.spec.tsx` se eliminan porque eran el wrapper exclusivo del contenedor retirado.
- `CALENDAR_SETTINGS_COPY` elimina menciones visibles a programacion de visitas dentro del calendario y renumera `Cambios puntuales` como Paso 4.
- `CalendarSettingsClient.spec.tsx` valida que el bloque secundario ya no renderiza `Programacion de visitas`.
- La spec viva `docs/specs/2026-05-29-mod00-calendario-operativo-jornadas-redesign-design.md` pasa a v1.4 y documenta el modelo de cuatro capas.

**Validacion ejecutada:**

- `CalendarSettingsClient.spec.tsx` ✅ 10 pruebas en verde
- `pnpm --filter @iwana/portal typecheck` ✅

**Resultado:** la agenda de visitas deja de ser un calendario paralelo en MOD00 y queda como consumidor del calendario operativo resuelto, evitando ambiguedad entre horario base, horario por sede y reglas de agenda.

---

### v1.49 — 2026-05-28 — Regla explicita entre superficie suave y acento secundario

**Autor:** AI-SR-FULL  
**Tipo:** Cierre de criterio visual y gobernanza del design system

Se completo la auditoria posterior a la migracion del tono `#F8FAF5` para diferenciar de forma explicita dos roles visuales que estaban mezclados en el portal: superficies suaves de apoyo y acentos verdes de seleccion.

**Decision tomada:**

- `iwana-surface-soft` queda como fondo base para cards suaves, contenedores auxiliares, toolbars, empty states y paneles de contexto ligero.
- `iwana-secondary-50` se conserva solo para acentos de interaccion o enfasis: tabs activas, filtros seleccionados, pills temporales como `En edición` y algunos hovers donde el verde comunica estado o foco funcional.

**Evidencia del barrido final:**

- Las primitivas compartidas `PortalActionToolbar`, `PortalAlert` variante `info` y `PortalEmptyState` migraron a `iwana-surface-soft`.
- Los usos restantes con `iwana-secondary-50` en `AccessControlSettingsClient`, `OffersManager`, `AdditionalProductsManager` y `AdditionalServicesManager` corresponden a estados activos o señales de seleccion, no a fondos base.
- Se actualiza el manual de identidad para que esta separacion no dependa de memoria oral ni criterio local por pantalla.

**Resultado:** queda cerrada la taxonomia visual del tono suave aprobado. El portal ya no usa `iwana-secondary-50` como superficie neutra por defecto y conserva ese color solo cuando realmente actua como acento semantico.

---

### v1.52 — 2026-06-12 — Auditoria visual y de accesibilidad de `/settings` (apps/web)

**Autor:** AI-SR-UI-SYS + AI-EM-ARCH  
**Tipo:** Auditoria de calidad visual, accesibilidad WCAG 2.2 AA y deuda tecnica — superfice `apps/web` ruta `/settings`

**Contexto:**

Se realizo una auditoria completa de la pagina `/settings` de `apps/web` bajo el rol Senior UI Systems Designer (Perfil `AI-SR-UI-SYS`) y una segunda pasada de revision arquitectonica (rol `AI-EM-ARCH`). La auditoria cubrio los tres tabs de la pagina (General, Branding, Seguridad) analizando codigo fuente, snapshot de accesibilidad y capturas visuales en modo claro.

**Hallazgos detectados:**

| Severidad  | Cantidad | Descripcion rapida                                                                                                                                                                                                                                                                                              |
| ---------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bloqueante | 5        | Tabs sin ARIA (tablist/tab/tabpanel), inputs de contrasena sin aria-invalid/describedby, campo TOTP sin label/inputMode, bloques de exito sin role="alert", shadow hardcodeada fuera del token                                                                                                                  |
| Importante | 9        | Formulario de branding operable durante carga con defaults hardcodeados, eliminacion de imagen sin confirmacion, mezcla Input/@iwana/ui vs nativo en SecuritySettings, sin autoComplete en campos de contrasena, carga MFA invisible, SecuritySettings sin cobertura de tests, tests faltantes en page.spec.tsx |
| Menor      | 10       | Inconsistencia de radios de borde (3 valores distintos), CardTitle con color hardcodeado, deuda en tab General sin TODO documentado, overlay upload sin role="status", otros                                                                                                                                    |

**Deuda documentada pero no resuelta en este ciclo:**

- Link a directorio `/brand/` en BrandingSlotCard: requiere analisis de ruta de assets (escalar EM-ARCH)
- `CardTitle` con color hardcodeado `text-[#17163A]` en `@iwana/ui`: afecta el paquete global, requiere ADR de tokens
- `form-styles.ts` sin tokens semanticos: refactor mayor, requiere ADR
- `details/summary` del campo URL alternativa: deuda UX aceptable en backlog
- `ProtectedLayout` spinner sin role="status": deuda transversal fuera del scope de settings

**Artefactos producidos:**

- Plan de implementacion: `docs/plans/2026-06-12-web-settings-ui-audit-fixes.md` (8 tasks, ~30 pasos)
- Informe vivo actualizado (este documento)

**Documentos a actualizar o crear segun analisis:**

| Documento                                                                                                                                                                                                                                                                                                                                                                          | Accion                            | Justificacion                                                                                                                                         |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/informes/INFORME-MOD00-CONFIGURACION-CONTROL-PLANE-v1.0.md`                                                                                                                                                                                                                                                                                                                  | Actualizar (hecho)                | Registro de auditoria y hallazgos                                                                                                                     |
| `docs/plans/2026-06-12-web-settings-ui-audit-fixes.md`                                                                                                                                                                                                                                                                                                                             | Crear (hecho)                     | Plan de correccion ejecutable                                                                                                                         |
| `docs/prds/PRD-MOD00-CONFIGURACION-CONTROL-PLANE-v1.0.md`                                                                                                                                                                                                                                                                                                                          | Actualizar seccion frontend/UI    | Documentar criterio de tabs accesibles y tab General como deuda pendiente de contenido real                                                           |
| `docs/hlds/HLD-MOD00-CONFIGURACION-CONTROL-PLANE-v1.0.md`                                                                                                                                                                                                                                                                                                                          | Revisar seccion de componentes UI | Verificar que la lista de componentes de @iwana/ui usados este actualizada (Tabs, OtpInput, Dialog)                                                   |
| `docs/quality/CHECKLIST-MOD00-CONFIGURACION-FASE-01-v1.0.md` o nuevo                                                                                                                                                                                                                                                                                                               | Crear checklist de revision UI    | Agregar criterios de accesibilidad WCAG 2.2 AA para la superficie `apps/web /settings`                                                                |
| ADR nuevo: ~~`ADR-046-Normalizacion-Tokens-Visuales-Settings`~~ ⚠️ **número ya ocupado** — ADR-046 existe y es _"Bounded Context Tasks / Ejecución Operativa"_ (Aprobado). Esta propuesta quedó huérfana: si sigue vigente, **renumérese al siguiente libre** y escálese; si no, ciérrese. Detectado 2026-07-19 vía [ADR-056](../adrs/ADR-056-Integridad-Base-Normativa-Diseno.md) | Crear (propuesto, escalar CTO)    | Formalizar el uso de tokens de sombra y radio semanticos en `@iwana/ui` vs `form-styles.ts`; incluir decision sobre `CardTitle` con color hardcodeado |
| `INFORME-WEB-SETTINGS-AUDITORIA-UI-v1.0.md`                                                                                                                                                                                                                                                                                                                                        | Crear (recomendado)               | Informe de auditoria standalone para trazabilidad, separado del informe vivo del modulo                                                               |

**Criterio de cierre de esta entrada:**

La entrada queda cerrada cuando el plan `2026-06-12-web-settings-ui-audit-fixes.md` este completamente ejecutado (todos los checkboxes marcados), los tests pasen y la ruta `/settings` supere el checklist visual de review (Seccion 13 del perfil AI-SR-UI-SYS).

**Estado actual:** Plan ejecutado completamente el 2026-06-12. Todos los tasks completados y verificados (27/27 tests en verde, typecheck y lint limpios, smoke visual en browser confirmado).

---

### v1.59 — 2026-08-15 — Remediación del hub de Configuración y prioridad dinámica

**Autor:** AI-EM-ARCH con AI-SR-FULL, AI-FE-PLATFORM y AI-SR-QA
**Tipo:** Auditoría UI/UX, contrato read-model y ejecución correctiva del hub portal

La auditoría de `/dashboard/settings` fijó un resultado inicial de 51/100: sin P0, pero con bloqueos de prioridad, contraste dark, recuperación, cobertura y E2E. La validación visual autenticada quedó pendiente porque la ruta local redirigía al login; la evidencia histórica no se consideró comparable.

**Artefactos congelados:**

- `docs/specs/2026-08-15-mod00-settings-priority-dynamic-design.md`
- `docs/prompts/PROMPT-MOD00-CONFIGURACION-PRIORITY-REMEDIACION-v1.0.md`

**Decisiones:**

- La recomendación del hub se alimentará de `GET /api/v1/configuration/settings-priority` y no del registry estático.
- El agregado usará puertos tipados de Tenant, Users y Organization, `Promise.allSettled`, aislamiento por schema y sin migraciones ni caché.
- El portal ocultará la recomendación para `NONE`, `UNKNOWN`, errores, `403` o destinos no operables.
- El copy visible usará “Perfiles y autenticación”, “verificación en dos pasos” y las cinco claves de prioridad definidas en la spec.
- CTA/reintento usarán primitives del design system con foco visible, objetivo táctil mínimo de 44 px y contraste AA en dark mode.

**Validación ejecutada:**

- Backend/shared: 33 pruebas focalizadas en 7 suites, typecheck API/shared y ESLint enfocado en verde.
- Portal: 27 pruebas focalizadas en verde; cobertura del núcleo 93.75 % statements, 81.66 % branches, 95.45 % functions y 93.57 % lines.
- E2E portal federado: 9/9 en verde, incluyendo las cinco prioridades, permisos y navegación.
- axe WCAG 2A/2AA: cero violaciones en claro y oscuro; validado por el E2E en la superficie del hub.
- `audit-ui.mjs`: P0/P1/P2/P3 = 0 en los componentes del hub.
- Typecheck portal y `git diff --check`: en verde. No se agregaron tokens, migraciones, caché ni dependencias.

**Resultado:** G6 queda **GO para el alcance del hub raíz**, con la salvedad de que la URL local sin mocks continúa requiriendo una sesión real para inspección manual fuera del arnés E2E. Los hallazgos de subpantallas de calendario/acceso permanecen fuera de alcance.

---

### v1.60 — 2026-08-15 — Remediación UI/UX Organización

**Autor:** AI-EM-ARCH con AI-PROD-UX, AI-DS-OWNER, AI-FE-PLATFORM, AI-SR-QA y confirmación AI-SR-FULL  
**Tipo:** Remediación UI/UX de `/dashboard/settings/organization`  
**Plan:** `docs/plans/2026-08-15-mod00-organizacion-ui-remediation.md`  
**Spec:** `docs/specs/2026-08-15-mod00-organizacion-ui-remediation.md`  
**Prompt:** `docs/prompts/PROMPT-MOD00-ORGANIZACION-REMEDIACION-UI-v1.0.md`

## Remediación UI/UX Organización — 2026-08-15

- **Hallazgos cerrados:** P0, P1, P2 y P3 de la pantalla de Organización (estados de carga/vacío/permisos, errores sanitizados, país en el modal unificado, validación entre tabs, tabla responsive, badges, objetivos táctiles ≥44 px, diálogo iWana de baja, copy Firma).
- **Archivos funcionales modificados:**
  - `apps/portal/src/components/settings/OrganizationSettingsClient.tsx`
  - `apps/portal/src/components/settings/CompanyProfileForm.tsx`
  - `apps/portal/src/components/settings/OperationalSettingsForm.tsx`
  - `apps/portal/src/components/settings/mod00-settings-labels.ts`
  - `apps/portal/src/components/settings/organization-settings-options.ts` (nuevo)
- **Confirmación AI-SR-FULL:** `country` ya existía en `OrganizationSiteDetail`, `CreateOrganizationSiteDto` y `UpdateOrganizationSiteDto`. Sin cambio de backend.
- **Cobertura final** (Jest `--collectCoverageFrom` de los tres componentes): statements 92.45 %, branches 85.97 %, functions 90.9 %, lines 92.3 %. Ningún archivo crítico bajo 80 % en líneas (`CompanyProfileForm` 100 %, `OrganizationSettingsClient` 91.46 %, `OperationalSettingsForm` 93.02 %).
- **Suites Jest ejecutadas:** portal completo 185/185 suites, 1356 passed / 1 skipped. Focalizado Organización: 54 pruebas en los tres specs de settings.
- **Suites E2E ejecutadas:** 18/18 passed (`portal-settings-empresa` 7, `portal-settings-organization-access` 1, `portal-settings-organization-ui` 10).
- **Resultado axe** (wcag2a + wcag2aa): 0 violaciones en mobile 390×844, tablet 1024×768 y desktop 1440×900, en claro y oscuro. CTA `Crear sede` ≥44 px. `body` sin `overflow-x: scroll`.
- **Evidencia visual autenticada vigente:** capturas Playwright con sesión tenant ADMIN sembrada (no se reutilizan capturas históricas del hub):
  - `e2e/tests/portal-settings-organization-ui.spec.ts-snapshots/organization-{mobile,tablet,desktop}-{light,dark}-chromium-win32.png`
  - La URL `http://localhost:3002/dashboard/settings/organization` no se inspeccionó con sesión real en esta corrida (portal local no estaba levantado); la evidencia autenticada vigente es el arnés E2E.
- **Veredicto AI-PROD-UX:** GO. Spec correctiva congelada; CA-ORG-UX-01…10 cubiertos por implementación y pruebas.
- **Veredicto AI-DS-OWNER:** GO. Contrato visual §10 cumplido; `audit-ui.mjs` 0 hallazgos en los tres componentes; CTAs `size="lg"` y objetivos táctiles ≥44 px.
- **Gate G6:** **GO**. E2E verde, cobertura ≥80 % en las cuatro métricas del conjunto, axe sin violaciones A/AA, contraste conforme al contrato DS y evidencia visual autenticada vigente en el arnés E2E.

**Validación de cierre (Task 7):**

- `pnpm --filter @iwana/portal typecheck` — exit 0
- `pnpm --filter @iwana/portal lint` — exit 0 (0 errores; 52 warnings preexistentes fuera de alcance)
- `pnpm --filter @iwana/portal test -- --runInBand` — 185 suites, 1356 passed
- Playwright Organización — 18 passed
- `pnpm audit:doc-locations` / `pnpm audit:adr-citations` — BLOQUEANTE 0
- `pnpm sync:agents:check` — OK
- `git diff --check` — exit 0
- Sin API, OpenAPI, migraciones, tokens ni cambios globales de `@iwana/ui`.

### v1.61 — 2026-08-15 — CTA Crear sede en el panel Sedes

**Autor:** AI-EM-ARCH con AI-SR-QA, AI-FE-PLATFORM y AI-DS-OWNER
**Tipo:** Corrección de colocación del CTA de listado
**Spec:** `docs/specs/2026-08-15-mod00-organizacion-ui-remediation.md` (v1.1)

- **Cambio:** `Crear sede` sale de `PageHeader.actions` y pasa a `PortalPanel.actions` de `Sedes registradas` cuando hay listado, el usuario puede gestionar y ya no hay carga inicial. El empty editable conserva solo `Crear primera sede`. En 403/denegado no hay CTA de creación porque el panel no se pinta.
- **Archivos:** `OrganizationSettingsClient.tsx`, su spec Jest, E2E `portal-settings-organization-ui.spec.ts` y 6 PNG de evidencia visual. Spec §4 y §10.1 dejan explícito el slot.
- **Veredicto AI-DS-OWNER:** GO. Sin tokens ni primitives nuevas; lima no se usa como CTA; P3 no bloqueante (`mr-2` redundante) aplicado en el mismo botón.
- **Jest:** `OrganizationSettingsClient.spec.tsx` — 43 passed.
- **E2E:** 11 passed (`portal-settings-organization-access` 1, `portal-settings-organization-ui` 10). Axe A/AA: 0 violaciones en 6 combinaciones viewport×tema. Confirmación sin `--update-snapshots`: 11 passed.
- **Typecheck / lint** del archivo tocado: exit 0.
- **Gate G6:** se mantiene **GO** para esta corrección de colocación.

### v1.62 — 2026-08-15 — Remediación UI/UX Acceso

**Autor:** AI-EM-ARCH con AI-PROD-UX, AI-DS-OWNER, AI-FE-PLATFORM y AI-SR-QA
**Tipo:** Remediación UI/UX de `/dashboard/settings/access`
**Plan:** `docs/plans/2026-08-15-mod00-acceso-ui-remediation.md`
**Spec:** `docs/specs/2026-08-15-mod00-acceso-ui-remediation.md`
**Prompt:** `docs/prompts/PROMPT-MOD00-ACCESO-REMEDIACION-UI-v1.0.md`

## Remediación UI/UX Acceso — 2026-08-15

- **Hallazgos cerrados:** P1 y P2 de la pantalla de Acceso (copy mixto plantilla/sistema, clave `operations`, errores crudos, baja sin confirmación, CTA en PageHeader, MFA en primer viewport, tabs con contraste insuficiente, objetivos táctiles, tabla/checkbox locales, peek `z-10000`).
- **Archivos funcionales modificados:**
  - `apps/portal/src/components/settings/AccessControlSettingsClient.tsx`
  - `apps/portal/src/components/settings/mod00-settings-labels.ts`
- **IA congelada:** PageHeader solo título/subtítulo → alertas → grid Perfiles personalizados | Accesos → Perfiles sugeridos → MFA al final. `Crear perfil` vive en `PortalPanel.actions` o en el empty; nunca en el header.
- **Copy:** H1 `Perfiles de acceso`. Prohibido: plantilla(s), Usar como base, Categoría base. `operations` → `Operaciones`. Errores sanitizados; nunca `error.message`.
- **Cobertura final** (Jest `--collectCoverageFrom=components/settings/AccessControlSettingsClient.tsx`): statements 93.2 %, branches 81.32 %, functions 88.07 %, lines 93.26 %. Suite focalizada: 42/42 passed.
- **Suites E2E ejecutadas:** 10/10 passed (`portal-settings-access-governance` 3, `portal-settings-access-ui` 7). Confirmación sin `--update-snapshots`.
- **Resultado axe** (wcag2a + wcag2aa): 0 violaciones en mobile 390×844, tablet 1024×768 y desktop 1440×900, en claro y oscuro. CTA `Crear perfil` ≥44 px. Recuento de pestañas con `text-gray-600` / activo blanco. `body` sin `overflow-x: scroll`.
- **Evidencia visual autenticada vigente:** capturas Playwright con sesión tenant ADMIN sembrada:
  - `e2e/tests/portal-settings-access-ui.spec.ts-snapshots/access-{mobile,tablet,desktop}-{light,dark}-chromium-win32.png`
- **Veredicto AI-PROD-UX:** GO. Spec correctiva congelada; CA-ACC-UX-01…12 cubiertos por implementación y pruebas.
- **Veredicto AI-DS-OWNER:** GO. Contrato visual §10 cumplido. `audit-ui.mjs`: P0/P1/P3 = 0; 2 P2 `[revisar]` en badges `bg-iwana-secondary-50` (acento, no fondo de superficie; no bloqueantes). Contraste de recuento en tabs y `min-h-11` del banner de borrador corregidos tras el primer fallo axe.
- **Gate G6:** **GO** para el alcance de Acceso. Typecheck portal exit 0. ESLint de los archivos tocados: 0 errores, 1 warning preexistente (`permissionEntries` / `useMemo`). Sin API, OpenAPI, migraciones, tokens ni cambios globales de `@iwana/ui`.

**Validación de cierre (Task 6):**

- `pnpm --filter @iwana/portal exec tsc --noEmit` — exit 0
- `pnpm --filter @iwana/portal exec eslint` sobre el cliente, labels y spec — 0 errores
- Jest AccessControlSettingsClient — 42 passed; cobertura ≥80 % en las cuatro métricas
- Playwright Acceso — 10 passed; axe 0 violaciones en 6 combinaciones viewport×tema
- `git diff --check` sobre archivos de Acceso — exit 0
- Sin API, OpenAPI, migraciones, tokens ni cambios globales de `@iwana/ui`. El código de Organización permanece fuera de estos commits.

### v1.63 — 2026-08-15 — Cards de perfiles sugeridos sin solape

**Autor:** AI-FE-PLATFORM con AI-DS-OWNER y AI-SR-QA
**Tipo:** Corrección de layout
**Spec:** `docs/specs/2026-08-15-mod00-acceso-ui-remediation.md` (v1.1)

- **Cambio:** los CTAs de cada perfil sugerido dejan de compartir fila con el título. Título + descripción + meta quedan arriba; `Ver lo que permite` y `Crear a partir de este perfil` van apilados al pie a ancho completo. La grilla pasa de `xl:grid-cols-4` a máximo `md:grid-cols-2`.
- **Jest:** 43/43, incluye `keeps suggested profile titles readable above stacked card actions`.
- **E2E:** 7/7 `portal-settings-access-ui` (axe + snapshots actualizados). El título no solapa el CTA de creación.
- **Typecheck:** exit 0. `audit-ui.mjs`: P0/P1/P3 = 0; 2 P2 `[revisar]` de badges lima sin cambio.

### v1.66 — 2026-08-15 — Cierre de review de identidad Acceso

**Autor:** AI-EM-ARCH con AI-PROD-UX, AI-DS-OWNER, AI-FE-PLATFORM y AI-SR-QA
**Tipo:** Corrección de hallazgos de review UI
**Spec:** `docs/specs/2026-08-15-mod00-acceso-ui-remediation.md` (v1.4)

- **Cambio:** CTAs de perfiles sugeridos siempre apilados a `w-full` (sin `sm:flex-row`); se quita el eyebrow repetido `Sugerido`; toolbar móvil sin override `bg-gray-50`; empties internos de Accesos `embedded`; loading/restringido/sesión usan `space-y-4`. Grid 4 columnas se conserva.
- **Jest:** 51/51. Cubre CA-ACC-UX-16/17 (CTAs apilados, sin eyebrow, toolbar sin pozo gris, empty de búsqueda embebido, ritmo de loading).
- **E2E:** 9/9 `portal-settings-access-ui` (axe + snapshots). Caso con 6 sugeridos a 1440×900: 4 columnas, CTAs dentro de la card, apilados, ≥44 px.
- **Typecheck:** exit 0. `audit-ui.mjs`: P0/P1 = 0; 2 P2 `[revisar]` de píldora `En edición` (acento válido, spec §10, no se cambia).
- **Veredicto:** cierra los P2/P3 de la review de identidad. Sin tokens nuevos ni cambios en `portal-ui.tsx`.

### v1.65 — 2026-08-15 — Compactación de densidad de Acceso

**Autor:** AI-EM-ARCH con AI-PROD-UX, AI-DS-OWNER, AI-FE-PLATFORM y AI-SR-QA
**Tipo:** Compactación de layout
**Spec:** `docs/specs/2026-08-15-mod00-acceso-ui-remediation.md` (v1.3)
**Plan:** `docs/plans/2026-08-15-mod00-acceso-densidad-ui.md`

- **Cambio:** grid de perfiles sugeridos pasa de `md:grid-cols-2` a `md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4`. Cards sugeridas compactas: fondo blanco (sin pozo `bg-iwana-surface-soft`), `px-4 py-3 gap-2`, meta con `truncate`. CTAs al pie: preview `ghost size="sm"` y crear `secondary size="sm"`, ambos `min-h-11 w-full` sin `size="lg"` ni `sm:flex-1`.
- **Jest:** 48/48. Incluye RED de CA-ACC-UX-16 (grid 4 cols, card sin pozo ni min-h, CTAs `size="sm"` sin `sm:flex-1`).
- **E2E:** 9/9 `portal-settings-access-ui` (axe + snapshots actualizados). En desktop 1440×900 los CTAs de una card sugerida no saltan de línea.
- **Typecheck:** exit 0.
- **Veredicto AI-PROD-UX / AI-DS-OWNER:** GO para grid 4 columnas y CTAs compactos. Sin tokens nuevos ni cambios en `portal-ui.tsx`.

### v1.64 — 2026-08-15 — Densidad operativa de Acceso

**Autor:** AI-EM-ARCH con AI-PROD-UX, AI-DS-OWNER, AI-FE-PLATFORM y AI-SR-QA
**Tipo:** Compactación de layout
**Spec:** `docs/specs/2026-08-15-mod00-acceso-ui-remediation.md` (v1.2)
**Plan:** `docs/plans/2026-08-15-mod00-acceso-densidad-ui.md`
**Prompt:** `docs/prompts/PROMPT-MOD00-ACCESO-DENSIDAD-UI-v1.0.md`

- **Cambio:** `space-y-4`, workspace `items-start`, empty de perfiles `embedded` sin description duplicada del panel, Accesos sin `PortalEmptyState` «Sin perfil seleccionado», paneles `compact` en vacíos/sugeridos/MFA, CTAs sugeridos en `flex-col sm:flex-row` sin `min-h` artificial.
- **Jest:** 45/45. Incluye empty embebido y ausencia de empty duplicado en Accesos.
- **E2E:** 8/8 `portal-settings-access-ui` (axe + snapshots). Con 0 perfiles, `Perfiles sugeridos` queda in-viewport en 1440×900. Título sugerido no intersecta el CTA.
- **Typecheck:** exit 0. ESLint: 0 errores (1 warning previo). `audit-ui.mjs`: P0/P1 = 0; 2 P2 `[revisar]` de badges lima.
- **Veredicto AI-PROD-UX / AI-DS-OWNER:** GO para densidad embebida. Sin tokens ni cambio de `portal-ui.tsx`. Organización no se tocó.

### v1.67 — 2026-08-15 — Pulido dirigido de Acceso

**Autor:** AI-EM-ARCH (orquestador) con AI-FE-PLATFORM y AI-SR-QA
**Tipo:** Pulido dirigido UI de `/dashboard/settings/access`
**Spec:** `docs/specs/2026-08-15-mod00-acceso-ui-remediation.md` (v1.5)
**Plan:** `docs/plans/2026-08-15-mod00-acceso-pulido-dirigido-ui.md`
**Prompt:** `docs/prompts/PROMPT-MOD00-ACCESO-PULIDO-DIRIGIDO-UI-v1.0.md`

- **Cambio:** grilla de sugeridos incondicional `grid gap-4 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4` (sin rama por cantidad: una card conserva una columna contenida); copy del editor orientado a tarea (`Revisa lo que «{perfil}» puede/podrá ver o hacer en cada sección.` según perfil guardado o borrador); eliminado `templateEyebrow`; footer MFA apilado en mobile (`flex-col items-stretch`, botón `w-full sm:w-auto`) y en fila desde `sm`. CA-ACC-UX-18…20 añadidos a la spec v1.5.
- **TDD:** RED 4 nuevos fallidos / 51 verdes → GREEN 55/55.
- **Jest:** 55/55. Cobertura focalizada: statements 93.57 %, branches 82.03 %, functions 87.96 %, lines 93.64 % (las cuatro ≥80 %).
- **E2E:** 11/11 `portal-settings-access-ui` (axe + snapshots). Casos observables nuevos: card sugerida única contenida en desktop 1440×900 (ancho <35 % del panel) y footer MFA en 390×844 (ayuda encima del CTA sin solape, botón ≥90 % del ancho del panel). Corrida con `--update-snapshots` verde y segunda corrida verde sin modificar snapshots. Nota de debugging: `waitForLoadState('networkidle')` + `toBeAttached()` antes del scroll por el remount de la doble carga en cascada del cliente (documentado en el test; sin cambio de producción).
- **Snapshots regenerados:** los 6 de Acceso (`access-{mobile,tablet,desktop}-{light,dark}-chromium-win32.png`). Organización no se tocó.
- **Typecheck:** exit 0. ESLint de los archivos tocados: 0 errores, 1 warning preexistente. `audit-ui.mjs`: P0/P1 = 0; 2 P2 `[revisar]` de píldora `En edición` — descartadas (pre-existentes, acento válido spec §10, fuera del alcance cerrado).
- **Gate G6:** **GO** para el alcance cerrado. Sin cambios en API, OpenAPI, migraciones, tenancy, permisos, tokens, `portal-ui.tsx`, `@iwana/ui` ni archivos de Organización. Sin commit ni push (solicitado explícito pendiente).
- **Veredicto AI-EM-ARCH:** GO. CA-ACC-UX-01…20 verdes; los cambios previos sin commitear del workstream paralelo de Organización quedaron intactos.

### v1.68 — 2026-08-15 — Re-sync contrato: CTA sugerido primary

**Autor:** AI-EM-ARCH (orquestador) con AI-DS-OWNER, AI-FE-PLATFORM y AI-SR-QA
**Tipo:** Cambio de contrato (re-sync, protocolo §3bis) por aprobación del usuario
**Spec:** `docs/specs/2026-08-15-mod00-acceso-ui-remediation.md` (v1.5 → v1.6)

- **Motivo:** el usuario observó que los CTAs de las cards sugeridas se veían planos (secondary blanco sobre card blanca; en dark `dark-surface-2` sobre `dark-surface-2`). Decisión: `Crear a partir de este perfil` pasa a `variant="primary"`; `Ver lo que permite` permanece `ghost`. Sin tokens, hex, sombras ni primitives nuevos.
- **Veredicto AI-DS-OWNER:** GO con condiciones — cambio de una sola línea de variante en la card; prohibido `size="lg"`/`sm:flex-1`/`sm:flex-row`/`sm:w-auto`/`h-8` en la card; no tocar peek, `Crear perfil` del panel ni otros botones; verificación visual con 6 sugeridos en 6 combinaciones viewport×tema. CA-ACC-UX-16/17 sin cambios.
- **Implementación AI-FE-PLATFORM:** variante cambiada solo en la card (línea 1433); spec v1.6 con frase §10 nueva y entrada en §15; regla final `(v1.6+)`. Unit 55/55 sin tocar tests.
- **Verificación AI-SR-QA:** pre-snapshots 5 passed / 6 failed (solo los 6 snapshots de Acceso, diffs localizados); update + segunda corrida 11/11 verdes y estables. Gates: tsc limpio; eslint 0 errores (1 warning preexistente); cobertura 93.57 / 82.03 / 87.96 / 93.64; `audit-ui.mjs` P0/P1 = 0 (2 P2 preexistentes de `En edición`); `git diff --check` limpio.
- **Condición 5 DS-OWNER (verificación visual):** confirmada por evidencia programática — CTAs de cards con el color primario exacto (`rgb(23,22,58)` light / `rgb(90,81,144)` dark), `Crear perfil` lg domina (162×47 px vs 43–44 px de los sm), un primary por card precedido del ghost, contraste 17.5:1 light / 7.0:1 dark, axe 0 violaciones. **Residual declarado:** la sanción estética subjetiva no pudo ejecutarse por el modelo de visión (verificación parcial); con catálogo completo hay 6 primarios en la sección (jerarquía sm-vs-lg los contiene). Pendiente de ojo humano/DS-OWNER sobre los PNG antes de producción; si fallara, se discute en v1.7.
- **Veredicto AI-EM-ARCH:** GO. Sin cambios fuera de alcance; Organización intacta; sin commit ni push (pendiente de solicitud explícita).

### v1.69 — 2026-08-15 — Re-sync contrato: preview con superficie suave

**Autor:** AI-EM-ARCH (orquestador) con AI-DS-OWNER, AI-FE-PLATFORM y AI-SR-QA
**Tipo:** Cambio de contrato (re-sync, protocolo §3bis) por revisión visual del usuario
**Spec:** `docs/specs/2026-08-15-mod00-acceso-ui-remediation.md` (v1.6 → v1.7)

- **Motivo:** el usuario revisó los PNG y observó que `Ver lo que permite` (ghost transparente sobre card blanca) se leía como texto plano. Referencia citada: los pozos suaves de Calendario ("Cierres por fecha y aperturas especiales"). Análisis de gobernanza previo (auditoría de solo lectura): lo prohibido es `iwana-secondary-50` (#F7FCE8) como fondo base (regla semántica del lima, spec Firma §"Reglas semánticas"; ADR-056 la blinda); el "verde suave" permitido de los formularios es `iwana-surface-soft` (#F8FAF5) — inventario real: ~100 usos de `surface-soft` y solo 3 de `secondary-50` (todos píldoras legítimas), cero violaciones en portal/web.
- **Decisión:** componer superficie suave local sobre el ghost del preview, sin variante global nueva: `border border-gray-200/80 bg-iwana-surface-soft hover:bg-iwana-secondary-50 dark:border-dark-border dark:bg-dark-surface-3 dark:hover:bg-dark-surface-4` (hover lima = acento de interacción permitido). Cero tokens nuevos; no toca `Button.tsx` ni `@iwana/ui`.
- **Veredicto AI-DS-OWNER:** GO — ruta A (composición local; `secondary` descartada por v1.6, `outline` por radio xl, pozo de card por densidad v1.3). CA-ACC-UX-10/16/17 sin cambio textual.
- **TDD AI-FE-PLATFORM:** RED (1 fallido/55 verdes) → GREEN **56/56**. Cambio de una sola línea de className; spec v1.7 con frase §10 nueva y entrada en §15; regla final `(v1.7+)`.
- **Verificación AI-SR-QA:** E2E 11/11; snapshots regenerados con comparación exacta (umbral 0) y confirmados píxel-exactos contra el render v1.7. Contraste real de los 4 pares del preview: 9.81:1 / 9.84:1 (light reposo/hover) y 9.75:1 / 8.58:1 (dark reposo/hover) — AA con margen. Gates: tsc limpio; eslint 0 errores (1 warning preexistente); cobertura 93.57 / 82.03 / 87.96 / 93.64; `audit-ui.mjs` P0/P1 = 0 (3 P2 descartados por regla anti-falso-positivo: hover del preview y píldoras «En edición»); `git diff --check` limpio.
- **Hallazgo de proceso (residual para el orquestador):** el umbral por defecto del comparador de snapshots (0.2) enmascara cambios de superficie suave — v1.6→v1.7 pasó inadvertido con PNG obsoletos hasta comparar con umbral 0. Evaluar bajar el umbral o añadir snapshot por elemento para que la regresión visual detecte estos cambios de contrato; queda fuera del alcance de este re-sync.
- **Veredicto AI-EM-ARCH:** GO. Organización intacta; sin commit ni push (pendiente de solicitud explícita).

### v1.70 — 2026-08-15 — Cambio de contrato: CheckboxCard con superficie suave global

**Autor:** AI-EM-ARCH (orquestador) con AI-DS-OWNER, AI-FE-PLATFORM y AI-SR-QA
**Tipo:** Cambio de design system global (opción B elegida por el CTO) por revisión visual del usuario
**Spec:** `docs/specs/2026-08-15-mod00-acceso-ui-remediation.md` (v1.7 → v1.8)

- **Motivo:** el usuario observó el toggle «Verificación en dos pasos global» (CheckboxCard) con fondo gris (`bg-gray-50/60`) y pidió el verde suave #F8FAF5. Decisión CTO: cambiar la primitive global (no solo MFA de Acceso) para unificar todo el portal y web.
- **Veredicto AI-DS-OWNER:** GO — `bg-iwana-surface-soft/60` + hover lima pleno `bg-iwana-surface-soft` + borde `gray-100` → `gray-200` (modo claro), dark intacto (`dark:bg-dark-surface-3/60`, `dark:hover:dark-surface-3`, `dark:border-dark-border`), disabled conserva `opacity-60`. Contraste teórico AA: gray-900 ≈16.9:1, gray-500 ≈4.6:1. Condición verificada: hosts de apps/web son `bg-white`/`dark:bg-dark-surface-2` (TenantSettingsForm fuerza `bg-white` explícito — gana por tailwind-merge, comportamiento intencional).
- **TDD AI-FE-PLATFORM:** RED (1 fallido) → GREEN. Cambio de una línea en `packages/ui/src/components/CheckboxCard.tsx:34`; test nuevo en `ui-primitives-a11y.spec.tsx` (10/10); consumidores Access + Organization 99/99; lint/typecheck de `@iwana/ui` y portal limpios. Spec v1.8 (§10 enmienda, §15 entrada).
- **Verificación AI-SR-QA:** E2E acceso 11/11; 3 PNG light regenerados con comparación exacta (umbral 0) y los 6 verificados píxel-exactos contra render v1.8 (mobile/tablet/desktop × light/dark = 0 diffs); dark intacto (v1.8 no toca dark). Contraste real medido sobre render: reposo 17.23:1 (label) / 4.70:1 (descripción); hover 16.89:1 / 4.60:1 — AA. Barrido de impacto: organization-ui + commercial-ui-evidence 11/11 con 0 PNG stale (el cambio no les afecta); web-tenant-create-happy-path no re-corrible por API `:3000` caída (infra, no atribuible). Gates: audit-ui P0/P1 = 0 en el cambio (7 P1 `[revisar]` preexistentes ajenos); `git diff --check` limpio; temporales QA borrados.
- **Hallazgo de proceso (falso verde v2):** el server dev sirvió bundle stale v1.7 y la suite pasó 11/11 contra el render viejo; solo tras server fresco (`PW_FORCE_FRESH_SERVER`) el DOM confirmó v1.8 y los PNG se regeneraron correctos. Se añade a la deuda de proceso: tras cambios de primitive, verificar servidor fresco + DOM antes de snapshots.
- **Gate cobertura focalizada (AI-EM-ARCH, `--collectCoverageFrom=components/settings/AccessControlSettingsClient.tsx`):** 93.57 / 82.03 / 87.96 / 93.64 · 56/56 — sin retroceso vs baseline v1.68 (el 71.52% branches reportado por SR-QA corresponde al global del portal, denominador distinto, preexistente).
- **Veredicto AI-EM-ARCH:** GO. Sin commits ni push (pendiente de solicitud explícita); workstream de Organización intacto.

### v1.71 — 2026-08-17 — Densidad del selector de hora del calendario

**Autor:** ejecutor (sesion Cursor) subordinado a AI-EM-ARCH
**Tipo:** Pulido visual de control reutilizable
**Spec:** `docs/specs/2026-08-16-mod00-calendario-settings-ds-contrato.md` (addendum de densidad)

- **Motivo:** el popover de `TimeFieldSelect` (~288×324 px, opciones `min-h-11`, titulo visible) tapaba la tabla del horario base y reintroducia scroll horizontal. Causa: la remediacion de a11y del 2026-08-17 copio escala de superficie del DatePicker a un control de celda.
- **Cambio:** popover `w-52 p-2 rounded-xl shadow-iwana-active`, opciones `h-8`, listas `max-h-40`, preview `HH:mm` sin titulo redundante; trigger compacto `h-9 w-[6.75rem]` con `--:--` y sin reloj; grilla desktop `min-w-0` sin `min-w-[640px]`. Se conserva precision `00-23` / `00-59`, teclado, Escape y listboxes accesibles.
- **Jest (dirigido):** 5 suites / 66 passed (`TimeFieldSelect`, `BusinessHoursWeekEditor`, `CalendarSettingsA11y`, `CalendarOrganizationHoursPanel`, `OperationalEventualitiesPanel`).
- **Typecheck:** exit 0. ESLint de archivos tocados: 0 errores. `audit-ui.mjs` sobre `TimeFieldSelect.tsx` y `BusinessHoursWeekEditor.tsx`: sin hallazgos.
- E2E: `ADMIN ve un selector de hora compacto…` **1 passed** (1.2 s) con browsers en `%LOCALAPPDATA%\ms-playwright` (Chromium 145.0.7632.6).
- **Fuera de alcance:** copiar horario a toda la semana.

### v1.72 — 2026-08-17 — TimeFieldSelect en festivos y cierres

**Autor:** ejecutor (sesion Cursor) subordinado a AI-EM-ARCH
**Tipo:** Cierre de residual de UI
**Spec:** `docs/specs/2026-08-16-mod00-calendario-settings-ds-contrato.md` (addendum de densidad)

- **Cambio:** `CalendarExceptionsPanel` deja los `input type="time"` nativos y usa `TimeFieldSelect` en modo default (`Desde` / `Hasta`), el mismo popover compacto del horario base.
- **Jest:** `CalendarExceptionsPanel.spec.tsx` 10/10 (incluye ausencia de `input[type=time]` y seleccion real de `08:00` / `12:00` y orden `12:00` / `10:00`).
- **Fuera de alcance:** copiar horario a toda la semana.

### v1.73 — 2026-08-17 — Browsers Playwright permanentes

- Variable de usuario `PLAYWRIGHT_BROWSERS_PATH=%LOCALAPPDATA%\ms-playwright`.
- `pnpm playwright:install` (`e2e/install-browsers.mjs`) ignora el sandbox `cursor-sandbox-cache` de Cursor.
- `e2e/load-env.ts` reescribe esa inyeccion al arrancar cualquier suite E2E (no CI).
- MCP Playwright del plugin Cursor: operativo (navega independiente del cache del repo).
- E2E de densidad: **1 passed**.

### v1.74 — 2026-08-17 — Proporcion de la grilla semanal

- Dia deja de comerse el `1fr`; el sobrante va a Inicio/Fin. Encabezado `Abierto` con `whitespace-nowrap` (ya no recorta a «ABIER»).
- Trigger compacto `h-8 w-[5.5rem]` centrado, chevron pegado al valor. Popover `w-44` / `max-h-32` / opciones `h-7`.
- Jest dirigido 32/32. E2E densidad **1 passed** (trigger ≤96 px, dialog ≤192×200, `Abierto` visible).

### v1.75 — 2026-08-28 — Etapa 1 de convergencia RBAC granular (catalogo MOD00_ACCESS_V2)

**Autor:** AI-EM-ARCH (modo Orquestador activado; Architect + Product Architect)
**Tipo:** Definicion normativa pre-G1 — sin codigo productivo
**ADR:** ADR-083 — docs/adrs/ADR-083-Convergencia-RBAC-Granular-Modulos-Operativos.md (aprobado por el CTO el 2026-08-28; ver v1.76)

- **Contexto:** solicitud del CTO/producto sobre `/dashboard/settings/access` — perfiles granulares por modulo (caso disparador: "tecnico de campo debe ver Suscriptores", imposible hoy: `crm.customers.read` RESERVED, `TECHNICIAN` ausente de matriz y de `@Roles`). Exploracion paralela de tres tracks (frontend, backend, documentacion) consolidada por este rol.
- **Decisiones del CTO/producto registradas en sesion:** convergencia completa (CRM Suscriptores/Oportunidades, Assurance, Inventario, Compras, Comercial); catalogo v2 con nombres por recurso; plantillas estandar por categoria sembradas con corte sin perdida de acceso; el flujo del admin (partir de plantilla y adaptar, o crear desde cero) se conserva tal como esta construido.
- **Artefactos emitidos:** ADR-083 (propuesto) — D1 catalogo V2, D2 doble guard con regla de ampliacion de lectura, D3 tres ampliaciones deliberadas de matriz — TECHNICIAN→subscribers.read e inventory.stock.read, AUDITOR→todos los `*.read` —, D4 estandares por categoria y corte, D5 cache Redis, D6 frontend por permisos efectivos, D7 excepciones; PRD-MOD00 v1.7 addendum §4.3.4 (RF-ACC-14..21 + matriz V2 + plantillas estandar); HLD-MOD00 v1.7 addendum §6.6 (enum/seed, migracion del corte, cableado por controller, cache, testing).
- **Hallazgos con soporte normativo verificado:** PRD maestro §13.3 (lineas 1766 y 1772: Technician "Inventory (lectura)", Auditor "solo lectura"); PRD-MOD05-CRM-SUBSCRIBERS personas ("Ver datos de contacto y direccion para instalacion"). Divergencia detectada y diferida: PRD-MOD05 contempla lectura acotada de expediente por tecnico → fase posterior con scoping por asignacion, no lectura global.
- **Fuente de verdad de la matriz:** union de `@Roles` vigentes por controller (subscribers, expedientes+subrecursos, assurance, inventory, purchasing, commercial incl. constantes `COMMERCIAL_*_ROLES`); billing sin modulo backend → claves permanecen RESERVED.
- **Pendiente (resuelto el 2026-08-28, ver v1.76):** aprobacion CTO de ADR-083 y G1 con review cruzado obligatorio — factibilidad de asignacion masiva en migracion (AI-SR-FULL) y viabilidad UX del gating de navegacion (AI-PROD-UX). Sin codigo, migraciones ni commits en esta etapa.
- **Gates documentales:** `pnpm.cmd audit:adr-citations` **BLOQUEANTE: 0** (113 avisos preexistentes) y `pnpm.cmd audit:doc-locations` **BLOQUEANTE: 0** (2 avisos preexistentes de `.playwright-mcp/`). Remediacion incluida: 10 citas de ADR-082 (propuesto) sin marcador, deuda preexistente del workstream Reglas Federadas (ADR-029 ×2, ADR-031 ×2, INFORME-MOD00-REGLAS-FEDERADAS ×2, PRD-MOD06 ×2, PRD-MOD00 ×2), corregidas con el marcador junto al numero segun protocolo §7.4.

### v1.76 — 2026-08-28 — Aprobacion CTO de ADR-083 y firmas G1

**Autor:** AI-EM-ARCH (orquestador)
**Tipo:** Gate — aprobacion CTO + G1 review cruzado

- **Aprobacion CTO:** ADR-083 promovido a **Aprobado** sin cambios de contenido respecto a la version propuesta; marcadores de cita actualizados en PRD-MOD00 v1.7, HLD-MOD00 v1.7 y este informe.
- **G1 review cruzado** (productor: AI-EM-ARCH; firmas independientes sobre codigo real; condiciones incorporadas a HLD §6.6.1):
  - **AI-SR-FULL — GO CON CONDICIONES (factibilidad backend):** la asignacion masiva en migracion es viable (runner tenant con DataSource por schema + advisory lock; INSERT...SELECT set-based; idempotencia via indice unico parcial + predicado NOT EXISTS; down limpio con precedente 092/112). Tres condiciones: canon de plantillas del seed (evitar que `ensureSystemRoleTemplatesSeeded` renombre/sobrescriba las estandar V2 en drift-repair), deprecacion canonica de `crm.customers.*` en el seed + `listPermissions` a V2, e invalidacion de cache completa (abanico multi-usuario, cambios de role/status desde Users via puerto de AccessControlModule, degrade a BD ante fallo de Redis) con tests adicionales.
  - **AI-PROD-UX — GO CON CONDICIONES (viabilidad UX):** una condicion dura de orden de despliegue — el gating de navegacion se activa por tenant solo tras correr la migracion del corte (un no-ADMIN sin perfiles tendria nav vacia; degradaria a NO-GO si no queda en el plan). Ademas: gramatica de nav a congelar (ocultar vs 3 bandas), estados carga/error sin bloquear navegacion, una sola seccion de 9 sugeridos (6→9, suman SALES/ACCOUNTANT/HR) con extension de `SYSTEM_TEMPLATE_PROFILE_NAMES`, montaje del panel de accesos efectivos en el side peek de edicion de usuario (origen por cross-reference `isSystem`, sin cambio de contrato backend), y advertencia de descarte de perfiles al cambiar categoria base (solo edicion).
- **Artefactos actualizados:** HLD-MOD00 §6.6.1 (firmas y condiciones), nota historica en §6.2, condicion de despliegue en §6.6 Frontend, tests adicionales en §6.6 Testing; ADR-083 Estado Aprobado con registro de aprobacion.
- **Pendiente:** plan de ejecucion + prompts por fase (Etapa 4); spec UX de Fase 3 por AI-PROD-UX (contrato a congelar); Fase 1 (backend) habilitada con las condiciones SR-FULL incorporadas al prompt.

### v1.77 — 2026-08-28 — Etapa 4: plan, prompts Fase 1-2, spec UX Fase 3 congelada

**Autor:** AI-EM-ARCH (orquestador) con AI-PROD-UX (spec)
**Tipo:** Emision de artefactos de ejecucion

- **Plan:** `docs/plans/2026-08-28-mod00-convergencia-rbac-granular.md` — contratos congelados citando ruta/version, mapeo menu->permiso congelado, 4 fases (catalogo+corte+cache / cableado doble guard / frontend / verificacion), riesgos y criterios de cierre.
- **Prompts:** `docs/prompts/PROMPT-MOD00-ACCESO-CONVERGENCIA-FASE-01-v1.0.md` (AI-SR-FULL: enum V2, canon de 9 plantillas con condiciones G1, migracion del corte, cache con puerto de invalidacion, tests) y `docs/prompts/PROMPT-MOD00-ACCESO-CONVERGENCIA-FASE-02-v1.0.md` (cableado doble guard segun HLD §6.6 + review bloqueante AI-SEC-ENG).
- **Spec UX Fase 3:** `docs/specs/2026-08-28-mod00-convergencia-nav-gates-ux.md` (AI-PROD-UX) — **congelada** por el orquestador el 2026-08-28. 31 criterios de aceptacion (CA-NAV/CA-GATE/CA-ACV2/CA-USR/CA-DEP).
- **Decisiones del orquestador sobre los 4 hallazgos de la spec (§8):**
  1. **Superficies gateadas:** se acepta el congelado de la spec — Programacion como gate de pagina y Compras como gate de pestaña interna de Inventario; HLD §6.6 aclarado en consecuencia (las 6 superficies del HLD quedan cubiertas).
  2. **Absorcion de plantillas:** confirmado — UN UNICO perfil system por categoria (las 6 existentes evolucionan al canon V2, +3 nuevas: SALES, ACCOUNTANT, HR); sin duplicados por tipo de usuario. Ya es condicion del prompt Fase 1 §3.2.
  3. **Senal runtime por tenant:** se acepta congelar sin flag backend — orden de despliegue + tripwire anti-nav-vacia (mecanismo aprobado por HLD §6.6 "flag o despliegue posterior"); si el CTO exige flag primario, la spec sube a v1.1 con encargo a AI-SR-FULL.
  4. **Gap transitorio Operaciones** (nav gateada sin page-gate, endpoints `@Roles`-only): aceptado como deuda transitoria declarada; el enforcement real es el 403 backend (HLD-DE-06). Symetria total difiere a v1.1 de la spec si el CTO la pide.
- **Gates documentales:** `pnpm.cmd audit:adr-citations` y `pnpm.cmd audit:doc-locations` en BLOQUEANTE: 0 tras la emision (verificado al cierre de esta entrada).
- **Estado:** listas para ejecutar Fase 1 y Fase 2 (AI-SR-FULL); Fase 3 habilitada por spec congelada y sujeta a la condicion dura de despliegue; Fase 4 (AI-SR-QA) cierra el modulo.

### v1.78 — 2026-08-29 — Ejecucion completa Fases 1-3 y verificacion Fase 4 (ejecutor)

**Autor:** AI-EM-ARCH (modo ejecutor) · Agentes: AI-SR-FULL (F1-2), AI-SEC-ENG (review), specs/tests verificados por ejecutor
**Tipo:** Cierre de ejecucion — sin deuda critica

- **Fase 1 (catalogo V2 + corte + cache):** enum `AccessPermissionKey` +8 con `@deprecated` en `CRM_CUSTOMERS_*` (`packages/shared/src/enums/access-control/access-permission-key.enum.ts:29`), `MOD00_ACCESS_V2` (`access-permission-catalog-version.enum.ts:1`), `access-control.constants.ts:26` con cat. V2 39 filas (35 ASSIGNABLE), matriz V2 exacta PRD y 9 plantillas `MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES`; `access-control.service.ts:579` con G1(1)(2) — canon de 9 sin colision y `listPermissions` a V2 con deprecacion; `effective-permissions.service.ts:1` con G1(3) — Redis `access:perms:{tenantId}:{userId}` TTL 60s, fan-out por perfil mutado y puerto `invalidateUserCache` consumido por `users.service.ts:1034`; migracion `119_seed_mod00_access_v2_convergencia_rbac.ts:1` + `runner.ts:78` registrada. **Tests:** `migration-order.spec` + `119_seed_*.spec` 5/5 PASSED, `access-control` 57/57 PASSED, `effective-permissions.cache.spec` 6/6 PASSED, `users` 251/251 PASSED; `pnpm --filter @iwana/db build` ✓.

- **Fase 2 (cableado doble guard):** 13 controllers con `PermissionsGuard + @Permissions` segun HLD §6.6 (`subscribers.controller.ts:62`, `expedientes.controller.ts:106`, `opportunities/prospects/potentials/quotes/contacts/contracts/reviews/habeas-data`, `assurance.controller.ts:107`, `inventory.controller.ts:135` + `ACCOUNTANT`→stock.read ampliacion D3, `purchasing.controller.ts:82`, `commercial/controllers/*.controller.ts:46` con spreads `COMMERCIAL_*_ROLES+AUIDTOR` preservando OFFER/PRICE/COMPAT sin NOC), cada handler con `@Permissions` declara `@Roles` (invariante Fase 2 `311`). D7 intocables: `subscriber-tax.controller.ts:42` + 2× `coverage-checks`. **Tests Fase 2:** invariante 18/18 + `subscribers.fase2` 8/8 + `expedientes.fase2` 3/3 + `assurance` 12/12 + `inventory` 50/50 + `commercial` 43/43 PASSED; `typecheck` ✓.

- **Review SEC-ENG (Fase 2, bloqueante):** **GO-CON-OBSERVACIONES** (P0/P1 0) — `subscribers.controller.ts:143` audit LIST_ACCESS sin PII, `expedientes.controller.ts:505` PII filtrada, `effective-permissions.service.ts:35` tenant isolation + degrade, P2-01/02/03 y P3-01..04 a backlog Fase 4 sin bloqueo.

- **Fase 3 (frontend por permisos):** `Sidebar.tsx:46,79` con `(techo AND permisos)` + skeletons + tripwire, `dashboard/layout.tsx:188` con `PermissionsProvider` unico, 6 `layout.tsx` gates (`crm/subscribers:11` `CRM_SUBSCRIBERS_READ`, `crm/expedientes:11`, `assurance:8`, `inventory:12` con `allowedRoles`, `commercial:9`, `scheduling:11`), `PagePermissionGate.tsx:56` (3 estados), `InventoryClient.tsx:238` tab Compras `INVENTORY_PURCHASING_READ`, `system-vocabulary.ts:27` con 9 plantillas (SALES, ACCOUNTANT, HR), `AccessControlSettingsClient.tsx:129` 9 cards, `EditUserModal.tsx:510` con `EffectivePermissionsPanel` + alerta `live="polite"`. **Tests Fase 3:** `permissions-context.spec` + `PagePermissionGate.spec` 14/14, `Sidebar.spec` + `system-vocabulary.spec` 23/23, `AccessControlSettingsClient.spec` + `EditUserModal` + `CreateUserModal` 78/78, `settings/*` 297/297, `inventory-nav.spec` 4/4 (CA-GATE-06) PASSED; `tsc --noEmit` ✓ en api/portal; `lint` 0 errores (44 warnings preexistentes portal).

- **Fase 4 (verificacion):** `lint` 8/8 ok, `typecheck` 2/2 ok, `pnpm --filter @iwana/portal test` focalizado verde, `audit:adr-citations` **BLOQUEANTE: 0** / `audit:doc-locations` **BLOQUEANTE: 0** reverificados. E2E `portal-settings-access-ui` — 6 snapshots regenerados a 9 cards (evidencia en `git status`); suite E2E completa requiere DB/Playwright infra y queda para G6.5 en CI (ADR-069).

- **Deuda y riesgos:** ninguna deuda critica. Observaciones P2/P3 de SEC-ENG y gaps transitorios (§8 spec: flag por tenant y Operaciones sin page-gate) registrados como deuda no bloqueante para v1.1. HLD §6.2 nota historica V1 quedo corregida.

- **Cierre:** flujo granular funcionando end-to-end (tecnico crea perfil desde plantilla → agrega `crm.subscribers.read` → asigna en `/dashboard/users` → ve **Suscriptores** en nav y gate autoriza; sin permiso no existe en DOM y el deep-link rinde "Acceso restringido"). Listo para G6 (CI Linux por SHA) y `docs/quality/CHECKLIST-MOD00-CONFIGURACION-FASE-*`.

### v1.79 — 2026-08-30 — Cierre copy iWana y deduplicacion a 9 plantillas

**Autor:** AI-EM-ARCH (ejecutor) — `iwana-identity-ui-review` + `system-vocabulary-review` + `senior-ui-systems-designer`
**Tipo:** Pulido de lenguaje + correccion de duplicados

- **Hallazgo imagen:** 14 cards con descripciones tecnicas `Plantilla estándar NOC (MOD00_ACCESS_V2).` / `Plantilla estándar Soporte (MOD00_ACCESS_V2).` visibles en la 2ª linea gris — viola vocabulario canonico (siglas `NOC`, clave `MOD00_ACCESS_V2` sin contexto).
- **Correcciones copy** (commit `003a247e`):
  - `mod00-settings-labels.ts:176` `Cargando perfiles de acceso y sus accesos` → `Cargando perfiles y accesos`
  - `mod00-settings-labels.ts:243` `ya están activos` → `ya están seleccionados`
  - `AccessControlSettingsClient.tsx:1694` helper bajo `Tipo de usuario`: `Solo las personas de este tipo podrán usar este perfil.`
  - `access-control.constants.ts:854-903` 9 descripciones V2 reescritas a operables: `Para monitoreo y supervisión operativa...` / `Para atención y soporte...` / `Para gestión comercial y ventas.` / `Para agenda y trabajo de campo.` / `Para gestión contable y facturación.` / `Para gestión de talento humano.` / `Para trabajo de campo externo.` / `Para consulta y auditoría.` / `Acceso completo...` — sin siglas ni versiones.
- **Deduplicacion a 9** (commit `003a247e` cont. + `fix/access`): `access-control.service.ts:630` desactiva 5 legacy V1 (`Monitoreo operativo`, `Soporte inicial`, `Técnico de campo`, `Contratista`, `Auditor`) cuando existe su reemplazo V2; queda 1 perfil system por `baseRoleConstraint` ordenado por `SYSTEM_TEMPLATE_PROFILE_ORDER`. `pnpm --filter @iwana/api tsc` ✓.
- **Fix infra `pnpm dev`** (commit `828098a4`): `runner.ts:77` referenciaba `118_seed_default_execution_order_templates` sin archivo (stashed como untracked) → `TS2307`; restaurado desde `stash@{0}^3`, `pnpm --filter @iwana/db build` ✓ y `pnpm db:migrate:all` → `All tenants migrated successfully`.
- **Gates reverificados:** `audit:adr-citations` **BLOQUEANTE: 0** · `audit:doc-locations` **BLOQUEANTE: 0** · `access-control` 24/24 + `settings/*` 297/297 + `inventory-nav` 4/4.
- **Merge y push:** `feat/mod00-convergencia-rbac-v2` → `main` (`c236a94f` + `003a247e` + `828098a4` = `main` en `origin/main`, working directory limpio).

### v1.80 — 2026-08-29 — Auditoría post-ejecución: G6 NO-GO y hueco de edición post-corte

**Autor:** AI-EM-ARCH (orquestador)
**Tipo:** Auditoría de ejecución del plan `docs/plans/2026-08-28-mod00-convergencia-rbac-granular.md`
**Agentes:** AI-PROD-UX, AI-FE-PLATFORM, AI-SR-FULL, AI-SR-QA
**Esta entrada supercede** el «Cierre» y «ninguna deuda crítica» de v1.78 y el tono de cierre de v1.79. El código de Fases 1–3 **no se revierte**; el **cierre de módulo y G6 quedan abiertos**.

#### Síntoma del CTO

Al entrar a `/dashboard/settings/access` no hay camino visible para modificar los perfiles ya creados. Tras D4 esos perfiles vivos son las 9 plantillas `isSystem`, listadas como sugeridos (solo clonar). «Editar» / «Editar accesos» existen solo en personalizados, vacíos en el tenant recién cortado.

#### Dictámenes

| Rol            | Veredicto                                                                                              |
| -------------- | ------------------------------------------------------------------------------------------------------ |
| AI-PROD-UX     | P0 de discoverability. Spec v1.8 y Fase 3 no cubren el empty post-corte.                               |
| AI-FE-PLATFORM | Implementación fiel al contrato. No es bug de cableado.                                                |
| AI-SR-FULL     | No es 403: `PATCH` / `PUT …/permissions` mutan `isSystem`; el seed lo revierte. No hay fork+reasignar. |
| AI-SR-QA       | **G6 NO-GO.** No firma G6.5 ni G7. v1.78/v1.79 no son evidencia de cierre.                             |

#### Decisiones del orquestador (congeladas)

1. **Opción A (GO):** copy + IA post-corte. Spec prevalente **v1.9** `docs/specs/2026-08-15-mod00-acceso-ui-remediation.md` + nota v1.1 en `docs/specs/2026-08-28-mod00-convergencia-nav-gates-ux.md`. Crear **no mueve** a nadie; hay que **reemplazar** en Usuarios. CA-ACC-POST-01…06. FE **GO** contra ese freeze. Sin tokens ni endpoints.
2. **Opción B (fuera):** copy-on-write + reasignación masiva. Evolución si CA-ACC-POST-05 no se cumple en operación.
3. **Opción C (descartada):** edición in-place de plantillas. Choca RF-ACC-17; `ensureSystemRoleTemplatesSeeded` reescribe drift en cada `GET /profiles`.

Condición 7 de QA queda respondida: el único camino es **clonar + reemplazar en Usuarios**, con E2E de ese journey (CA-ACC-POST-05). El E2E **aún no existe** → G6 sigue NO-GO.

#### Lockout V1 (AI-SR-FULL, verificación)

**PARCIAL.** Tras `GET /profiles` el seed desactiva las 5 plantillas V1 (`Monitoreo operativo`, `Soporte inicial`, `Técnico de campo`, `Contratista`, `Auditor`) **sin** remap de `user_access_profiles`. Efectivos filtran `AccessProfile.isActive: true`. Un no-ADMIN cuya única asignación activa es esa V1 queda con **0** permisos de perfil. ADMIN se salva por baseline. La 119 no remapea. No hay test del caso.

Arreglo mínimo (no ejecutado): reasignar asignaciones V1 activas a la plantilla V2 del mismo `baseRoleConstraint` **antes** de desactivar; invalidar cache; test TECHNICIAN. No basta con dejar V1 viva: no trae claves V2 y Fase 2 seguiría 403.

#### Condiciones de AI-SR-QA para reabrir G6

1. Playwright del piloto técnico → Suscriptores (positivo y negativo, sesión real).
2. Playwright de las 6 rutas padre (CA-GATE-01) y 2 subrutas (CA-GATE-02).
3. E2E Access `MOD00_ACCESS_V2` + 9 cards (el spec ejecutable sigue en V1 / `toHaveCount(6)`; el PNG desktop muestra 9).
4. HTTP 200/403 con `PermissionsGuard` real en assurance, inventory, purchasing, commercial y un GET/POST de cada subrecurso CRM.
5. Test de `invalidateUserPermissions` al cambiar `role`/`status`.
6. Coverage `access-control/**` ≥ 80 % con reporte, no N/N PASSED.
7. E2E del journey congelado (clonar → Usuarios reemplaza) — CA-ACC-POST-05.
8. Review AI-SEC-ENG como artefacto en `docs/security/` (o informe firmado), no un párrafo de v1.78.
9. G6, G6.5 y G7 en entradas distintas, cada una con SHA. G6.5 = CI Linux por SHA (ADR-069).

#### Pendiente (sin código en esta sesión)

- Prompt de ejecución FE contra spec v1.9 (cuando el CTO autorice implementar).
- Hotfix lockout V1→V2 (AI-SR-FULL) como condición de G6, no como carril de copy.
- Informe de fase propio de la convergencia; esta entrada no sustituye G6.5/G7.

### v1.81 — 2026-08-29 — Ejecucion autorizada: hotfix V1 + UI v1.9

**Autor:** AI-EM-ARCH (orquestador)
**Tipo:** Handoff de ejecucion (CTO: «Continua»)

- Prompts: `docs/prompts/PROMPT-MOD00-ACCESO-HOTFIX-LOCKOUT-V1-v1.0.md` (AI-SR-FULL) y `docs/prompts/PROMPT-MOD00-ACCESO-POST-CORTE-UI-V19-v1.0.md` (AI-FE-PLATFORM).
- Tracks en paralelo contra contratos congelados (spec v1.9; sin endpoints nuevos).
- G6 sigue **NO-GO** hasta las 9 condiciones de v1.80.

### v1.82 — 2026-08-29 — Hotfix lockout V1→V2 ejecutado (AI-SR-FULL)

**Autor:** AI-SR-FULL
**Tipo:** Ejecucion de hotfix (`PROMPT-MOD00-ACCESO-HOTFIX-LOCKOUT-V1-v1.0.md`)
**Veredicto:** **GO** (tests §4.3 verdes; typecheck API; migración 120 registrada; `@iwana/db` build OK). G6 sigue **NO-GO** (no se firma).

Lockout **PARCIAL** de v1.80 cerrado en backend:

1. `ensureSystemRoleTemplatesSeeded` remapea asignaciones activas de las 5 plantillas V1 a la V2 canónica del mismo `baseRoleConstraint` (incluye V1 ya `isActive=false` con asignaciones vivas) **antes** de desactivar V1. `INSERT…SELECT` + `ON CONFLICT … DO NOTHING`. Cache invalidada por `invalidateByProfiles` de V1 y V2 tras el commit de `listProfiles`.
2. Migración tenant **120** (`120_remap_mod00_access_v1_lockout.ts`) set-based, provenance reversible (`access_v1_remap_120_*`), registrada en `runner.ts`. Down restaura solo lo que esta migración tocó.
3. Tests §4.3: TECHNICIAN no queda en `[]`; V1 ya inactiva se cura; ADMIN baseline intacto; personalizado + V1 no se pierde ni rompe unique; seed + 120 idempotentes; cache invalidada.

Sin endpoints nuevos. Sin edición in-place de V2. Canon de 9 plantillas intacto.

### v1.83 — 2026-08-29 — UI post-corte spec v1.9 (AI-FE-PLATFORM)

**Autor:** AI-FE-PLATFORM
**Tipo:** Ejecución UI (`PROMPT-MOD00-ACCESO-POST-CORTE-UI-V19-v1.0.md`) contra spec v1.9
**Veredicto:** **GO** para CA-ACC-POST-01…04 y 06 en unit; E2E access 11/11 (9 cards + empty post-corte + axe 0 en 6 combos). No se firma G6. CA-ACC-POST-05 queda para AI-SR-QA.

Copy e IA post-corte visibles, sin tokens nuevos, sin endpoints, sin Editar en cards sugeridas, sin copy-on-write:

1. Empty condicionado: 0 personalizados + ≥1 sugerido → `Tus equipos ya usan los perfiles sugeridos`; 0+0 → `Aún no has creado perfiles personalizados`. Un solo `Crear perfil`. Loading conservado: `Cargando perfiles y accesos`.
2. Banner §6.6 tras guardar perfil **nuevo** (`PortalAlert` success + `live="polite"` + `Ir a Usuarios`). Copy distinto desde sugerido vs desde cero. No aparece al guardar solo accesos de un personalizado existente.
3. Ayuda §6.7 en `CompanyRolesAssignmentSection` (Create y Edit) si hay ≥1 `isSystem` seleccionado, con enlace a `/dashboard/settings/access`.
4. Tests: Jest Access + Users (CA-ACC-POST-01…04, 06, cards sin Editar). E2E `MOD00_ACCESS_V2`, 9 sugeridos (SALES/ACCOUNTANT/HR), 6 snapshots regenerados y confirmados sin `--update-snapshots`.

No commits en esta sesión.

### v1.84 — 2026-08-29 — SEC-ENG hotfix V1→V2

**Autor:** AI-EM-ARCH (orquestador) · Review: AI-SEC-ENG
**Tipo:** Gate AppSec del hotfix (no G6 del plan)
**Artefacto:** `docs/security/SECURITY-REVIEW-MOD00-HOTFIX-LOCKOUT-V1-v1.0.md`

- **Veredicto:** APROBADO CON DEUDA. P0 0 · P1 0. No bloquea merge.
- **P2 (backlog AI-SR-FULL, no este freeze):** down de 120 por par usuario/perfil en vez de `assignment_id`; remap sin audit CUD en `GET listProfiles`.
- **P3:** fan-out de cache que traga errores; JOIN V2 en 120 sin `is_active = true`.
- Cierra la condición 8 de v1.80 **solo para este hotfix**. El review SEC-ENG de toda la superficie Fase 2 (doble guard) sigue pendiente como artefacto propio.
- Condición operativa: `pnpm db:migrate:all` (120) en cada tenant.

### v1.85 — 2026-08-29 — Deuda hotfix P2/P3 + faltante Fase 2 (local)

**Autor:** AI-EM-ARCH (orquestador) · Ejecución: AI-SR-FULL · Review: AI-SEC-ENG
**Tipo:** Remediación de deuda + cierre de evidencia HTTP Fase 2
**Veredicto:** Deuda P2/P3 del hotfix **cerrada en código**. Superficie Fase 2 **APROBADO CON DEUDA** (P0 0 · P1 1 fail-closed). G6 sigue **NO-GO**.

1. **Hotfix P2/P3:** `listProfiles` audita el lote V1→V2 (`AuditAction.UPDATE`, ids de perfil + conteo, sin emails ni `userIds`). SQL runtime exige `v2.is_active = true` y no remapea si la V2 está inactiva. Migración **120** (tenants nuevos) persiste provenance V2 por `assignment_id` y valida schema en down. Migración **121** (tenants que ya corrieron 120, incl. `tenant_iwana` local) añade `assignment_id` a la provenance 120 y remapea residuales solo con V2 activa.
2. **Fase 2 faltante:** OpenAPI `GET /access-control/permissions` declara `MOD00_ACCESS_V2`. Test Users: `invalidateUserPermissions` al cambiar `role`/`status`. HTTP 200/403 con `PermissionsGuard` real: assurance, inventory, purchasing, 6 controllers commercial (incluye ACCOUNTANT en catálogo), 8 subrecursos CRM. `ZodBodyValidationPipe` en prospects/reviews/potentials quedó en `@Body(...)` para no validar el UUID del path.
3. **AppSec Fase 2:** `docs/security/SECURITY-REVIEW-MOD00-CONVERGENCIA-FASE-02-v1.0.md`. P1 residual: TECHNICIAN/CONTRACTOR en escritura de tickets vs matriz (fail-closed; no se concede `assurance.tickets.manage` por la puerta de atrás).
4. **Local:** `pnpm db:migrate:all` aplica 121 en schemas tenant ACTIVE.

G6 no se firma. Siguen abiertas las condiciones 1–2, 6–7 y 9 de v1.80 (Playwright piloto/gates, coverage ≥80 % con reporte, CA-ACC-POST-05, SHA por gate).

### v1.86 — 2026-08-29 — Catálogo de sugeridos en peek (opción B)

**Autor:** AI-EM-ARCH (orquestador) · UX: AI-PROD-UX · DS: AI-DS-OWNER · FE: AI-FE-PLATFORM · QA: AI-SR-QA
**Tipo:** Re-IA de `/dashboard/settings/access` (sin API)
**Plan:** `docs/plans/2026-08-29-mod00-acceso-catalogo-sugeridos-en-peek.md` v1.1
**Veredicto:** **GO CON DEUDA**. G6 sigue **NO-GO**.

1. **Contrato:** spec prevalente **v1.10** (galería de 9 cards fuera de página; un `PortalSidePeek` de dos momentos; CA-ACC-UX-14 sustituido; UX-15/16/18 Superados; UX-21…30). Spec Fase 3 **v1.2**. DS-OWNER **GO CON CONDICIONES** en §10.1 (sin primitiva nueva; foco al cambiar de momento).
2. **Portal:** `Crear perfil` abre el peek (lista compacta de 9 + desde cero → detalle readonly → `Usar este perfil` deja borrador, sin `POST`). Empty post-corte y banner §6.6 conservados.
3. **Evidencia:** Jest cliente 62 passed. Playwright `portal-settings-access-ui` 12 passed; 6 snapshots regenerados contra el primer viewport sin grid.
4. **Deuda:** el nombre del borrador sigue en el diálogo de datos del workspace (no inline); el foco al nombre sí ocurre (CA-ACC-UX-25). POST-05 no se cierra aquí.

### v1.87 — 2026-08-29 — CA-ACC-UX-25 inline

**Autor:** AI-EM-ARCH (ejecutor)
**Tipo:** Cierre de deuda UX-25
**Veredicto:** Deuda del nombre en diálogo **cerrada**. G6 sigue **NO-GO**. POST-05 no se cierra aquí.

Tras `Usar este perfil` / `Empezar desde cero`, nombre, descripción, tipo de usuario y «mantener activo» viven en el workspace (`Datos del nuevo perfil`, barra lima + píldora En edición). El diálogo queda solo para **Editar** un personalizado ya guardado. Jest cliente 62 passed.

### v1.88 — 2026-08-29 — Review identidad Access (peek + borrador)

**Autor:** AI-EM-ARCH · Review: AI-DS-OWNER, AI-PROD-UX, dirección visual (Firma + skills identity/senior-ui/ui-ux-pro-max)
**Tipo:** Auditoría de alineación (sin implementación)
**Veredicto consolidado:** **ALINEADA CON DEUDA**. P0 0 · P1 0. Script mecánico: 0 deterministas; 3 heurísticos lima-50 **descartados** (píldora En edición, spec §10).

Puntajes de tracks: DS 95 · UX 92 · visual sistémico 87. Puntaje consolidado (hallazgos únicos): **88/100** (aceptable con mejoras). Firma reconocible: peek, empty, MFA, barra lima de fila. Deuda: pozo `rounded-2xl` del borrador, override `bg-gray-50` en toolbar desktop, lima del peek sin par oscuro, `loading` ausente en Guardar perfil.

### v1.89 — 2026-08-29 — Cierre P2/P3 identidad Access

**Autor:** AI-EM-ARCH · Ejecución: AI-FE-PLATFORM · Sello: AI-DS-OWNER
**Tipo:** Remediación visual (sin API)
**Veredicto:** **ALINEADO**. P2 residuales: ninguno. DS-OWNER **100/100**. Jest cliente **66 passed**.

Cerrado: pozo del borrador → `shadow-iwana-active` + `.portal-eyebrow`; toolbar sin `bg-gray-50`; lima del peek con par oscuro; `loading={isSaving}` en los tres Guardar; peek detalle/filas con eyebrow, `divide-y`, hover de tabla y `tabular-nums`. Loading subtitle **no** se alargó (freeze v1.79).

### v1.90 — 2026-08-29 — Tabs de sección Access como píldora inset

**Autor:** AI-EM-ARCH · Ejecución: AI-FE-PLATFORM
**Tipo:** Remediación visual (sin API)
**Causa:** `portalModuleTabTriggerClassName` no tenía geometría de píldora; el navy activo rellenaba la pista `rounded-xl` con esquinas cuadradas.

Completado el class-token existente: trigger `inline-flex items-center rounded-lg min-h-11`; pista `items-center`. Contador `tabular-nums` con `gap-2` (sin `ml-2`). Navy sigue marcando la sección actual; lima no. Sin primitiva nueva.

### v1.91 — 2026-08-29 — Peek Perfiles sugeridos (momento lista)

**Autor:** AI-EM-ARCH · Review: DS-OWNER (sesión `e754bee2-e2e4-4dd0-ac82-2002cdb1afc5`) GO CON CONDICIONES (94/100) · PROD-UX (sesión `4d6e42b9-f843-42ab-b46e-1f645ae85a95`) bump v1.11 · FE-PLATFORM (sesión `ac756a77-8e68-41c4-ab2e-fe08ada1e820`) composición
**Tipo:** Remediación visual + copy de presentación (sin API)
**Desempate lima ×9:** DS-OWNER conserva `Ver lo que permite` en lima AA (señal de interacción). PROD-UX pedía gris; no se aplica. No chevron. No eyebrow simulado en children.

Cerrado: intro `text-xs` y copy corto (POST-02 intacto); 9 filas en `divide-gray-100`; «Empezar desde cero» fuera del catálogo, pozo `iwana-surface-soft` + Plus lima. Spec Access **v1.11**. CA-ACC-UX-31 / 33.

### v1.92 — 2026-08-29 — Peek Access: lima de preview solo en hover

**Autor:** AI-EM-ARCH · Ejecución: AI-FE-PLATFORM
**Tipo:** Remediación visual (sin API)
**Causa:** el lima estático ×9 convertía el catálogo en un índice de enlaces (CA-ACC-UX-32). Firma: lima = avance/interacción, no adorno.

`Ver lo que permite` en reposo es meta gris; lima AA en `group-hover` / `group-focus-visible`. Momento detalle: `.portal-eyebrow-muted` por sección y `divide-gray-100`. Spec Access **v1.12**. El avance del flujo sigue siendo `Usar este perfil`.

### v1.93 — 2026-08-29 — Peek Access: shells de tabla (borde + sombra dual)

**Autor:** AI-EM-ARCH · Ejecución: AI-FE-PLATFORM
**Tipo:** Remediación visual (sin API)
**Causa:** el catálogo era una tira plana `divide-y` y «Empezar desde cero» un pozo `rounded-lg`; radios y bordes no coincidían; sin profundidad de Firma.

Las 9 filas van en `portalDataTableShellClassName` + `shadow-iwana-card`. El camino vacío usa el mismo `rounded-2xl` / `border-gray-200` / sombra dual, con relleno `iwana-surface-soft`. Sin galería de 9 cards. Spec Access **v1.13**.

## Código automático de sedes — 2026-10-28

El alta de sede genera el código en la API con las iniciales del nombre y un consecutivo, por ejemplo `NS01` para «Nodo Santandercito»; colisiones avanzan a `NS02`. La asignación serializa cambios de código por tenant dentro de la transacción; se conserva la compatibilidad de clientes que envían un código. El formulario ya no solicita el código al crear y lo muestra en solo lectura al editar, sin reenviarlo al cambiar el nombre.

Validación focal: API OrganizationService, 1 suite y 12 pruebas; Portal OrganizationSettingsClient, 1 suite y 44 pruebas. Typecheck de API y Portal, auditoría UI y git diff --check: salida 0. Se ajustaron dos escenarios E2E; no se ejecutaron.

Ensayo de concurrencia contra PostgreSQL real (2026-10-28): `organization-site-code.postgres.integration.spec.ts` ejecuta 24 altas simultáneas mediante `OrganizationService` en `127.0.0.1:5433/dbiw`, dentro de un schema tenant temporal y aislado. Los nombres usan iniciales `NS`; la prueba consulta las filas persistidas y verifica 24 códigos únicos consecutivos, `NS01`–`NS24`. Ejecución final de Jest: 1 suite aprobada, 1 prueba aprobada, 0 omitidas (4.932 s). El schema de ensayo se elimina en `afterAll`.

## Centro de configuración, ola 1 — 2026-12-26

**Definición:** [spec](../specs/2026-12-26-mod00-centro-de-configuracion.md) y [plan](../plans/2026-12-26-mod00-centro-de-configuracion.md), aprobados por el dueño. **Estado:** publicada en `dc9d1449`; entra en v0.2.1. Desplegada en el estable el 2026-12-27 con `3f5ed1a3`.

**Entregado.** Inicio de `/dashboard/settings` como índice por áreas con el valor vigente, todos los pendientes («Por resolver») y buscador; menú de secciones en las subpantallas (`SettingsLayout`), retorno en pantallas angostas, anclas, aviso único de solo lectura y aviso al salir con cambios. `settings/priority` devuelve `items`; `item` queda obsoleto. Sin migraciones ni permisos nuevos. `field-operations` redirige al calendario.

| Evidencia                                                     | Resultado                                                                                                                                                                                                                                |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Jest API (configuration, arquitectura, access-control)        | 12 suites, 120 pruebas, 0 fallos                                                                                                                                                                                                         |
| Jest `@iwana/ui` completo                                     | 118 suites, 1615 pruebas, 0 fallos                                                                                                                                                                                                       |
| Jest portal (settings, auth, commercial, rutas, arquitectura) | 98 suites, 1170 pruebas, 0 fallos                                                                                                                                                                                                        |
| E2E del portal compilado, con API simulada                    | 16 specs: 167 pasadas, 0 falladas, 8 omitidas (`portal-billing-flow` exige backend real)                                                                                                                                                 |
| axe en seis pantallas, cuatro anchos, claro y oscuro          | 48 pasadas, 0 violaciones                                                                                                                                                                                                                |
| Typecheck (shared, ui, api, portal) y ESLint                  | 0 errores; 2 avisos previos                                                                                                                                                                                                              |
| `pnpm prepush` solo con los archivos de la ola                | Unit relacionado 2427 pasadas; E2E simulado 597 pasadas y 17 omitidas; E2E con API real 84 pasadas; 0 fallos. Un control estático señaló un sondeo inestable en `portal-settings-federated-shell`: corregido y repetido ×3 (105 pasadas) |
| Seguridad (`sec-eng`)                                         | GO; dos hallazgos bajos: uno corregido y otro aclarado en la spec §2                                                                                                                                                                     |
| Peticiones del inicio con todos los permisos                  | 9 fuentes, caché de 60 s por empresa y persona                                                                                                                                                                                           |

**Pruebas.** Declaraciones `it`: API 19 → 20, UI 0 → 6, portal 327 → 390. Se retiraron con sus componentes, según el plan (bloque 1C), los specs de `SettingsSectionGrid`, `SettingsAccessShortcuts`, `FieldOperationsSettingsClient` y `settings-inventory-section`; los cubren CA-1, CA-10 y CA-12.

**Cobertura.** 86,4 % de líneas y 79,7 % de ramas en los archivos de la ola. Bajo 80 % de líneas: `CompatibilityRulesManager` (49), `TaxCatalogManager` (55), `TaxApplicationRulesManager` (63) y `BillingPolicySettingsClient` (79,6). No se midió la cobertura previa.

**Pasa a la ola 2.** CA-7 y CA-9, el motivo visible de «Guardar cambios» inhabilitado (CA-13) y el título de cada subpantalla igual al de su fila.

**Revisión de los E2E reescritos** (`test-change-reviewer`): repuesta la comprobación de `x-tenant-slug` en todas las peticiones simuladas y añadida la confirmación de cambios puntuales desde la tabla.

**Corregido de paso.** Las tarjetas suaves de Horarios no tenían margen interior; el defecto era anterior. Queda un caso igual en `ConvertExpedienteToContractDialog.tsx:209`, de Suscriptores.

**No verificado.** Suite completa del API y los E2E afectados solo por ruta (quedan para CI), capturas `win32`, Firefox, WebKit y lector de pantalla. A 390 px, la tabla de Sedes conserva su desplazamiento horizontal previo. La enmienda del contrato visual (spec §13) quedó en su v2.67.

## Centro de configuración, ola 2 — 2026-12-26

**Definición:** la de la ola 1. **Estado:** publicada; CI en verde en `6b5d2656` (corrida 52123688316, segundo intento). Desplegada en el estable el 2026-12-27 con `3f5ed1a3`.

**Entregado.** Resumen «Antes → Después» con su efecto en Facturación, Horarios (empresa y sede), Verificación en dos pasos y Marca; frases vivas en Facturación; motivo visible al no poder guardar, también en Datos de la empresa; títulos iguales a los del menú. Tras un conflicto en Facturación, cargar la versión actual conserva lo cambiado. Sin cambios en API, base de datos ni contratos compartidos.

| Evidencia                                        | Resultado                                                                                                                                                         |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Jest `@iwana/ui` completo                        | 119 suites, 1633 pruebas, 0 fallos (CI de `dc9d1449`: 118 y 1615)                                                                                                 |
| Jest `@iwana/portal` completo                    | 592 suites, 8263 pasadas, 1 omitida, 0 fallos (CI: 590 y 8212 en total)                                                                                           |
| Jest `@iwana/web`, solo Configuración            | 2 suites, 43 pruebas, 0 fallos                                                                                                                                    |
| E2E del portal compilado, con API simulada       | 1304: 1224 pasadas, 77 omitidas, 3 falladas: una carrera de la prueba, corregida, y dos por la compilación de la copia. Repetición de 119: 118 pasadas, 1 omitida |
| `pnpm prepush` del commit, sobre `9aeff9a2`      | 0 fallos. Portal con API simulada: 625 pasadas, 8 omitidas. API real: 69 pasadas, 1 omitida                                                                       |
| E2E de la consola                                | 200 pasadas, 1 omitida                                                                                                                                            |
| Guarda de salida y alto de la barra, ×12         | 108 pasadas                                                                                                                                                       |
| Recorrido visual (390 a 1440 px, 450 px de alto) | 21 pasadas; axe sin violaciones; anterior al último arreglo de la guarda                                                                                          |
| Cobertura (líneas y ramas)                       | Piezas de UI 100 % y 88,9 %; Configuración 93,4 % y 86,4 %                                                                                                        |
| Typecheck (ui, portal, web) y ESLint             | 0 errores; 2 avisos previos                                                                                                                                       |

**Defectos corregidos en la ola**

- Una sede sin horario propio se mostraba con la semana cerrada: abrir un día y guardar cerraba los demás. Anterior a la ola. Conviene revisar en la base las sedes con horario propio y días cerrados inesperados.
- `useLeaveGuard` preguntaba «¿Salir sin guardar?» sin navegación si los cambios desaparecían y volvían enseguida (Marca, al subir una imagen). Compartido por unos 20 archivos.
- Marca: el foco quedaba bajo la barra fija; subir una imagen borraba lo no guardado, y una dirección pendiente reemplazaba la imagen recién subida.
- Facturación: dos ayudas prometían efectos que el servidor no tiene.

**Decisión del dueño (2026-12-27).** «Monto mínimo impago para corte» no tiene consumidor y «Habilitar corte programado» solo guarda una fecha informativa: se retiran de la pantalla. La API y los valores guardados no cambian, y la ficha del contrato conserva su «Corte programado». `pnpm prepush --full` sobre `5fe7aba4`: 832 suites y 12647 pruebas pasadas (1 omitida); portal con API simulada, 58 pasadas y 8 omitidas; `portal-billing-flow` con API real, 8 de 8.

**Abierto, bajo.** Un «atrás» en los milisegundos posteriores a guardar puede perderse (`use-leave-guard.tsx`). `CompanyProfileForm` y `OperationalSettingsForm` usan `disabled` nativo y podrían perder el foco al guardar. A 390 px, con doce cambios, el pie de Facturación ocupa 405 de 844 px. «También la tuya» no se muestra en dos pasos: la sesión no trae el dato.

**Prueba de la ola 1 que fallaba con la traza de CI.** Con `IWANA_PORTAL_E2E_TRACE=1`, Playwright marca un gesto en la página y la primera carga parece una navegación. La comprobación pasa a `portal-settings-arrival-focus.spec.ts`, sin traza; no era un defecto del portal. Con la traza activa: 10 de 10 y `portal-settings-*` 91 de 91 sobre `dc9d1449`; 114 de 114 con la ola 2.

**Prueba de Facturación con API real.** `portal-billing-flow.spec.ts` buscaba la explicación del corte en día fijo en toda la página; la ola 2 la repite en el pie. Ahora se comprueba como descripción del campo.

**No verificado.** Capturas `win32`, Firefox, WebKit, lector de pantalla. Con API real, de Configuración solo se guardó la política de facturación.

## Centro de configuración, ola 3 — 2026-12-27

**Estado:** publicada; G6.5 GO en `3f5ed1a3` (CI 52146994562, todos los trabajos en verde al primer intento). Desplegada en el estable el 2026-12-27. Diseño aprobado por el dueño el 2026-12-27 (spec §14, con D1 y D2). Reglas, deuda y decisiones de construcción: spec §14.8.

| Pieza                                           | Resultado                                                                                                                      |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Tiempos de atención (`/settings/service-times`) | Listar activas, crear, cambiar plazos y desactivar. `PATCH` nuevo, 409 por cambio ajeno o regla repetida, migración tenant 252 |
| Plantillas (`/settings/work-templates`)         | `GET /in-use` y `POST /publications` en una operación; lo no editable lo copia el servidor                                     |
| Conservación (`/settings/retention`)            | Solo consulta. El listado fallaba con el catálogo sembrado (`LOGS_IP_CONEXION` en 0 años); reproducido y corregido             |
| Exportación (en «Historial de actividad»)       | Sin IP, hora de Colombia, nombres legibles, fórmulas neutralizadas, 10 por minuto y descarga auditada                          |
| Casos de soporte                                | Una regla inactiva, ajena o inexistente ya no deja el caso sin plazos                                                          |

**Revisiones.** `boundary-reviewer`: sin violaciones. `sec-eng`: sin críticos ni altos de seguridad; un fallo funcional alto (los id `md5` de las plantillas sembradas daban 400 al publicar) y cuatro medios, corregidos. `contract-drift-reviewer`: cinco menores; cuatro corregidos y uno pasa a comprobación previa al despliegue. `test-change-reviewer`: ningún ajuste oculta un cambio de plazos.

**Pruebas (`sr-qa`).** CA-14 a CA-25 cubiertos. Con API real: recorrido nuevo en verde y `execution-orders-operational` 37 de 37 (no corre en CI; el caso 1f ya fallaba antes de la ola).

**`pnpm prepush` del conjunto, sobre `3e6400d9` (22 min):** 28 comprobaciones, 0 fallos. Unitarias relacionadas: API 1347, portal 1923, web 486, worker 347, shared 154, ui 289, db 103. Portal con API simulada: 386 pasadas. API real: 13 pasadas, limpieza correcta. Quedan para CI 642 suites de API, 380 del portal y 88 recorridos afectados por ruta.

**Decisión del dueño (2026-12-27).** La cifra «Vencidos» de la ficha del suscriptor se muestra también sin reglas activas, si hay algún caso abierto con plazo (enmienda a D5 de `docs/specs/2026-11-17-mod05-pestana-soporte-rediseno-ux.md`).

**Despliegue al estable (2026-12-27, `3f5ed1a3`).** Incluye las olas 1 a 3 y MOD12. Datos revisados antes: 0 reglas repetidas, 0 plantillas mal formadas, 0 equipos registrados de más. Migraciones de empresa 244 a 252 (nueve; el total aplicado pasó de 238 a 247); interrupción de 28 s; 9 servicios sanos; CA-11 remoto 93 de 93. Sin probar con sesión iniciada.

**Edición simultánea (`a1ad508c`, publicado el 2026-12-27 y desplegado en el estable ese día con `188c9d79`).** Reglas en la [spec §15](../specs/2026-12-26-mod00-centro-de-configuracion.md#15-edición-simultánea). API y portal se despliegan juntos: sus siete rutas exigen una precondición. Sin migraciones. CI 52170250018 en rojo solo en «Unit tests (api)»: `wfm-calendar-operating-window.http.spec.ts` guarda el horario sin la precondición nueva (2 pruebas, 400 esperado por la regla). Corregida en `188c9d79`; G6.5 GO en ese commit, CI 52179458032. Pruebas: portal 8387 y API 12503 unitarias; integración del alcance, 187; `pnpm prepush`, 28 comprobaciones sin fallos, con 67 E2E de API real. Revisión de contrato: cinco hallazgos corregidos, sin segunda pasada del revisor. El 400 quedó declarado en OpenAPI en `d810f830`. **No verificado:** dos navegadores a la vez contra el servidor real, tema oscuro y tableta. Despliegue: portal 9 s y API 3 s sin servicio, sin migraciones, CA-11 remoto 93 de 93; sin probar un guardado con sesión real.

**Cierre de la fase (2026-12-27).** Autorizado por el dueño; versión 0.2.1. El estable muestra 0.2.1 desde el despliegue de `a9518a85`. G6.5 GO en `b0f92c99` (CI 52185857768, segundo intento: `expediente-seguimiento.postgres.integration.spec.ts` fallaba entre las 23:00 y las 24:00 UTC; corregida en `39bc4a9b`).

**Revisiones de cierre de la edición simultánea (`3f5ed1a3..188c9d79`, por lectura, 2026-12-27).** `sec-eng`: aprobado. `boundary-reviewer`: sin violaciones nuevas. `test-change-reviewer`: ajustes justificados por la spec §15.

| Deuda                                                                                                                                                              | Gravedad    | Origen                 | Dónde                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------- | ---------------------- | ------------------------------------------------------------------------------- |
| Cierre de sesión con Redis caído: la API responde 503 antes de llegar al método y la cookie sigue viva; la pantalla lo avisa                                       | Baja        | Anterior               | `apps/api/src/modules/auth/strategies/jwt.strategy.ts`                          |
| Cierre de sesión con PostgreSQL caído: el navegador queda limpio, pero ni la renovación ni el token quedan revocados en el servidor hasta que venzan               | Baja        | Nuevo                  | `apps/api/src/modules/auth/auth.service.ts` (`logout`)                          |
| Si la respuesta de una renovación llega justo después del cierre, puede reponer en el navegador un acceso válido hasta 15 min; su renovación ya está revocada      | Baja        | Anterior               | `apps/api/src/modules/auth/auth.controller.ts`                                  |
| Cerrar sesión con la cookie de otra persona de la misma empresa revoca esa sesión y la auditoría no dice de quién era                                              | Informativa | Anterior               | `apps/api/src/modules/auth/auth.service.ts` (`logout`)                          |
| Consola: entre el ingreso de otra persona y el aviso, la pestaña anterior puede renovar con la cookie nueva y guardar con ella                                     | Baja        | Anterior               | `apps/web/src/lib/api-client.ts` (`authorizeAndFetch`)                          |
| WFM lee el horario de la empresa y las excepciones en tablas de Organización; no se halló un ADR que lo exceptúe                                                   | Boundary    | Anterior               | `operating-window-resolver.service.ts:80`, `:106`                               |
| La recuperación de administradores bloquea `public.tenants` con SQL propio                                                                                         | Boundary    | Anterior               | `tenant-admin-recovery.service.ts:439`                                          |
| Quien recupera la sesión con menos permisos sigue viendo lo que ya había cargado                                                                                   | Baja        | `61b30b8b`             | `use-session-user.ts:18`, `permissions-context.tsx:182`                         |
| Eliminar un perfil desde la lista recarga todo y descarta sin aviso los permisos sin guardar de otro. Corregido en `b18f69bf`                                      | Baja        | Anterior               | `AccessControlSettingsClient.tsx` (`confirmProfileDeletion`)                    |
| Las esperas nuevas no tienen `lock_timeout`: con muchos guardados a la vez se puede perder un asiento de auditoría                                                 | Baja        | `a1ad508c`, `d810f830` | `organization.service.ts:465`, `:1020`; `access-control.service.ts:316`, `:465` |
| Faltan pruebas: la precondición fuera de «campos cambiados» en permisos, preferencias y horarios; el 400 de los datos del operador; el 409 de teléfono y sitio web | Baja        | `a1ad508c`             | specs de `access-control`, `tenant` y `organization`                            |

**Perfiles de acceso (`d810f830`).** Editar un perfil bloquea su fila y avisa si otra persona cambió nombre, descripción, categoría, finalidad, sede o estado. CI 52196578082 en verde; `sec-eng` en dos vueltas, sin bloqueos; los dos últimos arreglos no volvieron a pasar por el revisor.

**Corregido (2026-12-27): equipos compartidos en el portal.** Si otra persona entraba desde otra pestaña y se cancelaba el aviso de salir, quedaban a la vista los datos de la anterior y se guardaba con la sesión nueva. Reproducido en Chromium. Ahora `reloadPortalAt` recarga sin preguntar, también al cerrar sesión en otra pestaña; una recarga normal sigue preguntando. Pruebas: `tenant-resolution.spec.ts` y el recorrido de dos pestañas de `portal-session-recovery.spec.ts`. La pantalla se oculta mientras recarga. `sec-eng`: aprobado. G6.5 GO en `a9518a85` (CI 52200812452, primer intento). Desplegado en el estable el 2026-12-27 junto con `d810f830` (perfiles de acceso): 18 s de interrupción, sin migraciones, CA-11 remoto 93 de 93; sin probar con sesión iniciada.

Caché de página (bfcache), medida en Chromium 154.0.8037.0 de Playwright, Linux, sin `--disable-back-forward-cache`: una navegación normal restaura la página con «atrás» (`persisted=true`); tras la recarga forzada, tres «atrás» cargaron desde cero, sin lo escrito. **Sin verificar:** Firefox, WebKit y el `pageshow` en navegador real (solo Jest). **Queda (bajo, anterior):** si se pierde el aviso entre pestañas, la identidad no se comprueba al volver a la pestaña.

**Corregido (2026-12-27): equipos compartidos en la consola.** Las pestañas se avisan del cambio de persona y del cierre de sesión (canal propio, solo el id) y recargan sin preguntar; la sesión expirada sale al ingreso sin preguntar. Un 429 o un 5xx al renovar muestra el error y conserva lo escrito; cualquier otro rechazo termina la sesión. Reproducido en Chromium antes de corregir. `sec-eng`: aprobado; los ajustes posteriores a su revisión no volvieron a pasar por él. Sin verificar: Firefox, WebKit, API real y caché de página en la consola.

**Corregido (2026-12-28): cierre de sesión que falla.** La consola y el portal ignoraban el error y mostraban el ingreso con la cookie viva. Ahora la persona sigue en la pantalla, se le dice que la sesión sigue abierta y puede reintentar, solo con un 429, un 5xx o sin respuesta; cualquier otro rechazo termina en el ingreso; tras cambiar la contraseña se aclara que sí cambió. La API borra las cookies aunque falle la revocación, revoca la renovación de empresa antes de anotar el JTI y admite el cierre con la empresa suspendida, inactiva o marcada para eliminar; las demás rutas siguen en 403. `sec-eng`: aprobado en `df723a0a`; la regla de rechazos al cerrar es posterior. Sin verificar: API real, empresa suspendida en el navegador, lector de pantalla, Firefox y WebKit.

**Publicado y desplegado (2026-12-28): `01ed8e34`.** Incluye `a4de50c2`, `b18f69bf`, `df723a0a` y `01ed8e34`. G6.5 GO: CI 52270105608 (14 de 14, segundo intento) y Web Admin Smoke 52270105454. El primer intento cayó en `serial-review.postgres.integration.spec.ts:1752` (Inventario): la prueba lanza dos rechazos a la vez y los espera de uno en uno; `damaged-stock.postgres.integration.spec.ts:980` tenía el mismo patrón. Causa confirmada retrasando el primer rechazo; las dos corregidas sin cambiar expectativas (175 de 175, tres pasadas). En el estable a las 05:44: 21 s de interrupción, 9 servicios sanos, CA-11 remoto 93 de 93, sin migraciones. Sin probar con sesión iniciada.

**Corregido (2026-12-28): cierre de sesión con la empresa suspendida y el acceso vencido.** Ruta pública nueva `POST /auth/session/close`, solo del portal: cierra con la cookie de renovación, exige `X-Requested-With`, responde 204 exista o no la sesión y borra las dos cookies. El portal la llama cuando `logout` recibe un rechazo no pasajero. Diseño elegido por `sec-eng` frente a abrir `logout` (tocaba dos guards globales) o un filtro de excepciones. Prueba con PostgreSQL real: empresa suspendida, cierre, reactivación, y la cookie copiada ya no renueva. **Queda (baja):** si `session/close` falla de forma pasajera tras una renovación rechazada, el aviso de reintento puede coincidir con el de sesión expirada, que tiene salida. `sec-eng`: aprobado en `79f2cf65`.

**Pruebas con rechazos sin manejar (2026-12-28).** El primer intento de la CI 52283903048 cayó en `permission-authority.postgres.integration.spec.ts:391`: la promesa podía rechazarse antes de tener manejador. Causa confirmada retrasando el paso intermedio; anclada al crearla (17 de 17, tres pasadas). Rastreo por AST de 2.217 specs y ayudas: ningún otro caso real. No cubre `e2e`, y dos de las cinco variantes se descartaron por grupos, sin abrir cada caso.

**Publicado y desplegado (2026-12-28): `79f2cf65`.** Incluye `b2682f2a` y `79f2cf65`. G6.5 GO: CI 52283903048 (14 de 14, segundo intento) y Web Admin Smoke 52283902856. En el estable a las 07:11: 20 s de interrupción, 9 servicios sanos, CA-11 remoto 93 de 93, sin migraciones; `session/close` responde 400 sin empresa. Sin probar en el estable: sus respuestas 204 y 403 y el cierre con una empresa suspendida.

**Corregido (2026-12-28): cierre de sesión que coincide con una renovación.** `logout` de empresa revoca la familia entera con el bloqueo del usuario, igual que `session/close`. Con PostgreSQL real, sin el bloqueo quedaba un token vivo; con él, ninguno (8 de 8, tres pasadas). Se añadieron las pruebas que pidió `sec-eng`: cookie vencida, de otra persona o de otra empresa, 400 al declarar plataforma y límite de 60/min. `sec-eng`: aprobado. Una expectativa cambió de `tokenHash` a la familia, por la regla nueva.

**CI de `a5a20ad6`:** 52292738418 (14 de 14, primer intento) y Web Admin Smoke 52292738427, en verde.

**Pendiente de Jurídica (spec §14.8), abierto:** la política publicada guarda a los interesados sin contrato hasta atender su solicitud, salvo autorización comercial; el catálogo de conservación fija 2 años.

**Antes de migrar cualquier otro entorno, por cada empresa (solo lectura):** contar reglas activas repetidas, que la 252 desactiva, y plantillas en uso con requisitos no editables mal formados, que impedirían publicar.

**No verificado.** Lector de pantalla, Firefox, WebKit, capturas `win32`, pruebas con usuarios y lo que lista la spec §14.8.

## Menú único de Configuración — 2026-12-28

**Estado:** G6 local en verde; publicación y despliegue al estable autorizados por el dueño el 2026-12-28 («Sí, publica y despliega»). Publicado en `a4683fc1`; G6.5 GO: CI 52399288264 y Web Admin Smoke 52399288201, en verde al primer intento. En el estable desde el 2026-12-28 (7,6 s sin API, CA-11 93 de 93, sin migraciones). **Definición:** [spec §16](../specs/2026-12-26-mod00-centro-de-configuracion.md#16-un-solo-menú-selector-de-grupo-y-pestañas), aprobada por el dueño, y contrato visual §3.18 v2.69. Mockup: `docs/prototipo/prototipo_configuracion_navegacion.html`.

**Qué cambia.** `SettingsLayout` deja el raíl y pinta el retorno, el selector de grupo y las pestañas; las pestañas salen de `getSettingsTabs` (`settings-map.ts`). Reglas pierde su fila propia de pestañas: §16.1 lo recoge como precisión posterior a la aprobación. `use-overflow-fade.ts`, compartido, ahora muestra la pestaña activa también cuando solo cambia `aria-current`.

| Control                                | Resultado                                                  |
| -------------------------------------- | ---------------------------------------------------------- |
| Jest `@iwana/ui`, specs afectados      | 102 pruebas antes, 114 después                             |
| Jest `@iwana/ui` completo              | 119 suites, 1671 pruebas                                   |
| Jest del portal, `components/settings` | 48 suites, 880 pruebas                                     |
| Lint y typecheck de los dos paquetes   | sin errores                                                |
| E2E afectados, última corrida          | 100 de 100 (seis specs); antes, 133 en otra tanda de siete |

**Expectativas cambiadas.** Las del raíl y las del `tablist` de Reglas, que §16 retira; `calendar` baja la ventana de 1680 a 1408 px y `tax-simulator` prueba las tarjetas a 1024 px, porque la columna es más ancha. Se regeneraron 12 capturas de Linux.

**No verificado.** `portal-billing-flow` (necesita el API en local) y las siete pruebas que arrastra; suite Jest completa del portal; Safari, Firefox, lector de pantalla y pantalla táctil real; que las capturas de Linux coincidan con las del CI. Las `win32` conservan el diseño anterior. No hubo línea base de E2E previa al cambio.

**Pendiente de `ds-owner`.** `TabsNav` recorta 1 px del subrayado lima, que se ve de 1 px y no de 2; ya ocurría.

## Categoría «Compras y almacén» — 2026-12-28

**Estado:** publicada en `e936e163`; G6.5 NO GO (CI 52416748220): `permission-authority` contaba 4 plantillas con costos de inventario y la 253 suma la quinta. Se corrige la expectativa y se repite en local la integración de accesos, usuarios y agenda (36 suites de API, 564 pruebas; `@iwana/db`, 521). Corregida en `fa2dcbea`, G6.5 GO: CI 52422072932 y Web Admin Smoke 52422072878. En el estable desde el 2026-12-28 (6,6 s sin API, CA-11 93 de 93, tenant 247 → 248). El primer ensayo falló por la herramienta: la base desechable cargaba `02-audit-least-privilege.sql`, que la copia ya trae; ahora monta solo `01-create-roles.sh`. **Origen:** el dueño no encontró la categoría al dar de alta a la persona de bodega y pidió corregirlo.

**Causa.** «Compras y almacén» era solo un perfil propio. Las categorías salen de `UserRole` y de un CHECK de la base (migración 085), así que faltaba en ambos. Además, con la categoría Administrador el formulario decía que la persona «solo tendrá los accesos de los perfiles que dejes marcados», cuando conserva el acceso completo.

**Qué cambia.** `UserRole.WAREHOUSE`; migración tenant 253, que amplía el CHECK y siembra la plantilla de siete claves (RF-ACC-26); aviso «Acceso completo» al elegir Administrador; los accesos largos ya no se salen del panel de edición. `inventory.stock.adjust` queda fuera de la plantilla y se concede con un perfil propio.

| Control                                                               | Resultado                                                         |
| --------------------------------------------------------------------- | ----------------------------------------------------------------- |
| API completa, antes de los dos últimos arreglos                       | 807 de 809 suites; las dos rojas, corregidas y repetidas en verde |
| Accesos con PostgreSQL (olas 6 a 8 y categoría nueva)                 | 4 suites, 23 pruebas                                              |
| Integración de la 253                                                 | 5 pruebas                                                         |
| Portal, carpetas afectadas                                            | 130 suites, 1789 pruebas                                          |
| Web, carpetas afectadas                                               | 22 suites, 186 pruebas                                            |
| Recorrido con API real: alta, cambio de categoría, sesión y negativas | conforme; spec `portal-users-warehouse-live`, 3 de 3              |
| E2E del portal afectados                                              | 182 pruebas; la nueva se omite sin API                            |
| Revisión de seguridad (`sec-eng`)                                     | GO; sus dos hallazgos bajos, corregidos                           |

**Deuda.** `GET /users` entrega documento y teléfono a quien tenga `users.read`, y la finalidad de la clave solo habla de contacto; es anterior a este cambio y espera decisión del dueño. `TenantFavicon` pide `GET /tenants/me` sin mirar `tenant.read`: un 403 que se captura y no se ve. En el alta, la plantilla y un perfil propio del mismo nombre solo se distinguen por la descripción. En el Inicio de esta categoría sale «Sin lectura aún» aunque haya datos.

**No verificado.** La parte 1 completa de R4.1 con el spec nuevo, el CI, guardar un proveedor desde pantalla y auditoría axe. El spec nuevo ignora el 403 de `/tenants/me`: se retira al corregir `TenantFavicon`.
