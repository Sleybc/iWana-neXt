# Plan — MOD04 · Importación de usuarios: estado, roles de empresa y despacho

> **Para agentes:** SUB-SKILL OBLIGATORIA: usar `executing-plans` (modo con subagentes recomendado) para ejecutar este plan tarea por tarea. Los pasos usan casillas (`- [ ]`).

**Objetivo:** que «Importar CSV» aplique Estado (solo «Inactivo»), Roles de empresa y Disponible para despacho del archivo exportado o de la plantilla.

**Arquitectura:**

- **Portal.** Lee las tres columnas, traduce los nombres de roles de empresa a ids con los perfiles activos que ya carga la pantalla de Usuarios y avisa en la vista previa. Envía `status`, `accessProfileIds` e `isOperationalResource`.
- **API.** El contrato del lote suma esos campos.
- **Job.** Crea cada usuario con su estado inicial y asigna los roles con `AccessControlService.replaceUserProfiles`, que conserva sus validaciones y su auditoría.

**Stack:** NestJS 11 + Zod + TypeORM (apps/api) · Next.js 16 + Jest/RTL (apps/portal) · contratos en packages/shared.

**Spec:** [2026-11-28-mod04-importacion-usuarios-estado-roles-despacho](../specs/2026-11-28-mod04-importacion-usuarios-estado-roles-despacho.md) (aprobada el 2026-11-28).

**Reglas:**

- Solo `pnpm`.
- Pruebas en serie con `--maxWorkers=2`; el equipo se satura.
- Commits en `main` con la skill `iwana-checkpoint-commit`, sin push salvo orden del usuario.
- Nada se despliega en el estable sin el CI en verde.

---

## Archivos

| Archivo                                                                                    | Cambio                                                                                                                                                          |
| ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/shared/src/contracts/users-bulk-create.contract.ts`                              | `status` y `accessProfileIds` en el ítem; `status` y `warning` en `UsersBulkCreateSucceededItem`; `temporaryPassword` sigue opcional.                           |
| `apps/api/src/modules/users/dto/bulk-create-users.dto.ts` (+ `.spec.ts`)                   | Esquema Zod de los dos campos nuevos.                                                                                                                           |
| `apps/api/src/modules/users/users.service.ts`                                              | `create()` con opción `initialStatus`; `bulkCreate()` con permiso y payload; `executeBulkCreateJob()` con roles y avisos; constructor + `AccessControlService`. |
| `apps/api/src/modules/users/users-bulk.controller.ts`                                      | Pasa el actor completo a `bulkCreate`; OpenAPI de los campos nuevos.                                                                                            |
| Specs que construyen `UsersService` (lista en la tarea 3)                                  | Proveedor `AccessControlService` simulado.                                                                                                                      |
| `apps/api/src/modules/users/tests/users.service.bulk-create.import-fields.spec.ts` (nuevo) | Pruebas de servicio de la spec §5.                                                                                                                              |
| `apps/api/src/modules/users/users-bulk-import-fields.postgres.integration.spec.ts` (nuevo) | Integración contra Postgres.                                                                                                                                    |
| `apps/portal/src/components/users/users-import-csv.ts` (+ `.spec.ts`)                      | Tres campos crudos nuevos.                                                                                                                                      |
| `apps/portal/src/components/users/users-import-rules.ts` (nuevo, + `.spec.ts`)             | Reglas puras de estado, despacho y roles de empresa.                                                                                                            |
| `apps/portal/src/components/users/BulkImportUsersModal.tsx` (+ `.spec.tsx`)                | Props de perfiles y permisos, vista previa, envío, plantilla y pantalla de credenciales.                                                                        |
| `apps/portal/src/components/users/UsersClient.tsx`                                         | Pasa `availableProfiles` y `companyRolesAccess` al modal.                                                                                                       |
| `apps/portal/src/components/users/users-export.ts`                                         | Encabezados de las tres columnas en `USERS_EXPORT_IMPORTABLE_HEADERS`.                                                                                          |

---

### Tarea 1: Contrato compartido y esquema Zod

**Archivos:**

- Modificar: `packages/shared/src/contracts/users-bulk-create.contract.ts`
- Modificar: `apps/api/src/modules/users/dto/bulk-create-users.dto.ts`
- Prueba: `apps/api/src/modules/users/dto/bulk-create-users.dto.spec.ts`

- [ ] **Paso 1: pruebas que fallan** (al final de `bulk-create-users.dto.spec.ts`)

```ts
describe('BulkCreateUserItemSchema — estado, roles de empresa y despacho', () => {
  const base = { email: 'a@b.test', role: 'TECHNICIAN' };
  const id1 = '11111111-1111-4111-8111-111111111111';

  it('acepta INACTIVE y PENDING_VERIFICATION', () => {
    expect(BulkCreateUserItemSchema.safeParse({ ...base, status: 'INACTIVE' }).success).toBe(true);
    expect(
      BulkCreateUserItemSchema.safeParse({ ...base, status: 'PENDING_VERIFICATION' }).success,
    ).toBe(true);
  });

  it.each(['ACTIVE', 'SUSPENDED'])('rechaza el estado %s', (status) => {
    expect(BulkCreateUserItemSchema.safeParse({ ...base, status }).success).toBe(false);
  });

  it('acepta hasta 20 roles de empresa uuid sin repetir', () => {
    expect(BulkCreateUserItemSchema.safeParse({ ...base, accessProfileIds: [id1] }).success).toBe(
      true,
    );
  });

  it('rechaza roles repetidos, no uuid o más de 20', () => {
    expect(
      BulkCreateUserItemSchema.safeParse({ ...base, accessProfileIds: [id1, id1] }).success,
    ).toBe(false);
    expect(BulkCreateUserItemSchema.safeParse({ ...base, accessProfileIds: ['x'] }).success).toBe(
      false,
    );
    const many = Array.from(
      { length: 21 },
      (_, i) => `11111111-1111-4111-8111-${String(i).padStart(12, '0')}`,
    );
    expect(BulkCreateUserItemSchema.safeParse({ ...base, accessProfileIds: many }).success).toBe(
      false,
    );
  });
});
```

- [ ] **Paso 2: comprobar que fallan**

Ejecutar: `cd apps/api && npx jest --maxWorkers=2 --ci src/modules/users/dto/bulk-create-users.dto.spec.ts`
Esperado: FAIL. El esquema `.strict()` rechaza `status` y `accessProfileIds`.

- [ ] **Paso 3: esquema** (dentro de `BulkCreateUserItemSchema`, después de `isOperationalResource`)

```ts
    // Spec 2026-11-28 §2.2: el archivo puede dejar la cuenta inactiva, nunca activarla.
    status: z.enum(['PENDING_VERIFICATION', 'INACTIVE']).optional(),
    // Spec 2026-11-28 §2.3: ids ya traducidos por el portal; el job no resuelve nombres.
    accessProfileIds: z
      .array(z.string().uuid('Rol de empresa inválido'))
      .max(20, 'Máximo 20 roles de empresa por usuario')
      .refine((ids) => new Set(ids).size === ids.length, {
        message: 'Roles de empresa repetidos',
      })
      .optional(),
