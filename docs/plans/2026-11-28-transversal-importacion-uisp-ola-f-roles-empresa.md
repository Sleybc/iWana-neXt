# Ola F — Roles de empresa al crear desde la revisión de UISP · plan de implementación

> **Para agentes:** usar `executing-plans` (modo subagentes), tarea por tarea. Pasos con casillas `- [ ]`.

**Objetivo:** al «Crear» usuarios desde la revisión de personal de UISP, elegir también sus roles de empresa.

**Arquitectura:** la acción `CREAR` acepta `accessProfileIds` por fila. La migración comprueba el permiso y, tras confirmar el alta, asigna los roles por el puerto `MigrationUserProvisioningPort`; el adaptador de Usuarios llama a `AccessControlService.replaceUserProfiles`. Un fallo al asignar no deshace el alta: la respuesta lo cuenta en `companyRolesNotAssigned`.

**Stack:** NestJS + TypeORM, Zod en `packages/shared`, Next.js + Testing Library en el portal, Jest.

**Fuentes:** [spec UISP usuarios v1.5](../specs/2026-11-15-transversal-importacion-uisp-usuarios.md) §2.3; [spec usuarios por archivo](../specs/2026-11-28-mod04-importacion-usuarios-estado-roles-despacho.md) §2.3, §3.2 y §3.3; [plan maestro](2026-11-28-transversal-importacion-uisp-cobertura-completa.md) ola F.

---

## Decisiones de diseño

1. **Asignar después del COMMIT.** `replaceUserProfiles` abre su propia transacción (`runInTenantSchema`) y no vería un usuario aún sin confirmar. Por eso se asigna tras el COMMIT de `resolve`, igual que `publishCreatedUsers`. Así se cumple «el fallo no deshace el alta».
2. **Permiso antes de escribir.** Si algún ítem `CREAR` trae `accessProfileIds` no vacío, se exige `ADMIN` + `ACCESS_ASSIGNMENTS_MANAGE` (efectivos) antes de abrir la transacción. Si falta: 403 `{ code: 'FORBIDDEN', message: 'No tienes autorización para asignar roles de empresa.' }`, el mismo de `UsersService.bulkCreate`.
3. **Frontera.** La migración no importa `AccessControlService` ni `EffectivePermissionsService`. El puerto gana dos métodos: `canAssignCompanyRoles(actorId)` y `assignCompanyRoles(input)`. Los implementa `UsersMigrationProvisioningAdapter`, y `UsersMigrationDirectoryModule` importa `AccessControlModule`, que ya exporta los dos servicios.
4. **Respuesta.** `POST /migration/uisp-users/resolve` responde `{ data: MigrationUispUser[], companyRolesNotAssigned: number }`, sin PII. El portal la lee con `returnFullResponse`.
5. **Auditoría.** La deja `replaceUserProfiles` (`user_access_profiles`, `UPDATE`) con `{ userId: actorId, ipAddress }`. El controlador pasa la IP con `@Ip()`, como el alta por archivo.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `packages/shared/src/contracts/migration/migration-uisp-users.contract.ts` (+ `.spec.ts`) | `accessProfileIds` en el ítem: uuid, máximo 20, sin repetidos, solo con `CREAR`. Tipo `MigrationUispUsersResolveResult` |
| `apps/api/src/modules/migration/ports/migration-user-provisioning.port.ts` | `canAssignCompanyRoles` y `assignCompanyRoles` |
| `apps/api/src/modules/users/migration-adapters/users-migration-provisioning.adapter.ts` (+ spec) y `users-migration-directory.module.ts` | Implementación con `EffectivePermissionsService` y `AccessControlService` |
| `apps/api/src/modules/migration/migration-uisp-users-resolution.service.ts` (+ spec) | 403 previo, asignación tras el COMMIT y conteo |
| `apps/api/src/modules/migration/migration-uisp-users.controller.ts` (+ `.http.spec.ts`) | IP, nueva forma de respuesta |
| `apps/api/src/modules/migration/migration-uisp-users.openapi.ts` (+ spec) | Propiedad, 403 y respuesta |
| `apps/api/src/modules/migration/migration-uisp-users.postgres.integration.spec.ts` | Crear con rol de empresa → `user_access_profiles` + auditoría |
| `apps/portal/src/lib/api-client.ts` | `resolveUispUsers` devuelve el resultado completo |
| `apps/portal/src/components/settings/migration/MigrationUispUsersReview.tsx` (+ `MigrationUispUsersSection.spec.tsx`) | Selector en el diálogo «Crear», envío, aviso y 403 |

