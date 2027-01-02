import { DataSource, MigrationInterface, QueryRunner } from 'typeorm';

import { isValidSchemaName } from '../../data-source';
import {
  TENANT_MIGRATIONS,
  acquireGlobalLock,
  createTenantDataSource,
  ensureTenantMigrationsTable,
  isTenantMigrationTransactional,
  releaseGlobalLock,
  type TenantMigrationLike,
} from './runner';

/**
 * Revert de migraciones tenant — contraparte de `runner.ts`.
 *
 * Asimetría deliberada respecto a la ruta de up: `runTenantMigrations` itera
 * todos los tenants activos; aquí **nunca** se itera. El schema es un argumento
 * obligatorio y se revierte uno solo. Un revert masivo accidental es la peor
 * forma posible de esta operación, así que no existe forma de expresarlo.
 *
 * Seguimiento de ADR-056: ciertas migraciones exigen
 * `IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN=true` para que su `down()` proceda sobre
 * un schema con datos. Este módulo no lee ni fija esa variable — la guarda vive
 * en la migración, que es quien sabe qué está a punto de destruir. Lo que sí
 * hace es *anunciarla* en el plan, para que el operador la vea antes de
 * disparar y no después, en un stacktrace.
 */

/** Variable de entorno que exigen las migraciones con `down()` destructivo. */
export const DESTRUCTIVE_DOWN_ENV_VAR = 'IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN';

/**
 * Migraciones cuyo `down()` consulta `DESTRUCTIVE_DOWN_ENV_VAR`.
 *
 * Se mantiene explícita en vez de inferirla: el plan debe poder anunciar el
 * requisito *sin* ejecutar nada, y no hay forma honesta de saber si un `down()`
 * va a exigir el flag salvo ejecutándolo. La sincronía con el código real la
 * verifica un test que lee las fuentes de las migraciones.
 */
export const MIGRATIONS_REQUIRING_DESTRUCTIVE_FLAG: readonly string[] = [
  'InitialTenantSchema1700000000000',
  'ExecutionOrderContractReliability0900000000000',
  'ExtendVisitRequestStatusAndOutboxOccurredAt0930000000000',
  'TemplateVersioningAndClosureGate0940000000000',
  'CreateExecutionOrderEvidenceUploadIntents0950000000000',
  'ExecutionOrderServerScope0980000000000',
  'AddExecutionOrderEvidenceCapturedAt0960000000000',
  'ExtendEvidenceUploadIntentStatus0990000000000',
  'LinkExecutionOrderEvidenceIdempotency1000000000000',
  'AlignExecutionOrderEvidenceIntentRetention1010000000000',
  'AddScheduleEventStatusExpired107',
  'AddPiiHmacColumns1080000000000',
  'DropPiiSha256HashColumns1090000000000',
  'TitularAnonymizationMarker1500000000000',
  'SubscriberVatResponsibility1530000000000',
  'SubscriberLegalRepresentativeParty1540000000000',
  'FiscalDocumentEncryption1550000000000',
  'PrivacyLegalFormatsAndPurposes1660000000000',
  'CreateCrmLifecycleChanges1580000000000',
  'CreateNetworkCatalog1600000000000',
  'CreateNetworkProvisioning1610000000000',
  'CreateRouterInterfacesAndIpv4Addresses1650000000000',
  'SubscriberNote1800000000180',
  'ContractPermanence1830000000183',
  'OperatorContractProfile1840000000184',
  'LegalTextContractTemplate1850000000185',
  'ContractDocumentGenerations1860000000186',
  'ContractSignatures1880000000188',
  'ContractTemplateContentHash1900000000190',
  'InstallationFeeUnified1910000000191',
  'ContractAutoCreationFromExpediente1920000000192',
  'BillingLineKindInstallation1930000000193',
  'MigrationImportTables1940000000194',
  'SubscriberTags1950000000195',
  'ImportExternalIdsCrmSupport1960000000196',
  'BillingImportedDocuments1970000000197',
  'ImportPromotionAndSubscriberDocuments1990000000199',
  'CatalogItemVatTreatment2010000000201',
  'BillingAdditionalLines2020000000202',
  'BillingCourtesies2030000000203',
  'BillingInstallationBreakdowns2050000000205',
  'BillingPaymentWithholdings2060000000206',
  'BillingReceiptsAndAllocationReversalReason2070000000207',
  'BillingEmailLog2080000000208',
  'MigrationMappingKindTitular2100000000210',
  'MigrationUispUsers2110000000211',
  'TicketCommentAttachments2120000000212',
  'SubscriberNoteImportColumns2210000000221',
  'PqrCun2230000000223',
  'PqrReceivedAt2240000000224',
  'AccessPersonalDataPurpose2250000000225',
  'AccessSubscriberKeysSplit2280000000228',
  'MigrationUispUsersSinDatosName2290000000229',
  'AccessOla2KeysSuspensions2300000000230',
  'AccessInventoryBillingOrgKeys2310000000231',
  'AccessTasksAssuranceKeys2320000000232',
  'AccessCrmKeys2330000000233',
  'AccessCommercialKeys2340000000234',
  'AccessGovernanceKeys2350000000235',
  'AccessWfmSearchKeys2360000000236',
  'SeedExpedienteCloseExceptionPermission2420000000242',
  'SeedInventoryCostsPermission2490000000249',
  'AddWarehouseUserRole2530000000253',
  'MobileUnits2550000000255',
  'ExtendExecutionOrderRetention2580000000258',
];