```

- [ ] **Paso 4: contrato compartido**

En `UsersBulkCreateJobUserItem`:

```ts
  isOperationalResource?: boolean;
  /** Estado inicial (spec 2026-11-28 §2.2). Ausente = PENDING_VERIFICATION. */
  status?: 'PENDING_VERIFICATION' | 'INACTIVE';
  /** Roles de empresa ya resueltos a id (spec 2026-11-28 §2.3). */
  accessProfileIds?: string[];
```

Y en `UsersBulkCreateSucceededItem`, después de `role`:

```ts
  /** Estado con que nació la cuenta. */
  status: 'PENDING_VERIFICATION' | 'INACTIVE';
  /** Aviso sin PII cuando la cuenta se creó pero no se pudieron asignar sus roles de empresa. */
  warning?: string;
```

En `apps/api/src/modules/users/dto/bulk-create-users.dto.ts`, `BulkCreateUsersSucceededItem` suma los mismos dos campos y deja `temporaryPassword?: string` opcional.

- [ ] **Paso 5: comprobar que pasan**

Ejecutar el comando del paso 2. Esperado: PASS.
Ejecutar: `pnpm --filter @iwana/shared typecheck && pnpm --filter @iwana/api typecheck`
Esperado: los errores de tipo que salgan solo pueden venir de `executeBulkCreateJob`, que no informa `status`. Se corrigen en la tarea 5. Si aparecen en otro sitio, revisarlos antes de seguir.

---

### Tarea 2: `create()` con estado inicial inactivo

**Archivos:**

- Modificar: `apps/api/src/modules/users/users.service.ts` (`buildInitialUserState` ~296, `create` ~760-880)
- Prueba: `apps/api/src/modules/users/tests/users.service.bulk-create.import-fields.spec.ts` (nuevo; arma el módulo de pruebas copiando el `beforeEach` de `tests/users.service.bulk-create.spec.ts`, más el proveedor de la tarea 3)

- [ ] **Paso 1: pruebas que fallan**

```ts
describe('UsersService.create — estado inicial inactivo (spec 2026-11-28 §2.2)', () => {
  it('crea inactivo, sin contraseña visible y no disponible para despacho por defecto', async () => {
    const dto = Object.assign(new CreateUserDto(), {
      email: 'i@b.test',
      role: UserRole.TECHNICIAN,
    });

    const result = await service.create(dto, ACTOR_ID, '10.0.0.1', undefined, {
      initialStatus: UserStatus.INACTIVE,
    });

    expect(savedUsers.at(-1)).toMatchObject({
      status: UserStatus.INACTIVE,
      isOperationalResource: false,
      passwordResetRequired: true,
    });
    expect(result).not.toHaveProperty('temporaryPassword');
  });

  it('respeta el despacho explícito aunque la cuenta nazca inactiva', async () => {
    const dto = Object.assign(new CreateUserDto(), {
      email: 'j@b.test',
      role: UserRole.TECHNICIAN,
      isOperationalResource: true,
    });

    await service.create(dto, ACTOR_ID, '10.0.0.1', undefined, {
      initialStatus: UserStatus.INACTIVE,
    });

    expect(savedUsers.at(-1)).toMatchObject({ isOperationalResource: true });
  });

  it('sin opción sigue naciendo pendiente y con contraseña temporal', async () => {
    const dto = Object.assign(new CreateUserDto(), {
      email: 'k@b.test',
      role: UserRole.TECHNICIAN,
    });

    const result = await service.create(dto, ACTOR_ID, '10.0.0.1');

    expect(savedUsers.at(-1)).toMatchObject({ status: UserStatus.PENDING_VERIFICATION });
    expect(result).toHaveProperty('temporaryPassword');
  });
});
```

`savedUsers` es el arreglo que llena el `qr.manager.save` simulado del `beforeEach` copiado. Si ese mock no lo expone, agregar en el mock de `save`: `savedUsers.push({ ...entity })`.

- [ ] **Paso 2: comprobar que fallan**

Ejecutar: `cd apps/api && npx jest --maxWorkers=2 --ci src/modules/users/tests/users.service.bulk-create.import-fields.spec.ts`
Esperado: FAIL. `create` no acepta el quinto argumento y el estado sigue en `PENDING_VERIFICATION`.

- [ ] **Paso 3: implementación**

Tipo, arriba de la clase:

```ts
/** Opciones internas de alta; el alta individual (POST /users) no las expone. */
export interface CreateUserOptions {
  /** Solo la creación masiva la usa (spec 2026-11-28 §2.2). */
  initialStatus?: UserStatus.PENDING_VERIFICATION | UserStatus.INACTIVE;
}
```

Firma y cuerpo de `create`:

```ts
  async create(
    dto: CreateUserDto,
    actorUserId: string,
    ipAddress?: string,
    idempotencyKey?: string,
    options: CreateUserOptions = {},
  ) {
    const initialStatus = options.initialStatus ?? UserStatus.PENDING_VERIFICATION;
```

En `fingerprintPayload({...})` de `create`, agregar `initialStatus,`.

Reemplazar el cálculo de `isOperationalResource`:

```ts
const isOperationalResource =
  dto.isOperationalResource ??
  // Spec 2026-11-28 §2.2: una cuenta inactiva no entra al despacho salvo que la fila lo pida,
  // igual que la importación de UISP (users-migration-provisioning.adapter.ts).
  (initialStatus === UserStatus.INACTIVE ? false : this.getDefaultOperationalResource(dto.role));
```

Pasar `initialStatus` a `buildInitialUserState({ ..., initialStatus })`. Agregarlo a sus parámetros (`initialStatus: UserStatus`) y cambiar `status: UserStatus.PENDING_VERIFICATION,` por `status: initialStatus,`.

Retorno al final de `create`:

```ts
// Spec 2026-11-28 §2.6: una cuenta inactiva no expone contraseña; se activa con
// «Restablecer contraseña».
return temporaryPassword && initialStatus !== UserStatus.INACTIVE
  ? { ...dto_result, temporaryPassword }
  : dto_result;
```

- [ ] **Paso 4: comprobar que pasan**

Ejecutar el comando del paso 2. Esperado: PASS (3 pruebas).
Ejecutar: `cd apps/api && npx jest --maxWorkers=2 --ci src/modules/users`. Esperado: sin regresiones.

---

### Tarea 3: inyectar `AccessControlService` en `UsersService`

**Archivos:**

- Modificar: `apps/api/src/modules/users/users.service.ts` (constructor ~176-188)
- Modificar, en cada uno agregar el proveedor simulado:
  - `apps/api/src/modules/users/users-bulk.controller.http.spec.ts`
  - `apps/api/src/modules/users/users.service.update-me.spec.ts`
  - `apps/api/src/modules/users/tests/users.service.create.resurrection.spec.ts` (dos módulos: ~173 y ~275)
  - `apps/api/src/modules/users/users.controller.http.spec.ts`
  - `apps/api/src/modules/users/tests/users.service.bulk-create.spec.ts`
  - `apps/api/src/modules/users/users.service.spec.ts`
  - `apps/api/src/modules/migration/migration-uisp-users.controller.http.spec.ts`
  - `apps/api/src/modules/users/tests/users.service.update.profile-fields.spec.ts`
  - `apps/api/src/modules/users/tests/users.service.principal-admin.spec.ts`
  - `apps/api/src/modules/users/users.service.login-email.spec.ts`
  - `apps/api/src/modules/users/tests/users.service.bulk-create.ola-f.spec.ts`
  - `apps/api/src/modules/auth/auth-credential-races.postgres.integration.spec.ts` (usa `new UsersService(...)`: agregar un argumento `unused` al final)

- [ ] **Paso 1: constructor** (último parámetro, después de la cola)

```ts
    @InjectQueue(USERS_BULK_CREATE_QUEUE)
    private readonly usersBulkCreateQueue: Queue<UsersBulkCreateJobPayload>,
    // Spec 2026-11-28 §3.3: la creación masiva asigna roles de empresa con el mismo
    // servicio y las mismas validaciones que la pantalla de edición.
    private readonly accessControlService: AccessControlService,
  ) {}
