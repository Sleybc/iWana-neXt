# Spec — MOD04 · Importación de usuarios: estado, roles de empresa y despacho

**Versión:** 1.0
**Estado:** aprobada por el usuario el 2026-11-28 (diseño: «Apruebo el diseño»; texto: «Apruebo la spec»).
**Fecha:** 2026-11-28
**Emisor:** Claude Code
**Módulos:** MOD04 Usuarios · control de acceso (roles de empresa, [ADR-040](../adrs/ADR-040-Configuracion-Control-Plane-Organizacion-Acceso.md) D4)
**Relacionado:** [UX de la creación masiva asíncrona](UX-MOD04-BULKCREATE-ASYNC-OLA-C-v1.0.md) · [diseño de la importación masiva](2026-06-13-Bulk-Import-Users-Design.md) (dejaba los roles de empresa fuera de la fase 1) · [spec de usuarios de UISP](2026-11-15-transversal-importacion-uisp-usuarios.md) (precedente de alta inactiva, ADR-110 D15) · [ADR-063](../adrs/ADR-063-Admin-Principal-Explicito-MOD04.md)

---

## 0. Problema

«Importar CSV» lee desde `576237d2` el archivo de «Exportar», pero solo toma correo, rol, nombres, apellidos, teléfono, cargo y documento. Al copiar usuarios de un entorno a otro se pierden tres columnas que el archivo sí trae:

- **Estado.** Todo usuario nace en «Pendiente de verificación», aunque en el origen estuviera «Inactivo». En el archivo del 2026-11-28, 40 de 66 filas estaban inactivas.
- **Roles de empresa.** Se asignan después, a mano y uno por uno.
- **Disponible para despacho operativo.** Se ignora y se aplica el valor por defecto del rol: los 29 técnicos quedaron disponibles, pero en el origen eran 12.

## 1. Alcance

Entra:

- Leer las tres columnas del archivo exportado y de la plantilla.
- Validarlas en la vista previa.
- Aplicarlas en el job de creación masiva, fila por fila.

No entra:

- **Administrador principal.** Se asigna a mano ([ADR-063](../adrs/ADR-063-Admin-Principal-Explicito-MOD04.md)).
- **Columnas de verificación en dos pasos, correo verificado, fechas, foto e identificador.**
- **Crear roles de empresa que no existan.** Se configuran antes en la empresa de destino, porque no se copian entre entornos.
- **Actualizar usuarios ya existentes.** Una fila con un correo que ya existe sigue fallando con «El email ya existe».

## 2. Comportamiento

### 2.1 Columnas

| Campo    | Plantilla               | Archivo exportado                    |
| -------- | ----------------------- | ------------------------------------ |
| Estado   | `status`                | «Estado»                             |
| Roles    | `companyRoles`          | «Roles de empresa»                   |
| Despacho | `isOperationalResource` | «Disponible para despacho operativo» |

Las tres son opcionales. Los encabezados se reconocen sin distinguir tildes ni mayúsculas, como los demás campos (`users-import-csv.ts`). La plantilla descargable las agrega al final.

### 2.2 Estado

| Valor en el archivo                                         | Resultado                                                                                                                                                  |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| «Inactivo» o `INACTIVE`                                     | El usuario nace inactivo.                                                                                                                                  |
| «Pendiente de verificación», `PENDING_VERIFICATION` o vacío | Nace pendiente de verificación, como hoy.                                                                                                                  |
| «Activo» o `ACTIVE`                                         | Nace pendiente de verificación. La vista previa avisa en la fila: «Se crea pendiente: la persona debe crear su contraseña para activarse». No es un error. |
| «Suspendido», `SUSPENDED` o cualquier otro valor            | Error de la fila: «Estado no importable: "<valor>"».                                                                                                       |

Un usuario inactivo:

- **No recibe contraseña temporal en el resultado.** La cuenta se crea con una contraseña aleatoria que nadie conoce y con `passwordResetRequired`.
- **Se activa a mano.** Un administrador cambia su estado y usa «Restablecer contraseña».
- **Sigue la importación de UISP en el despacho.** Si la fila no dice nada sobre despacho, queda no disponible, igual que en esa importación (`users-migration-provisioning.adapter.ts`). Si la fila lo pide, se respeta lo que diga.

### 2.3 Roles de empresa

- **Formato.** Nombres separados por `;`, como los escribe la exportación. Se recortan los espacios y se descartan los vacíos y los repetidos.
- **Traducción.** La vista previa cruza cada nombre con los roles de empresa **activos** de la empresa (`GET /access-control/profiles`).
  - La comparación no distingue mayúsculas ni tildes.
  - Si dos roles activos solo se diferencian en eso, el nombre se trata como ambiguo.
- **Nombre que no se puede asignar.** Es un **aviso de la fila**, no un error: el usuario se crea igual con los roles válidos. Pasa en cuatro casos:
  - el nombre no existe;
  - es ambiguo;
  - el rol está inactivo;
  - no es compatible con el rol base de la fila (`baseRoleConstraint`).

  El aviso nombra cada rol descartado y su motivo: «no existe en esta empresa», «no es para el rol <rol>».

- **Sin permiso de lectura.** Si quien importa no puede leer los roles de empresa (`ACCESS_PROFILES_READ`), la vista previa muestra un aviso general («Los roles de empresa no se importan: no tienes permiso para verlos») y no envía ninguno.
- **Sin permiso de asignación.** Si puede leerlos pero no asignarlos (`ACCESS_ASSIGNMENTS_MANAGE`), pasa lo mismo, con el texto «… no tienes permiso para asignarlos».
- **Envío.** El portal envía los ids de los roles válidos en `accessProfileIds`. El job no traduce nombres.