/** Migraciones cuyo down() cuenta filas incompatibles y aborta antes de alterar el schema. */
export const MIGRATIONS_WITH_ROLLBACK_PREFLIGHT: readonly string[] = [
  'SubscriberFiscalCompleteness1570000000000',
];

const EVIDENCE_RETENTION_MIGRATION = 'AlignExecutionOrderEvidenceIntentRetention1010000000000';
const EVIDENCE_IDEMPOTENCY_MIGRATION = 'LinkExecutionOrderEvidenceIdempotency1000000000000';

export interface TenantRevertStep {
  /** Nombre registrado en `typeorm_migrations`. */
  name: string;
  /** `id` de la fila a eliminar del registro. */
  registryId: number;
  /** El `down()` de esta migración exige `DESTRUCTIVE_DOWN_ENV_VAR=true`. */
  requiresDestructiveFlag: boolean;
  /** El `down()` de esta migración reporta e inspecciona datos antes de alterar el schema. */
  hasRollbackPreflight: boolean;
}

export interface TenantRevertPlan {
  schemaName: string;
  /** Pasos seleccionados en el registro: del más reciente hacia atrás. */
  steps: TenantRevertStep[];
  /** Total de migraciones aplicadas en el schema antes de revertir. */
  appliedCount: number;
}

export interface TenantRevertOptions {
  /** Cuántas migraciones revertir. Por defecto 1 — nunca más salvo petición explícita. */
  steps?: number;
  /** Resuelve e informa el plan sin tocar el schema. */
  dryRun?: boolean;
  /** Sumidero de trazas; inyectable para test. */
  logger?: Pick<Console, 'log' | 'warn'>;
}

/**
 * El 101 restaura el cuerpo legacy que la 100 vuelve incompatible con su FK.
 * Cuando ambas migraciones se revierten juntas, la 100 debe bajar primero para
 * que el 101 nunca deje instalada la combinación FK-100 + purga legacy.
 */
export function orderTenantRevertExecutionSteps(
  steps: readonly TenantRevertStep[],
): TenantRevertStep[] {
  const ordered = [...steps];

  for (let index = 0; index < ordered.length - 1; index += 1) {
    if (
      ordered[index]?.name === EVIDENCE_RETENTION_MIGRATION &&
      ordered[index + 1]?.name === EVIDENCE_IDEMPOTENCY_MIGRATION
    ) {
      const retentionStep = ordered[index];
      const idempotencyStep = ordered[index + 1];
      if (!retentionStep || !idempotencyStep) continue;

      ordered[index] = idempotencyStep;
      ordered[index + 1] = retentionStep;
      index += 1;
    }
  }

  return ordered;
}

interface AppliedRow {
  id: number;
  name: string;
}

function migrationClassByName(name: string): (new () => MigrationInterface) | undefined {
  return TENANT_MIGRATIONS.find((MigrationClass) => {
    const instance = new MigrationClass();

    return (instance.name ?? MigrationClass.name) === name;
  });
}

async function readAppliedDescending(queryRunner: QueryRunner): Promise<AppliedRow[]> {
  return (await queryRunner.query(`
    SELECT "id", "name"
    FROM "typeorm_migrations"
    ORDER BY "id" DESC
  `)) as AppliedRow[];
}

/**
 * Resuelve qué se revertiría, sin ejecutar nada.
 *
 * Falla antes de tocar el schema si alguna de las migraciones registradas no
 * tiene clase conocida: revertir a ciegas una migración que este build no
 * conoce dejaría el registro mintiendo sobre el estado real del schema.
 */
