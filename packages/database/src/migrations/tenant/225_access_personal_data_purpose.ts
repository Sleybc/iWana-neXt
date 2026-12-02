import { MigrationInterface, QueryRunner } from 'typeorm';

const DESTRUCTIVE_DOWN_ENV_VAR = 'IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN';

/** Permisos con datos personales y su finalidad de producto (PRD-MOD00 §4.3.5; validez legal pendiente, P-4). */
const PERSONAL_DATA_PURPOSES: ReadonlyArray<readonly [string, string]> = [
  [
    'crm.subscribers.read',
    'Consultar la ficha del suscriptor para prestar y gestionar el servicio contratado.',
  ],
  [
    'crm.subscribers.manage',
    'Registrar y actualizar los datos del suscriptor para prestar el servicio contratado.',
  ],
  [
    'crm.subscribers.document.read',
    'Ver y registrar el documento del titular para identificarlo en la relación con la empresa.',
  ],
  [
    'crm.blocked_data.read',
    'Consultar datos de titulares con tratamiento bloqueado cuando la gestión lo exige.',
  ],
  [
    'crm.expedientes.read',
    'Consultar los datos del prospecto para evaluar y preparar la venta del servicio.',
  ],
  [
    'crm.expedientes.manage',
    'Registrar los datos del prospecto y sus soportes para preparar la venta del servicio.',
  ],
  [
    'users.read',
    'Consultar los datos de contacto del personal interno para coordinar la operación.',
  ],
  ['users.manage', 'Crear y administrar las cuentas del personal interno de la empresa.'],
  [
    'migration.import.manage',
    'Importar datos de clientes y usuarios desde otro sistema al iniciar la operación.',
  ],
  [
    'privacy.read',
    'Consultar las autorizaciones y solicitudes de los titulares para responderlas.',
  ],
  ['privacy.manage', 'Tramitar las solicitudes de los titulares sobre sus datos personales.'],
  [
    'assurance.tickets.read',
    'Consultar los casos de soporte de los clientes para darles seguimiento.',
  ],
  ['assurance.tickets.manage', 'Registrar y atender los casos de soporte de los clientes.'],
  ['billing.payments.read', 'Consultar los pagos de los clientes para conciliar su cuenta.'],
  ['billing.payments.register', 'Registrar los pagos de los clientes y enviarles su comprobante.'],
  ['billing.invoices.read', 'Consultar los documentos de cobro emitidos a los clientes.'],
  ['billing.invoices.manage', 'Generar, emitir y enviar los documentos de cobro de los clientes.'],
  [
    'billing.policy.manage',
    'Configurar las reglas de cobro que se aplican a los contratos de los clientes.',
  ],
  ['billing.courtesies.manage', 'Otorgar y anular cortesías sobre los cobros de los clientes.'],
  [
    'operations.execution_orders.read',
    'Consultar las órdenes de trabajo con la dirección y el contacto del cliente.',
  ],
  [
    'operations.execution_orders.execute',
    'Ejecutar las órdenes de trabajo en el domicilio del cliente y registrar sus evidencias.',
  ],
  [
    'operations.execution_orders.supervise',
    'Despachar y supervisar las órdenes de trabajo en el domicilio de los clientes.',
  ],
  ['wfm.schedule.read', 'Consultar la agenda de visitas con la dirección del cliente.'],
  ['inventory.purchasing.read', 'Consultar los proveedores y sus contactos de compra.'],
  [
    'inventory.purchasing.manage',
    'Registrar proveedores y sus contactos para gestionar las compras.',
  ],
  [
    'network.provisioning.read',
    'Consultar el aprovisionamiento del servicio del cliente en la red.',
  ],
  [
    'network.provisioning.execute',
    'Asignar y liberar los recursos de red del servicio del cliente.',
  ],
  [
    'network.provisioning.certify',
    'Certificar la instalación del servicio del cliente con sus evidencias.',
  ],
  ['network.provisioning.regularize', 'Regularizar los datos de red del servicio del cliente.'],
  ['operations.tasks.read', 'Consultar las tareas operativas y a sus responsables.'],
  ['operations.tasks.manage', 'Crear y asignar tareas operativas al personal.'],
];

/**
 * Finalidad sembrada de cada perfil de sistema, por nombre y categoría: las nueve plantillas
 * estándar y los tres perfiles de sistema de las migraciones 147, 151 y 162.
 */
const SYSTEM_PROFILE_PURPOSES: ReadonlyArray<readonly [string, string, string]> = [
  [
    'Administrador general',
    'ADMIN',
    'Administrar la operación completa de la empresa y su personal.',
  ],
  [
    'Acceso estándar NOC',
    'NOC',
    'Monitorear la red y supervisar la operación del servicio de los clientes.',
  ],
  ['Acceso estándar Soporte', 'SUPPORT', 'Atender y dar soporte a los clientes sobre su servicio.'],
  [
    'Acceso estándar Comercial',
    'SALES',
    'Gestionar la venta y la relación comercial con los clientes.',
  ],
  [
    'Acceso estándar Técnico',
    'TECHNICIAN',
    'Ejecutar el trabajo de campo en el domicilio de los clientes.',
  ],
  [
    'Acceso estándar Contable',
    'ACCOUNTANT',
    'Gestionar la facturación y los pagos de los clientes.',
  ],
  ['Acceso estándar RRHH', 'HR', 'Gestionar la información del personal interno de la empresa.'],
  [
    'Acceso estándar Contratista',
    'CONTRACTOR',
    'Ejecutar trabajo de campo externo en el domicilio de los clientes.',
  ],
  [
    'Acceso estándar Auditoría',
    'AUDITOR',
    'Consultar la operación para la auditoría interna de la empresa.',
  ],
  [
    'Acceso estándar Aprovisionamiento',
    'NOC',
    'Aprovisionar y certificar en la red el servicio de los clientes.',
  ],
  [
    'Facturación y cobro',
    'ACCOUNTANT',
    'Facturar y cobrar a titulares con datos bloqueados cuando la gestión lo exige.',
  ],
  [
    'Oficial de protección de datos',
    'AUDITOR',
    'Atender las solicitudes de los titulares sobre sus datos personales.',
  ],
];