```

Importarlo de `'../access-control/access-control.service'`. `UsersModule` ya importa `AccessControlModule`, y este lo exporta (`access-control.module.ts:47-55`).

- [ ] **Paso 2: proveedor en los specs**

En cada módulo de pruebas de la lista, junto al proveedor de `EffectivePermissionsService`:

```ts
        { provide: AccessControlService, useValue: { replaceUserProfiles: jest.fn() } },
```

- [ ] **Paso 3: comprobar**

Ejecutar: `pnpm --filter @iwana/api typecheck && cd apps/api && npx jest --maxWorkers=2 --ci src/modules/users src/modules/migration/migration-uisp-users.controller.http.spec.ts`
Esperado: PASS. Si Nest reporta `Nest can't resolve dependencies of the UsersService (…, ?)` en un spec que no está en la lista, agregarle el mismo proveedor.

Ejecutar: `cd apps/api && npx jest --maxWorkers=2 --ci src/modules/users/users.module.spec.ts`
Esperado: PASS. Comprueba que el módulo real resuelve la dependencia.

---

### Tarea 4: `bulkCreate` — permiso, huella y payload

**Archivos:**

- Modificar: `apps/api/src/modules/users/users.service.ts` (`bulkCreate` ~887-967)
- Modificar: `apps/api/src/modules/users/users-bulk.controller.ts` (~58-121)
- Prueba: `tests/users.service.bulk-create.import-fields.spec.ts`, `users-bulk.controller.http.spec.ts`

- [ ] **Paso 1: pruebas que fallan** (servicio)

```ts
describe('UsersService.bulkCreate — campos de importación (spec 2026-11-28 §3)', () => {
  const PROFILE = '22222222-2222-4222-8222-222222222222';
  const rows = [
    {
      email: 'a@b.test',
      role: UserRole.TECHNICIAN,
      status: 'INACTIVE' as const,
      accessProfileIds: [PROFILE],
    },
  ];

  it('copia status y accessProfileIds al payload del job', async () => {
    effectivePermissionsMock.getEffectivePermissionsForUser.mockResolvedValue([
      AccessPermissionKey.ACCESS_ASSIGNMENTS_MANAGE,
    ]);

    await service.bulkCreate(rows, { sub: ACTOR_ID, role: UserRole.ADMIN }, '10.0.0.1', 'key-1');

    expect(queueMock.add).toHaveBeenCalledWith(
      USERS_BULK_CREATE_JOB,
      expect.objectContaining({
        users: [expect.objectContaining({ status: 'INACTIVE', accessProfileIds: [PROFILE] })],
      }),
      expect.anything(),
    );
  });

  it('sin permiso de asignar roles responde 403 y no encola', async () => {
    effectivePermissionsMock.getEffectivePermissionsForUser.mockResolvedValue([]);

    await expect(
      service.bulkCreate(rows, { sub: ACTOR_ID, role: UserRole.ADMIN }, '10.0.0.1', 'key-2'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(queueMock.add).not.toHaveBeenCalled();
  });

  it('un administrador de plataforma no puede asignar roles de empresa por lote', async () => {
    await expect(
      service.bulkCreate(
        rows,
        { sub: ACTOR_ID, role: PlatformRole.SYSTEM_ADMIN },
        '10.0.0.1',
        'key-3',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('sin roles de empresa no consulta permisos', async () => {
    await service.bulkCreate(
      [{ email: 'a@b.test', role: UserRole.TECHNICIAN }],
      { sub: ACTOR_ID, role: PlatformRole.SYSTEM_ADMIN },
      '10.0.0.1',
      'key-4',
    );

    expect(effectivePermissionsMock.getEffectivePermissionsForUser).not.toHaveBeenCalled();
    expect(queueMock.add).toHaveBeenCalled();
  });
});
```