---

### Tarea 1: contrato compartido

- [ ] **Prueba roja** en `migration-uisp-users.contract.spec.ts`:
  - acepta `CREAR` con `accessProfileIds: [uuid]`;
  - rechaza más de 20, repetidos y no uuid;
  - rechaza `accessProfileIds` con `ENLAZAR` o `DESCARTAR` (mensaje «Solo se admite al crear.»).
- [ ] **Implementación:**
  ```ts
  accessProfileIds: z
    .array(z.string().uuid('Rol de empresa inválido'))
    .max(20, 'Máximo 20 roles de empresa por usuario')
    .refine((ids) => new Set(ids).size === ids.length, { message: 'Roles de empresa repetidos' })
    .optional(),
  ```
  Añadir `'accessProfileIds'` a la lista de campos «Solo se admite al crear.».
  Exportar `export interface MigrationUispUsersResolveResult { data: MigrationUispUser[]; companyRolesNotAssigned: number }`.
- [ ] Verde: `pnpm --filter @iwana/shared exec jest src/contracts/migration/migration-uisp-users.contract.spec.ts --maxWorkers=2`.

### Tarea 2: puerto y adaptador de Usuarios

- [ ] **Puerto:**
  ```ts
  /** ¿Puede el actor asignar roles de empresa? ADMIN + access.assignments.manage efectivos (spec usuarios por archivo §3.2). */
  abstract canAssignCompanyRoles(actorId: string): Promise<boolean>;
  /** Asigna roles de empresa a un usuario ya confirmado. No lanza: devuelve false si no se pudo, y el alta sigue en pie. */
  abstract assignCompanyRoles(input: {
    userId: string; profileIds: string[]; actorId: string; ipAddress?: string;
  }): Promise<boolean>;
  ```
- [ ] **Prueba roja** en `users-migration-provisioning.adapter.spec.ts`:
  - `canAssignCompanyRoles`: true solo si el actor es ADMIN y tiene el permiso. Para el rol del actor, usar lo que el adaptador ya pueda leer (repositorio `User` por id con el manager del tenant, o lo que `EffectivePermissionsService` exponga). Comprobar cómo lo resuelve `UsersService.bulkCreate`, que recibe `actor.role` del JWT. Alternativa válida: que el puerto reciba `actorRole` y el controlador lo pase desde `JwtPayload.role`. Elegir la que no agregue consultas y documentarla.
  - `assignCompanyRoles` llama a `replaceUserProfiles(userId, { profileIds }, { userId: actorId, ipAddress })` y devuelve true.
  - Si `replaceUserProfiles` lanza `NotFoundException` o `BadRequestException` con código `PROFILE_ROLE_INCOMPATIBLE`, devuelve false y registra un `warn` sin PII: solo ids y el código.
- [ ] **Implementación** en el adaptador. `UsersMigrationDirectoryModule` importa `AccessControlModule`. Antes, comprobar que no se crea un ciclo de módulos; si aparece, usar `forwardRef` como el código vecino o detener y reportar.
- [ ] Verde: el spec del adaptador con `--maxWorkers=2`.

### Tarea 3: servicio de resolución y controlador

- [ ] **Pruebas rojas** en `migration-uisp-users-resolution.service.spec.ts`:
  - **403:** un `CREAR` con `accessProfileIds`, y `canAssignCompanyRoles` devuelve false → `ForbiddenException` con código `FORBIDDEN`, sin abrir transacción ni llamar a `createImportedUser`;
  - **sin roles:** no se llama a `canAssignCompanyRoles`;
  - **asignación:** tras el COMMIT, `assignCompanyRoles` se llama una vez por usuario creado con roles, con su `userId` y el `actorId`, y la respuesta trae `companyRolesNotAssigned: 0`;
  - **fallo:** si `assignCompanyRoles` devuelve false en uno, el usuario sigue creado, el mapping y la fila resuelta quedan y `companyRolesNotAssigned: 1`;
  - **lista vacía:** `accessProfileIds: []` no exige permiso ni asigna.