/**
 * Migración tenant 225 — catálogo y roles de empresa del contrato v1.0 de ADR-120 (RF-ACC-24,
 * RF-ACC-29).
 *
 * - El CHECK de disponibilidad admite `ADMIN_ONLY`; la 226 pasa a esa clase las claves de gobierno.
 * - El catálogo marca los permisos con datos personales (`personal_data`) y su finalidad
 *   (`purpose`); un CHECK exige finalidad a los marcados.
 * - `access_profiles.purpose` guarda la finalidad del rol de empresa (20 a 500 caracteres) y
 *   los perfiles de sistema reciben la suya.
 *
 * `down()` borra las columnas. Las finalidades sembradas se recuperan reaplicando `up()`; las
 * que escribió un administrador en un rol de empresa propio no (ADR-120 §4: la fuente para
 * recuperarlas es la auditoría). Si existe alguna, `down()` se niega salvo
 * `IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN=true`. Antes de `down()` debe revertirse la 226: el
 * CHECK original no admite `ADMIN_ONLY`.
 */
export class AccessPersonalDataPurpose2250000000225 implements MigrationInterface {
  name = 'AccessPersonalDataPurpose2250000000225';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE access_permission_catalog
        DROP CONSTRAINT IF EXISTS ck_access_permission_catalog_availability,
        ADD CONSTRAINT ck_access_permission_catalog_availability
          CHECK (availability IN ('ASSIGNABLE', 'RESERVED', 'ADMIN_ONLY')),
        ADD COLUMN IF NOT EXISTS personal_data BOOLEAN NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS purpose VARCHAR(500)
    `);
    await queryRunner.query(
      `UPDATE access_permission_catalog catalog
          SET personal_data = true, purpose = seed.purpose
         FROM unnest($1::text[], $2::text[]) AS seed(permission_key, purpose)
        WHERE catalog.permission_key = seed.permission_key`,
      [PERSONAL_DATA_PURPOSES.map(([key]) => key), PERSONAL_DATA_PURPOSES.map(([, text]) => text)],
    );
    await queryRunner.query(`
      ALTER TABLE access_permission_catalog
        DROP CONSTRAINT IF EXISTS ck_access_permission_catalog_personal_data_purpose,
        ADD CONSTRAINT ck_access_permission_catalog_personal_data_purpose
          CHECK (NOT personal_data OR purpose IS NOT NULL)
    `);

    await queryRunner.query(`
      ALTER TABLE access_profiles
        ADD COLUMN IF NOT EXISTS purpose VARCHAR(500),
        DROP CONSTRAINT IF EXISTS ck_access_profiles_purpose_length,
        ADD CONSTRAINT ck_access_profiles_purpose_length
          CHECK (purpose IS NULL OR char_length(btrim(purpose)) BETWEEN 20 AND 500)
    `);
    await queryRunner.query(
      `UPDATE access_profiles profile
          SET purpose = seed.purpose
         FROM unnest($1::text[], $2::text[], $3::text[]) AS seed(name, role, purpose)
        WHERE profile.is_system = true
          AND profile.deleted_at IS NULL
          AND profile.name = seed.name
          AND profile.base_role_constraint = seed.role`,
      [
        SYSTEM_PROFILE_PURPOSES.map(([name]) => name),
        SYSTEM_PROFILE_PURPOSES.map(([, role]) => role),
        SYSTEM_PROFILE_PURPOSES.map(([, , text]) => text),
      ],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (process.env[DESTRUCTIVE_DOWN_ENV_VAR] !== 'true') {
      const written = (await queryRunner.query(
        `SELECT 1 FROM access_profiles WHERE is_system = false AND purpose IS NOT NULL LIMIT 1`,
      )) as unknown[];
      if (written.length > 0) {
        throw new Error(
          'Migración 225: hay roles de empresa con finalidad escrita por un administrador y down() la borraría. ' +
            `Para continuar de forma destructiva, exporte ${DESTRUCTIVE_DOWN_ENV_VAR}=true.`,
        );
      }
    }

    await queryRunner.query(`
      ALTER TABLE access_profiles
        DROP CONSTRAINT IF EXISTS ck_access_profiles_purpose_length,
        DROP COLUMN IF EXISTS purpose
    `);
    await queryRunner.query(`
      ALTER TABLE access_permission_catalog
        DROP CONSTRAINT IF EXISTS ck_access_permission_catalog_personal_data_purpose,
        DROP COLUMN IF EXISTS purpose,
        DROP COLUMN IF EXISTS personal_data,
        DROP CONSTRAINT IF EXISTS ck_access_permission_catalog_availability,
        ADD CONSTRAINT ck_access_permission_catalog_availability
          CHECK (availability IN ('ASSIGNABLE', 'RESERVED'))
    `);
  }
}