- [ ] **Paso 2: comprobar que fallan**

Ejecutar: `cd apps/api && npx jest --maxWorkers=2 --ci src/modules/users/tests/users.service.bulk-create.import-fields.spec.ts`
Esperado: FAIL. `bulkCreate` recibe hoy un `string` como actor.

- [ ] **Paso 3: implementación**

Firma:

```ts
  async bulkCreate(
    users: BulkCreateUserItem[],
    actor: { sub: string; role: string },
    ipAddress: string = 'unknown',
    idempotencyKey?: string,
  ): Promise<UsersBulkCreateAcceptedResponse> {
    const actorUserId = actor.sub;
```

Justo después de validar la clave de idempotencia:

```ts
// Spec 2026-11-28 §3.2: asignar roles de empresa exige lo mismo que
// PUT /access-control/users/:userId/profiles.
if (users.some((u) => (u.accessProfileIds?.length ?? 0) > 0)) {
  const permitido =
    actor.role === UserRole.ADMIN &&
    (await this.effectivePermissionsService.getEffectivePermissionsForUser(actor.sub)).includes(
      AccessPermissionKey.ACCESS_ASSIGNMENTS_MANAGE,
    );
  if (!permitido) {
    throw new ForbiddenException({
      code: 'FORBIDDEN',
      message: 'No tienes autorización para asignar roles de empresa.',
    });
  }
}
```

En el `users.map` de la huella, agregar:

```ts
        status: u.status ?? null,
        accessProfileIds: u.accessProfileIds ? [...u.accessProfileIds].sort() : null,
```

En el `users.map` del payload, después de `isOperationalResource`:

```ts
if (u.status !== undefined) item.status = u.status;
if (u.accessProfileIds !== undefined) item.accessProfileIds = [...u.accessProfileIds];
```

En el controlador, la llamada pasa a:

```ts
return this.usersService.bulkCreate(
  dto.users,
  { sub: actor.sub, role: actor.role },
  ipAddress || 'unknown',
  idempotencyKey.trim(),
);
```

En `@ApiBody`, `items.properties` suma:

```ts
              status: { type: 'string', enum: ['PENDING_VERIFICATION', 'INACTIVE'] },
              accessProfileIds: {
                type: 'array',
                items: { type: 'string', format: 'uuid' },
                maxItems: 20,
              },
```

Y suma un `@ApiResponse({ status: 403, description: 'Sin permisos de administrador o, si hay roles de empresa, sin permiso para asignarlos.' })`, que reemplaza la descripción del 403 actual.

Buscar otros llamadores de `bulkCreate(` con `grep -rn "bulkCreate(" apps/api/src`. Cada uno se adapta a la firma nueva, y sus specs también.

- [ ] **Paso 4: comprobar**

Ejecutar el comando del paso 2 más `npx jest --maxWorkers=2 --ci src/modules/users/users-bulk.controller.http.spec.ts`. Esperado: PASS.

---

### Tarea 5: `executeBulkCreateJob` — estado, roles y avisos

**Archivos:**

- Modificar: `apps/api/src/modules/users/users.service.ts` (`executeBulkCreateJob` ~1062-1164)
- Prueba: `tests/users.service.bulk-create.import-fields.spec.ts`

- [ ] **Paso 1: pruebas que fallan**

```ts
describe('executeBulkCreateJob — campos de importación (spec 2026-11-28 §3.3)', () => {
  const PROFILE = '22222222-2222-4222-8222-222222222222';
  const payload = (users: UsersBulkCreateJobUserItem[]): UsersBulkCreateJobPayload => ({
    tenantId: TENANT_ID,
    schemaName: SCHEMA,
    tenantSlug: 'acme',
    actorUserId: ACTOR_ID,
    ipAddress: '10.0.0.1',
    idempotencyKey: 'lote-1',
    users,
  });

  it('crea inactivo sin contraseña y asigna los roles en nombre de quien importa', async () => {
    await service.executeBulkCreateJob(
      payload([
        {
          email: 'a@b.test',
          role: UserRole.TECHNICIAN,
          status: 'INACTIVE',
          accessProfileIds: [PROFILE],
        },
      ]),
      'job-1',
    );

    const store = readStoredResult('job-1');
    expect(store.succeeded[0]).toMatchObject({ email: 'a@b.test', status: 'INACTIVE' });
    expect(store.succeeded[0]).not.toHaveProperty('temporaryPassword');
    expect(accessControlMock.replaceUserProfiles).toHaveBeenCalledWith(
      expect.any(String),
      { profileIds: [PROFILE] },
      { userId: ACTOR_ID, ipAddress: '10.0.0.1' },
    );
  });

  it('si la asignación falla, la fila queda creada con aviso', async () => {
    accessControlMock.replaceUserProfiles.mockRejectedValueOnce(
      new ConflictException('Perfil incompatible'),
    );

    await service.executeBulkCreateJob(
      payload([{ email: 'b@b.test', role: UserRole.TECHNICIAN, accessProfileIds: [PROFILE] }]),
      'job-2',
    );

    const store = readStoredResult('job-2');
    expect(store.summary).toEqual({ total: 1, succeeded: 1, failed: 0 });
    expect(store.succeeded[0]).toMatchObject({
      status: 'PENDING_VERIFICATION',
      warning: 'Creado sin sus roles de empresa: alguno ya no existe o no corresponde a su rol.',
    });
    expect(store.succeeded[0]?.temporaryPassword).toBeTruthy();
  });

  it('sin roles de empresa no llama a la asignación', async () => {
    await service.executeBulkCreateJob(
      payload([{ email: 'c@b.test', role: UserRole.SALES }]),
      'job-3',
    );

    expect(accessControlMock.replaceUserProfiles).not.toHaveBeenCalled();
  });
});
```