export async function planTenantRevert(
  queryRunner: QueryRunner,
  schemaName: string,
  steps = 1,
): Promise<TenantRevertPlan> {
  if (!Number.isInteger(steps) || steps < 1) {
    throw new Error(
      `El número de migraciones a revertir debe ser un entero >= 1 (recibido: ${steps}).`,
    );
  }

  await ensureTenantMigrationsTable(queryRunner);
  const applied = await readAppliedDescending(queryRunner);
  const selected = applied.slice(0, steps);

  const plan: TenantRevertPlan = {
    schemaName,
    appliedCount: applied.length,
    steps: selected.map((row) => ({
      name: row.name,
      registryId: row.id,
      requiresDestructiveFlag: MIGRATIONS_REQUIRING_DESTRUCTIVE_FLAG.includes(row.name),
      hasRollbackPreflight: MIGRATIONS_WITH_ROLLBACK_PREFLIGHT.includes(row.name),
    })),
  };

  for (const step of plan.steps) {
    if (!migrationClassByName(step.name)) {
      throw new Error(
        `El schema "${schemaName}" registra la migración "${step.name}", que no existe en este build. ` +
          `No se puede revertir lo que no se puede cargar: el registro quedaría desincronizado del schema real. ` +
          `Ejecute el revert desde un build que contenga esa migración.`,
      );
    }
  }

  return plan;
}

/**
 * Revierte las últimas `steps` migraciones aplicadas a UN schema de tenant.
 *
 * Consistencia transaccional (default, ADR-066): cada paso ejecuta `down()` y el
 * `DELETE` de su fila en `typeorm_migrations` dentro de la misma transacción.
 * En PostgreSQL el DDL es transaccional, así que un `down()` que falle a mitad
 * deja el schema y el registro en el mismo estado previo.
 *
 * Migraciones con `transactional = false`: `down()` corre fuera de TX y el
 * bookkeeping se elimina en una TX aparte. No hay atomicidad DDL↔registro; el
 * `down()` debe ser idempotente (`IF EXISTS`). Si falla el paso N de M, los
 * pasos anteriores ya commiteados siguen siendo válidos.
 */
export async function revertTenantMigrations(
  baseDataSource: DataSource,
  schemaName: string,
  options: TenantRevertOptions = {},
): Promise<TenantRevertPlan> {
  const { steps = 1, dryRun = false, logger = console } = options;

  if (!isValidSchemaName(schemaName)) {
    throw new Error(
      `Schema name invalido: "${schemaName}". Solo se aceptan schemas tenant_* (^tenant_[a-z][a-z0-9_]{0,54}$).`,
    );
  }

  await acquireGlobalLock(baseDataSource);

  let tenantDs: DataSource | null = null;
  try {
    tenantDs = createTenantDataSource(baseDataSource, schemaName, `tenant-revert-${schemaName}`);
    await tenantDs.initialize();

    const queryRunner = tenantDs.createQueryRunner();
    try {
      const plan = await planTenantRevert(queryRunner, schemaName, steps);

      if (plan.steps.length === 0) {
        logger.log(`[REVERT] ${schemaName}: no hay migraciones aplicadas. Nada que revertir.`);

        return plan;
      }

      const executionSteps = orderTenantRevertExecutionSteps(plan.steps);
      if (
        !dryRun &&
        executionSteps.some((step) => step.name === EVIDENCE_RETENTION_MIGRATION) &&
        process.env[DESTRUCTIVE_DOWN_ENV_VAR] !== 'true'
      ) {
        throw new Error(
          `El revert de ${EVIDENCE_RETENTION_MIGRATION} exige ` +
            `${DESTRUCTIVE_DOWN_ENV_VAR}=true antes de ejecutar cualquier paso; ` +
            `la operación fue abortada sin modificar el schema.`,
        );
      }

      for (let index = 0; index < executionSteps.length; ) {
        const step = executionSteps[index];
        if (!step) {
          index += 1;
          continue;
        }

        const coordinatedSteps = executionSteps.slice(index, index + 2);
        const coordinatesEvidencePair =
          coordinatedSteps.length === 2 &&
          coordinatedSteps[0]?.name === EVIDENCE_IDEMPOTENCY_MIGRATION &&
          coordinatedSteps[1]?.name === EVIDENCE_RETENTION_MIGRATION;
        const flagNote = step.requiresDestructiveFlag
          ? ` (exige ${DESTRUCTIVE_DOWN_ENV_VAR}=true)`
          : '';
        const preflightNote = step.hasRollbackPreflight
          ? ' (preflight: comprueba vat_responsibility NULL)'
          : '';

        if (dryRun) {
          logger.log(
            `[REVERT] [dry-run] revertiría ${schemaName} <- ${step.name}${flagNote}${preflightNote}`,
          );
          index += 1;
          continue;
        }

        if (coordinatesEvidencePair) {
          const retentionStep = coordinatedSteps[1];
          logger.log(
            `[REVERT] ${schemaName} <- ${step.name} + ${retentionStep?.name ?? EVIDENCE_RETENTION_MIGRATION}${flagNote}`,
          );
          await revertTenantMigrationStepsAtomically(queryRunner, coordinatedSteps);
          logger.log(
            `[REVERT] ${schemaName} <- ${step.name} + ${retentionStep?.name ?? EVIDENCE_RETENTION_MIGRATION}: revertidas`,
          );
          index += 2;
          continue;
        }

        logger.log(`[REVERT] ${schemaName} <- ${step.name}${flagNote}${preflightNote}`);
        await revertSingleStep(queryRunner, step);
        logger.log(`[REVERT] ${schemaName} <- ${step.name}: revertida`);
        index += 1;
      }

      return plan;
    } finally {
      await queryRunner.release();
    }
  } finally {
    if (tenantDs?.isInitialized) {
      await tenantDs.destroy();
    }
    await releaseGlobalLock(baseDataSource);
  }
}