- [ ] **Implementación:**
  - `resolve(scope, items, actorId, ipAddress?)` devuelve `MigrationUispUsersResolveResult`;
  - el permiso se comprueba al inicio;
  - en la rama `CREAR` se acumula `{ userId, profileIds }`;
  - después del COMMIT y antes de `publishCreatedUsers`, se recorren las asignaciones en serie.
- [ ] **Controlador:** `@Ip() ip: string`; `return this.resolution.resolve(scope(), body.items, user.sub, ip)`, que ya trae la forma `{ data, companyRolesNotAssigned }`. Actualizar `migration-uisp-users.controller.http.spec.ts`: un 403 con roles y sin permiso, y la nueva forma del 200.
- [ ] **OpenAPI:** `accessProfileIds` (array uuid, `maxItems: 20`, `uniqueItems: true`, descripción con el permiso y el 403), respuesta 403 y `companyRolesNotAssigned` en el 200. Ajustar `migration-uisp-users.openapi.spec.ts` si compara propiedades.
- [ ] Verde: los tres specs de API, en serie y con `--maxWorkers=2`.

### Tarea 4: integración contra Postgres

- [ ] En `migration-uisp-users.postgres.integration.spec.ts`, con el patrón del archivo: sembrar un perfil activo con `baseRoleConstraint` igual al rol elegido, crear una fila `CREAR` con ese perfil, y comprobar:
  - una fila activa en `user_access_profiles` para el usuario creado;
  - un registro de auditoría `entity_type = 'user_access_profiles'`.

  Si el módulo de prueba del archivo no levanta `AccessControlService`, usar el que ya monte el spec de integración de usuarios por archivo (`users.service.bulk-import-fields.postgres.integration.spec.ts`).
- [ ] Solo corre con `IWANA_DB_INTEGRATION_AVAILABLE=true` y `DB_NAME=test`. Si no hay base local de pruebas, queda para CI y se dice.

### Tarea 5: portal

- [ ] **Pruebas rojas** en `MigrationUispUsersSection.spec.tsx`:
  - **con permiso de lectura y asignación:** al elegir un rol, el diálogo «Crear» muestra los roles de empresa activos compatibles; elegir uno envía `accessProfileIds` en cada ítem; cambiar el rol vacía la elección;
  - **sin `ACCESS_ASSIGNMENTS_MANAGE`:** no aparece el selector y no se envía `accessProfileIds`;
  - **`companyRolesNotAssigned > 0`:** se muestra el aviso «N usuarios quedaron creados sin sus roles de empresa: asígnalos al editar el usuario.»;
  - **403:** mensaje «No tienes permiso para asignar roles de empresa.».
- [ ] **Implementación:**
  - Permisos con `usePermissions().hasPermission` (`ACCESS_PROFILES_READ` y `ACCESS_ASSIGNMENTS_MANAGE`). Cargar `accessControlApi.listProfiles()` solo si ambos se cumplen.
  - Reutilizar `CompanyRolesAssignmentSection` (`apps/portal/src/components/users/`) con `layout="flat"`, si sus props `compatibilityMatrix` y `catalog` se pueden obtener sin una carga extra pesada. Si no, una lista de casillas sobre `getAccessProfileDisplayName` filtrada por `isActive && baseRoleConstraint === role`. Documentar la elección.
  - `resolveUispUsers` pasa `returnFullResponse` y devuelve `MigrationUispUsersResolveResult`. Ajustar los otros llamadores (enlazar, descartar) para que lean `.data`.
- [ ] Verde: `pnpm --filter @iwana/portal exec jest src/components/settings/migration --maxWorkers=2`.

### Tarea 6: revisión y gate

- [ ] `boundary-reviewer` y `contract-drift-reviewer` sobre el diff.
- [ ] Typecheck y lint de `@iwana/shared`, `@iwana/api` y `@iwana/portal`, en serie.
- [ ] Commit en la rama con `iwana-checkpoint-commit`: `feat(migration): pick company roles when creating users from the UISP review`.

Fuera de alcance: asignar roles de empresa a usuarios ya creados o enlazados desde la revisión (eso se hace al editar el usuario) y los lotes ya resueltos.