`readStoredResult(jobId)` lee y parsea lo que el Redis simulado guardó en `users:bulk-result:${TENANT_ID}:${jobId}`. Copiarlo del helper equivalente de `users.service.bulk-create.ola-f.spec.ts`.

- [ ] **Paso 2: comprobar que fallan**

Ejecutar: `cd apps/api && npx jest --maxWorkers=2 --ci src/modules/users/tests/users.service.bulk-create.import-fields.spec.ts`
Esperado: FAIL.

- [ ] **Paso 3: implementación** (dentro del `try` del bucle)

Reemplazar la llamada a `create` y el `push` por:

```ts
const initialStatus =
  item.status === 'INACTIVE' ? UserStatus.INACTIVE : UserStatus.PENDING_VERIFICATION;

const result = await this.create(
  dto,
  payload.actorUserId,
  payload.ipAddress,
  this.buildBulkRowIdempotencyKey(payload.idempotencyKey, rowIndex),
  { initialStatus },
);

const warning = await this.assignBulkRowProfiles(result.id, item, payload);

const temporaryPassword =
  initialStatus === UserStatus.INACTIVE
    ? undefined
    : (result.temporaryPassword ?? passwordsPrevias.get(item.email) ?? '');

succeeded.push({
  email: item.email,
  firstName: item.firstName ?? null,
  lastName: item.lastName ?? null,
  role: item.role,
  status: initialStatus,
  ...(temporaryPassword !== undefined ? { temporaryPassword } : {}),
  ...(warning ? { warning } : {}),
  createdAt:
    result.createdAt instanceof Date ? result.createdAt.toISOString() : String(result.createdAt),
});
```

Método privado nuevo, junto a `buildBulkRowIdempotencyKey`:

```ts
  /**
   * Spec 2026-11-28 §3.3: asigna los roles de empresa de una fila ya creada. Un fallo no
   * deshace el alta: la fila queda con aviso. replaceUserProfiles reemplaza el conjunto,
   * así que un reintento del job no duplica.
   */
  private async assignBulkRowProfiles(
    userId: string,
    item: UsersBulkCreateJobUserItem,
    payload: UsersBulkCreateJobPayload,
  ): Promise<string | undefined> {
    if (!item.accessProfileIds?.length) return undefined;
    try {
      await this.accessControlService.replaceUserProfiles(
        userId,
        { profileIds: item.accessProfileIds },
        { userId: payload.actorUserId, ipAddress: payload.ipAddress },
      );
      return undefined;
    } catch (error: unknown) {
      if (error instanceof Error) {
        this.logger.warn(
          `Roles de empresa no asignados en lote: ${summarizeErrorForLog(error)}`,
        );
      }
      return 'Creado sin sus roles de empresa: alguno ya no existe o no corresponde a su rol.';
    }
  }
```

`ReplaceUserProfilesDto` es el tipo del segundo argumento de `replaceUserProfiles`. Si exige una instancia de clase, construirla con `Object.assign(new ReplaceUserProfilesDto(), { profileIds })`.

- [ ] **Paso 4: comprobar**

Ejecutar el comando del paso 2. Esperado: PASS.
Ejecutar: `cd apps/api && npx jest --maxWorkers=2 --ci src/modules/users`. Esperado: sin regresiones. Las pruebas de ola F que leen `succeeded[0]` pueden necesitar `status: 'PENDING_VERIFICATION'` en su expectativa exacta. Es el único ajuste admitido, porque lo exige el contrato nuevo (§2.6).

---

### Tarea 6: integración contra Postgres

**Archivos:**

- Crear: `apps/api/src/modules/users/users-bulk-import-fields.postgres.integration.spec.ts` (copiar el armado de base, tenant y módulo de `apps/api/src/modules/users/users.postgres.integration.spec.ts` o, si no existe, del integration spec de `access-control` que crea perfiles)

- [ ] **Paso 1: prueba**

```ts
it('un lote deja una cuenta inactiva con su rol de empresa y otra pendiente sin roles', async () => {
  const perfil = await crearPerfilActivo({
    name: 'Técnico',
    baseRoleConstraint: UserRole.TECHNICIAN,
  });

  await usersService.executeBulkCreateJob(
    {
      tenantId,
      schemaName,
      tenantSlug,
      actorUserId: adminId,
      ipAddress: '10.0.0.1',
      idempotencyKey: 'lote-integracion',
      users: [
        {
          email: 'inactivo@b.test',
          role: UserRole.TECHNICIAN,
          status: 'INACTIVE',
          accessProfileIds: [perfil.id],
          isOperationalResource: false,
        },
        { email: 'pendiente@b.test', role: UserRole.ACCOUNTANT },
      ],
    },
    'job-integracion',
  );

  const [inactivo] = await sql(
    `SELECT id, status, is_operational_resource FROM users WHERE email = 'inactivo@b.test'`,
  );
  expect(inactivo).toMatchObject({ status: 'INACTIVE', is_operational_resource: false });

  const asignaciones = await sql(
    `SELECT profile_id FROM user_access_profiles WHERE user_id = $1 AND is_active`,
    [inactivo.id],
  );
  expect(asignaciones).toEqual([{ profile_id: perfil.id }]);

  const [pendiente] = await sql(`SELECT status FROM users WHERE email = 'pendiente@b.test'`);
  expect(pendiente).toMatchObject({ status: 'PENDING_VERIFICATION' });

  const auditorias = await sql(
    `SELECT action, entity_type FROM audit_logs WHERE entity_id = $1 OR new_value::text LIKE $2`,
    [inactivo.id, `%${perfil.id}%`],
  );
  expect(auditorias).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ action: 'CREATE', entity_type: 'User' }),
      expect.objectContaining({ action: 'UPDATE', entity_type: 'user_access_profiles' }),
    ]),
  );
});
```

Ajustar el nombre de la tabla y de las columnas de auditoría a las reales (`grep -n "Entity(" packages/database/src/entities/audit-log.entity.ts`).