### 2.4 Despacho operativo

| Valor              | Resultado                                                                                    |
| ------------------ | -------------------------------------------------------------------------------------------- |
| «Sí», `true`, `1`  | Disponible.                                                                                  |
| «No», `false`, `0` | No disponible.                                                                               |
| Vacío              | Valor por defecto: el del rol (`defaultOperationalResourceForRole`), salvo inactivos (§2.2). |
| Otro valor         | Error de la fila: «Disponible para despacho: use Sí o No».                                   |

### 2.5 Vista previa

La tabla suma dos columnas, «Estado» y «Roles de empresa»; esta última muestra los roles que se asignarán. Los avisos se muestran debajo de la fila, distintos de los errores: no bloquean el envío.

El resumen cuenta tres grupos:

- filas válidas;
- filas válidas con aviso;
- filas con error.

### 2.6 Resultado

En `succeeded`:

- Cada fila suma `status` y, cuando hubo aviso al asignar roles, `warning` con un texto sin datos personales. Ejemplo: «Creado sin los roles de empresa: uno ya no existe».
- Las filas inactivas no traen `temporaryPassword`.

La pantalla de credenciales solo lista las filas que sí tienen contraseña, y aparte indica cuántas se crearon inactivas.

## 3. API

### 3.1 Contrato

`users-bulk-create.contract.ts` y `BulkCreateUsersRequestSchema`, que sigue siendo `.strict()`, suman en cada fila:

- `status?: 'PENDING_VERIFICATION' | 'INACTIVE'`;
- `accessProfileIds?: string[]` (uuid, sin repetidos, máximo 20);
- `isOperationalResource?: boolean` (ya existe).

La huella de idempotencia de `bulkCreate` incluye los dos campos nuevos, y el payload del job los copia.

### 3.2 Permisos

Si alguna fila trae `accessProfileIds`, `bulkCreate` exige que quien importa tenga `ACCESS_ASSIGNMENTS_MANAGE` y rol `ADMIN`, lo mismo que pide `PUT /access-control/users/:userId/profiles`. Si no los tiene, responde 403 antes de encolar nada.

### 3.3 Job

Por cada fila, en `executeBulkCreateJob`:

1. **Alta.** `UsersService.create` recibe el estado inicial. `buildInitialUserState` acepta `INACTIVE` solo por esta vía; el alta individual no cambia. El estado queda en la auditoría `CREATE`, que ya registra `status`.
2. **Roles.** Si hay `accessProfileIds`, se asignan con `AccessControlService.replaceUserProfiles`, en nombre de quien importa. Así se aplican sus validaciones (rol activo, compatibilidad con el rol base, gobierno) y su auditoría `UPDATE` de `user_access_profiles`.
   - `UsersModule` ya importa `AccessControlModule` y este exporta el servicio, así que no hace falta un puerto nuevo.
3. **Fallo de la asignación.** Si la asignación falla (rol desactivado entre la vista previa y el job, incompatibilidad), el usuario **queda creado** y la fila va a `succeeded` con `warning`. No se deshace el alta.
4. **Reintento.** La clave de idempotencia por fila (`bulk:<lote>:<fila>`) devuelve el usuario ya creado; en ese caso la asignación se repite, porque `replaceUserProfiles` reemplaza el conjunto completo y es idempotente.

## 4. Seguridad

- **Activación.** El archivo no puede activar cuentas: §2.2 convierte «Activo» en pendiente.
- **Contraseñas.** No se generan contraseñas visibles para cuentas inactivas (§2.6).
- **Permisos de roles.** La asignación de roles exige los mismos permisos que la pantalla de edición (§3.2) y pasa por el mismo servicio, con sus validaciones.
- **Datos personales.** Los avisos y la auditoría no llevan datos personales: nombran roles y motivos, no personas.

## 5. Pruebas

- **Parser** (`users-import-csv.spec.ts`):
  - las tres columnas desde el archivo exportado y desde la plantilla;
  - roles separados por `;` con espacios y repetidos;
  - valores no válidos de estado y de despacho.
- **Vista previa** (`BulkImportUsersModal.spec.tsx`):
  - aviso de «Activo»;
  - rol de empresa inexistente, ambiguo e incompatible;
  - falta de permiso;
  - el envío lleva `status`, `accessProfileIds` e `isOperationalResource`.
- **Contrato** (`bulk-create-users.dto.spec.ts`): acepta `INACTIVE` y rechaza `ACTIVE` y `SUSPENDED`; el tope de 20 roles y los uuid repetidos.
- **Servicio:**
  - el alta inactiva no trae contraseña en el resultado y queda no disponible para despacho por defecto;
  - los roles se asignan;
  - la asignación fallida deja la fila con aviso;
  - el 403 de §3.2;
  - el reintento no duplica.
- **Integración contra Postgres:** un lote con una fila inactiva con un rol de empresa y una fila pendiente sin roles. Comprueba estado, `user_access_profiles`, `is_operational_resource` y las dos auditorías.

## 6. Criterio de aceptación

Se importa en el entorno estable el archivo `usuarios-2026-11-28.csv` de Windows, con el rol de empresa «Técnico» creado antes:

- Quedan 40 inactivos y 26 pendientes. Los dos «Activo» quedan pendientes, con aviso en la vista previa.
- Una persona queda con el rol «Técnico».
- Quedan 12 técnicos disponibles para despacho.
- Los 40 inactivos no aparecen en la pantalla de credenciales.