function wrapNonTransactionalRevertFailure(migrationName: string, error: unknown): Error {
  const detail = error instanceof Error ? error.message : String(error);
  const wrapped = new Error(
    `El revert no transaccional de "${migrationName}" falló. ` +
      `Verifique manualmente el estado del schema: el DDL pudo haberse revertido parcialmente. ` +
      `Detalle: ${detail}`,
  );
  if (error instanceof Error) {
    wrapped.cause = error;
  }
  return wrapped;
}

/**
 * Revierte un paso: camino transaccional (default) o down() fuera de TX +
 * DELETE de bookkeeping en TX (ADR-066). Exportada para tests unitarios.
 */
export async function revertTenantMigrationStep(
  queryRunner: QueryRunner,
  migration: TenantMigrationLike,
  registryId: number,
  migrationName: string,
): Promise<void> {
  const transactional = isTenantMigrationTransactional(migration);

  if (transactional) {
    await queryRunner.startTransaction();
    try {
      await migration.down(queryRunner);
      await queryRunner.query(`DELETE FROM "typeorm_migrations" WHERE "id" = $1`, [registryId]);
      await queryRunner.commitTransaction();
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    }
    return;
  }

  try {
    await migration.down(queryRunner);
  } catch (error) {
    throw wrapNonTransactionalRevertFailure(migrationName, error);
  }

  await queryRunner.startTransaction();
  try {
    await queryRunner.query(`DELETE FROM "typeorm_migrations" WHERE "id" = $1`, [registryId]);
    await queryRunner.commitTransaction();
  } catch (error) {
    await queryRunner.rollbackTransaction();
    throw wrapNonTransactionalRevertFailure(migrationName, error);
  }
}

/** Revierte 100 y 101 en una sola TX, en el orden seguro 100 -> 101. */
async function revertTenantMigrationStepsAtomically(
  queryRunner: QueryRunner,
  steps: readonly TenantRevertStep[],
): Promise<void> {
  await queryRunner.startTransaction();
  try {
    for (const step of steps) {
      const MigrationClass = migrationClassByName(step.name);
      if (!MigrationClass) {
        throw new Error(`Migración "${step.name}" no resoluble en este build.`);
      }

      const migration = new MigrationClass() as TenantMigrationLike;
      await migration.down(queryRunner);
      await queryRunner.query(`DELETE FROM "typeorm_migrations" WHERE "id" = $1`, [
        step.registryId,
      ]);
    }
    await queryRunner.commitTransaction();
  } catch (error) {
    await queryRunner.rollbackTransaction();
    throw error;
  }
}

async function revertSingleStep(queryRunner: QueryRunner, step: TenantRevertStep): Promise<void> {
  const MigrationClass = migrationClassByName(step.name);

  if (!MigrationClass) {
    // Inalcanzable: planTenantRevert ya lo validó antes de ejecutar nada.
    throw new Error(`Migración "${step.name}" no resoluble en este build.`);
  }

  const migration = new MigrationClass() as TenantMigrationLike;
  await revertTenantMigrationStep(queryRunner, migration, step.registryId, step.name);
}