- [ ] **Paso 2: correrla**

Requiere el Postgres y el Redis de desarrollo (`pnpm docker:up` o equivalente del README).
Ejecutar: `cd apps/api && npx jest --config jest.integration.config.js --maxWorkers=1 users-bulk-import-fields`
Esperado: PASS. Sin infraestructura local, queda para el CI y se deja anotado en el commit.

---

### Tarea 7: portal — parser y reglas puras

**Archivos:**

- Modificar: `apps/portal/src/components/users/users-export.ts`
- Modificar: `apps/portal/src/components/users/users-import-csv.ts` (+ `.spec.ts`)
- Crear: `apps/portal/src/components/users/users-import-rules.ts` (+ `.spec.ts`)

- [ ] **Paso 1: encabezados compartidos** (`users-export.ts`)

```ts
export const USERS_EXPORT_IMPORTABLE_HEADERS = {
  firstName: 'Nombres',
  lastName: 'Apellidos',
  email: 'Correo',
  phone: 'Teléfono',
  jobTitle: 'Cargo',
  documentType: 'Tipo de documento',
  documentNumber: 'Número de documento',
  role: 'Rol',
  companyRoles: 'Roles de empresa',
  status: 'Estado',
  isOperationalResource: 'Disponible para despacho operativo',
} as const;
```

En `COLUMNS`, los encabezados de esas tres columnas pasan a `H.companyRoles`, `H.status` y `H.isOperationalResource`. Actualizar el comentario del archivo: ahora la importación sí toma estado, roles de empresa y despacho.

- [ ] **Paso 2: parser**

En `users-import-csv.ts`:

- `ParsedUserImportRow` suma `status: string; companyRoles: string; isOperationalResource: string;`.
- `FIELDS` suma `'status', 'companyRoles', 'isOperationalResource'`.
- El `map` de filas suma las tres con `cell(row, …)`.

Prueba nueva en `users-import-csv.spec.ts`:

```ts
it('lee estado, roles de empresa y despacho del archivo exportado', () => {
  const csv = buildUsersExportCsv([
    {
      ...exported,
      status: UserStatus.INACTIVE,
      companyRoles: ['Técnico', 'Bodega'],
      isOperationalResource: false,
    },
  ]);

  const result = parseUsersImportCsv(csv, 100);

  expect(result.ok && result.rows[0]).toMatchObject({
    status: 'Inactivo',
    companyRoles: 'Técnico; Bodega',
    isOperationalResource: 'No',
  });
});
```

- [ ] **Paso 3: reglas — pruebas que fallan** (`users-import-rules.spec.ts`)

```ts
import { UserRole } from '@iwana/shared';
import type { AccessProfileView } from '@/lib/api-client';
import {
  resolveImportCompanyRoles,
  resolveImportOperationalResource,
  resolveImportStatus,
} from './users-import-rules';

const profile = (p: Partial<AccessProfileView>): AccessProfileView =>
  ({
    id: 'p1',
    name: 'Técnico',
    baseRoleConstraint: UserRole.TECHNICIAN,
    isActive: true,
    ...p,
  }) as AccessProfileView;

describe('resolveImportStatus', () => {
  it.each([
    ['Inactivo', { status: 'INACTIVE' }],
    ['INACTIVE', { status: 'INACTIVE' }],
    ['Pendiente de verificación', {}],
    ['', {}],
  ])('%s', (value, expected) => {
    expect(resolveImportStatus(value)).toEqual(expected);
  });

  it('«Activo» se crea pendiente con aviso', () => {
    expect(resolveImportStatus('Activo')).toEqual({
      notice: 'Se crea pendiente: la persona debe crear su contraseña para activarse.',
    });
  });

  it('«Suspendido» es error', () => {
    expect(resolveImportStatus('Suspendido')).toEqual({
      error: 'Estado no importable: "Suspendido"',
    });
  });
});

describe('resolveImportOperationalResource', () => {
  it.each([
    ['Sí', { value: true }],
    ['si', { value: true }],
    ['true', { value: true }],
    ['1', { value: true }],
    ['No', { value: false }],
    ['false', { value: false }],
    ['0', { value: false }],
    ['', {}],
  ])('%s', (value, expected) => {
    expect(resolveImportOperationalResource(value)).toEqual(expected);
  });

  it('otro valor es error', () => {
    expect(resolveImportOperationalResource('Tal vez')).toEqual({
      error: 'Disponible para despacho: use Sí o No',
    });
  });
});

describe('resolveImportCompanyRoles', () => {
  const profiles = [
    profile({ id: 'p1', name: 'Técnico' }),
    profile({ id: 'p2', name: 'Bodega', baseRoleConstraint: UserRole.ADMIN }),
    profile({ id: 'p3', name: 'Viejo', isActive: false }),
    profile({ id: 'p4', name: 'Doble' }),
    profile({ id: 'p5', name: 'doble' }),
  ];

  it('traduce por nombre sin tildes ni mayúsculas y quita repetidos', () => {
    expect(
      resolveImportCompanyRoles(' tecnico ; Técnico ;', UserRole.TECHNICIAN, profiles),
    ).toEqual({
      profileIds: ['p1'],
      warnings: [],
    });
  });

  it('avisa los que no existen, son incompatibles, inactivos o ambiguos', () => {
    expect(
      resolveImportCompanyRoles('Nada; Bodega; Viejo; Doble', UserRole.TECHNICIAN, profiles),
    ).toEqual({
      profileIds: [],
      warnings: [
        '«Nada» no existe en esta empresa',
        '«Bodega» no es para el rol Técnico de campo',
        '«Viejo» no existe en esta empresa',
        '«Doble» coincide con más de un rol de empresa',
      ],
    });
  });

  it('vacío no asigna nada', () => {
    expect(resolveImportCompanyRoles('', UserRole.TECHNICIAN, profiles)).toEqual({
      profileIds: [],
      warnings: [],
    });
  });
});
```

- [ ] **Paso 4: comprobar que fallan**

Ejecutar: `cd apps/portal && npx jest --maxWorkers=2 --ci components/users/users-import`
Esperado: FAIL. El módulo de reglas no existe.

- [ ] **Paso 5: implementación** (`users-import-rules.ts`)

```ts
import type { UserRole } from '@iwana/shared';
import type { AccessProfileView } from '@/lib/api-client';
import { getPortalUserRoleLabel } from '@/lib/user-labels';

/** Minúsculas, sin tildes y con un solo espacio. */
function normalize(value: string): string {
  return value.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export type ImportStatusResolution =
  | { status: 'INACTIVE' }
  | { notice: string }
  | { error: string }
  | Record<string, never>;

/** Spec 2026-11-28 §2.2: el archivo puede dejar inactiva una cuenta, nunca activarla. */
export function resolveImportStatus(raw: string): ImportStatusResolution {
  const value = normalize(raw);
  if (value === '' || value === 'pendiente de verificacion' || value === 'pending_verification') {
    return {};
  }
  if (value === 'inactivo' || value === 'inactive') return { status: 'INACTIVE' };
  if (value === 'activo' || value === 'active') {
    return { notice: 'Se crea pendiente: la persona debe crear su contraseña para activarse.' };
  }
  return { error: `Estado no importable: "${raw.trim()}"` };
}

/** Spec 2026-11-28 §2.4. */
export function resolveImportOperationalResource(
  raw: string,
): { value: boolean } | { error: string } | Record<string, never> {
  const value = normalize(raw);
  if (value === '') return {};
  if (['si', 'true', '1'].includes(value)) return { value: true };
  if (['no', 'false', '0'].includes(value)) return { value: false };
  return { error: 'Disponible para despacho: use Sí o No' };
}

/** Spec 2026-11-28 §2.3: nombres separados por «;» → ids de roles activos y compatibles. */
export function resolveImportCompanyRoles(
  raw: string,
  baseRole: UserRole,
  profiles: readonly AccessProfileView[],
): { profileIds: string[]; warnings: string[] } {
  const names = [
    ...new Map(
      raw
        .split(';')
        .map((name) => name.trim())
        .filter(Boolean)
        .map((name) => [normalize(name), name] as const),
    ).values(),
  ];
  const active = profiles.filter((p) => p.isActive);
  const profileIds: string[] = [];
  const warnings: string[] = [];

  for (const name of names) {
    const matches = active.filter((p) => normalize(p.name) === normalize(name));
    if (matches.length === 0) {
      warnings.push(`«${name}» no existe en esta empresa`);
    } else if (matches.length > 1) {
      warnings.push(`«${name}» coincide con más de un rol de empresa`);
    } else if (matches[0]!.baseRoleConstraint && matches[0]!.baseRoleConstraint !== baseRole) {
      warnings.push(`«${name}» no es para el rol ${getPortalUserRoleLabel(baseRole)}`);
    } else if (!profileIds.includes(matches[0]!.id)) {
      profileIds.push(matches[0]!.id);
    }
  }

  return { profileIds, warnings };
}
```

- [ ] **Paso 6: comprobar**

Ejecutar el comando del paso 4. Esperado: PASS.

---

### Tarea 8: portal — modal, pantalla de Usuarios y plantilla

**Archivos:**

- Modificar: `apps/portal/src/components/users/BulkImportUsersModal.tsx`
- Modificar: `apps/portal/src/components/users/UsersClient.tsx` (~721-728)
- Prueba: `apps/portal/src/components/users/BulkImportUsersModal.spec.tsx`

- [ ] **Paso 1: pruebas que fallan** (agregar a `BulkImportUsersModal.spec.tsx`; reutilizar sus mocks de `usersApi`)

```ts
describe('BulkImportUsersModal — estado, roles de empresa y despacho', () => {
  const profiles = [
    { id: 'p1', name: 'Técnico', baseRoleConstraint: UserRole.TECHNICIAN, isActive: true },
  ] as AccessProfileView[];

  async function subir(csv: string, props: Partial<React.ComponentProps<typeof BulkImportUsersModal>> = {}) {
    render(
      <BulkImportUsersModal isOpen onClose={jest.fn()} onSuccess={jest.fn()}
        availableProfiles={profiles} companyRolesAccess="assign" {...props} />,
    );
    const input = screen.getByLabelText(/selecciona un archivo/i);
    await userEvent.upload(input, new File([csv], 'u.csv', { type: 'text/csv' }));
  }

  const CSV =
    'Correo,Rol,Estado,Roles de empresa,Disponible para despacho operativo\n' +
    'a@b.test,Técnico de campo,Inactivo,Técnico,No\n' +
    'b@b.test,Técnico de campo,Activo,Inexistente,\n';

  it('muestra el aviso de «Activo» y el rol inexistente sin bloquear el envío', async () => {
    await subir(CSV);

    expect(await screen.findByText(/se crea pendiente/i)).toBeInTheDocument();
    expect(screen.getByText(/«Inexistente» no existe en esta empresa/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /importar 2/i })).toBeEnabled();
  });

  it('envía status, accessProfileIds e isOperationalResource', async () => {
    await subir(CSV);
    await userEvent.click(await screen.findByRole('button', { name: /importar 2/i }));

    expect(usersApi.bulkCreate).toHaveBeenCalledWith(
      [
        expect.objectContaining({ email: 'a@b.test', status: 'INACTIVE', accessProfileIds: ['p1'], isOperationalResource: false }),
        expect.not.objectContaining({ status: expect.anything(), accessProfileIds: expect.anything() }),
      ],
      expect.anything(),
    );
  });

  it('sin permiso para asignar no envía roles y lo avisa', async () => {
    await subir(CSV, { companyRolesAccess: 'no-assign' });

    expect(
      await screen.findByText('Los roles de empresa no se importan: no tienes permiso para asignarlos.'),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /importar 2/i }));
    expect(usersApi.bulkCreate).toHaveBeenCalledWith(
      [expect.not.objectContaining({ accessProfileIds: expect.anything() }), expect.anything()],
      expect.anything(),
    );
  });
});
```

Ajustar los selectores (etiqueta del input, texto del botón de envío y firma de `usersApi.bulkCreate`) a los que ya usan las pruebas existentes del archivo. No cambiar las pruebas existentes.

- [ ] **Paso 2: comprobar que fallan**

Ejecutar: `cd apps/portal && npx jest --maxWorkers=2 --ci components/users/BulkImportUsersModal`
Esperado: FAIL.

- [ ] **Paso 3: implementación del modal**

Props nuevas:

```ts
  /** Roles de empresa activos de la empresa, para traducir nombres (spec 2026-11-28 §2.3). */
  availableProfiles?: readonly AccessProfileView[];
  /** 'assign' = puede leer y asignar; 'no-read' / 'no-assign' = se avisa y no se envían. */
  companyRolesAccess?: 'assign' | 'no-read' | 'no-assign';
```

Con valores por defecto `availableProfiles = []` y `companyRolesAccess = 'no-read'`.

Cambios en `ValidatedRow`:

- suma `notices: string[]`, `importStatus?: 'INACTIVE'`, `profileIds: string[]` y `operationalResource?: boolean`;
- `validateRow` recibe `(row, profiles, access)` y aplica, en orden:
  - `resolveImportStatus` → `error` a `errors`, `notice` a `notices`, `status` a `importStatus`;
  - `resolveImportOperationalResource` → `error` a `errors`, `value` a `operationalResource`;
  - si `access === 'assign'` y `row.companyRoles`, `resolveImportCompanyRoles(row.companyRoles, resolvedRole as UserRole, profiles)` → `profileIds`, y sus `warnings` a `notices`. Solo cuando el rol es válido.

`mapToDto`:

```ts
if (row.importStatus) dto.status = row.importStatus;
if (row.profileIds.length > 0) dto.accessProfileIds = row.profileIds;
if (row.operationalResource !== undefined) dto.isOperationalResource = row.operationalResource;
```

`CreateInternalUserDto` del api-client admite esos tres campos opcionales: agregarlos en `apps/portal/src/lib/api-client.ts` si el tipo no los tiene.

Vista previa:

- **Aviso general.** Si `companyRolesAccess !== 'assign'` y alguna fila trae `companyRoles`, mostrar un `PortalAlert` con este texto:
  - `'no-read'`: «Los roles de empresa no se importan: no tienes permiso para verlos.»
  - `'no-assign'`: «Los roles de empresa no se importan: no tienes permiso para asignarlos.»
- **Columnas nuevas.** «Estado» muestra «Inactivo» o «Pendiente». «Roles de empresa» muestra los nombres de `profileIds`, o «—».
- **Avisos por fila.** Debajo de cada fila, `notices` en tono de aviso (`text-amber-…` del patrón de `PortalAlert` warning). Se distinguen de `errors` y no cuentan como inválidas.
- **Resumen.** «N válidas · M con aviso · K con error».

Pantalla de credenciales:

- solo lista las filas de `claimResult.succeeded` con `temporaryPassword`;
- si hay filas `status === 'INACTIVE'`, suma la línea «N usuarios se crearon inactivos y no tienen contraseña: para activarlos, cambia su estado y usa “Restablecer contraseña”.»;
- muestra cada `warning` junto al correo de su fila.

Plantilla descargable (`headers` ~64): `'email,role,firstName,lastName,phone,jobTitle,documentType,documentNumber,status,companyRoles,isOperationalResource'`. Ejemplo: `'usuario@ejemplo.com,Administrador,Nombre,Apellido,+573001234567,Analista,CC,123456789,,,'`.

- [ ] **Paso 4: `UsersClient.tsx`**

```tsx
const { hasPermission } = usePermissions();
const companyRolesAccess = !hasPermission(AccessPermissionKey.ACCESS_PROFILES_READ)
  ? 'no-read'
  : hasPermission(AccessPermissionKey.ACCESS_ASSIGNMENTS_MANAGE)
    ? 'assign'
    : 'no-assign';
```

Y en el modal:

```tsx
      <BulkImportUsersModal
        …
        availableProfiles={availableProfiles}
        companyRolesAccess={companyRolesAccess}
      />
```

Si `UsersClient` ya usa `usePermissions`, reutilizar el `hasPermission` existente.

- [ ] **Paso 5: comprobar**

Ejecutar: `cd apps/portal && npx jest --maxWorkers=2 --ci components/users lib/user-labels`
Esperado: PASS, incluidas las pruebas existentes del modal sin cambios.

---

### Tarea 9: gate, documentos y commit

- [ ] **Paso 1: gate en serie**

```bash
pnpm --filter @iwana/shared typecheck
pnpm --filter @iwana/api typecheck
pnpm --filter @iwana/portal typecheck
cd apps/api && npx jest --maxWorkers=2 --ci src/modules/users src/modules/access-control src/modules/migration
cd apps/portal && npx jest --maxWorkers=2 --ci components/users lib/user-labels
pnpm audit:adr-citations && pnpm audit:doc-locations
```

Esperado: los typecheck limpios, las pruebas en PASS y `BLOQUEANTE: 0`. Lint de los archivos tocados con `npx eslint --max-warnings=0 <rutas>` desde cada paquete.

- [ ] **Paso 2: revisión**

Antes de commitear, pasar el diff por `contract-drift-reviewer` (cambia un contrato compartido) y `test-change-reviewer` (ajusta specs existentes).

- [ ] **Paso 3: commit** (skill `iwana-checkpoint-commit`, rutas explícitas, sin `next-env.d.ts`)

```text
feat(users): import status, company roles and dispatch from the users file

Spec docs/specs/2026-11-28-mod04-importacion-usuarios-estado-roles-despacho.md,
plan docs/plans/2026-11-28-mod04-importacion-usuarios-estado-roles-despacho.md.
```

- [ ] **Paso 4: aceptación en el estable** (con orden del usuario de publicar y desplegar)

Publicar y esperar el CI en verde. Desplegar según el runbook §1.3, con el prefijo completo de la v1.8. Pedir al usuario:

1. crear el rol de empresa «Técnico» para el rol base Técnico de campo;
2. borrar los 66 usuarios importados, o usar una empresa nueva;
3. importar `usuarios-2026-11-28.csv`.

Comprobar en la base (§6 de la spec): 40 `INACTIVE` y 26 `PENDING_VERIFICATION`, 1 fila en `user_access_profiles` y 12 técnicos con `is_operational_resource`.
