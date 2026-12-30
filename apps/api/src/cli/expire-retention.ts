import { ConfigService } from '@nestjs/config';
import { AppDataSource } from '@iwana/db';
import { CrmTitularErasureParticipant } from '../modules/crm/privacy-adapters/titular-erasure/crm-titular-erasure.participant';
import { CrmContractStandingReadAdapter } from '../modules/crm/privacy-adapters/crm-contract-standing-read.adapter';
import { BillingStandingReadAdapter } from '../modules/billing/privacy/billing-standing-read.adapter';
import { PqrRetentionReadAdapter } from '../modules/assurance/privacy/pqr-retention-read.adapter';
import { TitularPartyReadAdapter } from '../modules/parties/privacy/titular-party-read.adapter';
import { ConservationDutyService } from '../modules/privacy/retention/conservation-duty.service';
import { RetentionExpiryService } from '../modules/privacy/retention/retention-expiry.service';
import {
  createErasureAdapter,
  ensureCliEnvLoaded,
  resolveTenantSchema,
  runRolledBackInTenantSchema,
  runWithCliTenant,
} from './anonymize-titular';

export type ExpireRetentionMode = 'dry-run' | 'verify-only';

export interface ExpireRetentionFlags {
  tenant: string | null;
  mode: ExpireRetentionMode;
  help: boolean;
}

export class ExpireRetentionCliError extends Error {}

/**
 * Parsea `expire-retention`. Dry-run por defecto; ningún modo escribe.
 * `--tenant <uuid|slug>` siempre obligatorio salvo `--help`.
 */
export function parseExpireRetentionArgs(argv: string[]): ExpireRetentionFlags {
  const flags: ExpireRetentionFlags = { tenant: null, mode: 'dry-run', help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? '';
    if (arg === '--help' || arg === '-h') {
      flags.help = true;
      continue;
    }
    if (arg === '--apply') {
      throw new ExpireRetentionCliError(
        '--apply se retiró: ningún proceso anonimiza por lote; decide una persona.',
      );
    }
    if (arg === '--verify-only') {
      flags.mode = 'verify-only';
      continue;
    }
    if (arg === '--tenant' || arg.startsWith('--tenant=')) {
      if (flags.tenant) throw new ExpireRetentionCliError('--tenant no se puede repetir.');
      const value = arg === '--tenant' ? (argv[index + 1] ?? '') : arg.slice('--tenant='.length);
      if (arg === '--tenant') index += 1;
      if (!value) throw new ExpireRetentionCliError('Debes indicar --tenant <uuid|slug>.');
      flags.tenant = value;
      continue;
    }
    if (arg.startsWith('--')) {
      throw new ExpireRetentionCliError(`Opción desconocida: ${arg}.`);
    }
    throw new ExpireRetentionCliError(`Argumento inesperado: ${arg}.`);
  }
  if (flags.help) return flags;
  if (!flags.tenant) throw new ExpireRetentionCliError('Debes indicar --tenant <uuid|slug>.');
  return flags;
}

function createExpiryService(): RetentionExpiryService {
  const config = new ConfigService(process.env);
  const standing = new CrmContractStandingReadAdapter(new CrmTitularErasureParticipant(config));
  const billing = new BillingStandingReadAdapter();
  const pqr = new PqrRetentionReadAdapter();
  const duty = new ConservationDutyService(standing, billing, pqr);
  return new RetentionExpiryService(
    duty,
    standing,
    createErasureAdapter(config),
    undefined,
    pqr,
    new TitularPartyReadAdapter(config),
  );
}

function printHelp(): void {
  process.stdout.write(
    'Uso: pnpm --filter @iwana/api privacy:expire-retention --tenant <uuid|slug> [--verify-only]\n' +
      '\n' +
      '  Sin modo: dry-run. Previsualiza elegibles y, aparte, no conciliados con su código.\n' +
      '  --verify-only: solo lectura, siempre revierte; informa si el tenant quedó conciliado.\n' +
      '    esperanDecision: vencidos que solo esperan la decisión de una persona; no es un fallo.\n' +
      '    requierenRevision: vencidos dudosos o sin conciliar.\n' +
      '    noEvaluadosPorEstarEnUso: otra sesión los tenía tomados; vuelve a ejecutar.\n' +
      '    ultimaClasificacion: última anotación de la tarea diaria en lo que sigue listado.\n' +
      '  Ningún modo anonimiza ni minimiza: decide una persona.\n' +
      '  La salida es JSON con conteos, sin datos personales.\n' +
      '  Salida: 0 sin fallos; 1 error o tenant no conciliado (--verify-only).\n',
  );
}

async function main(): Promise<void> {
  ensureCliEnvLoaded();
  const flags = parseExpireRetentionArgs(process.argv.slice(2));
  if (flags.help) return printHelp();
  if (!flags.tenant) throw new ExpireRetentionCliError('Debes indicar --tenant <uuid|slug>.');

  await AppDataSource.initialize();
  try {
    const tenant = await resolveTenantSchema(AppDataSource, flags.tenant, {
      anyStatus: flags.mode === 'verify-only',
    });
    const service = createExpiryService();

    if (flags.mode === 'verify-only') {
      const verification = await runRolledBackInTenantSchema(
        AppDataSource,
        tenant.schemaName,
        (queryRunner) =>
          runWithCliTenant(queryRunner, tenant.schemaName, () =>
            service.verifyTenant(queryRunner.manager),
          ),
      );
      process.stdout.write(`${JSON.stringify({ mode: flags.mode, ...verification }, null, 2)}\n`);
      if (!verification.tenantConciliado) process.exitCode = 1;
      return;
    }

    const preview = await runRolledBackInTenantSchema(
      AppDataSource,
      tenant.schemaName,
      (queryRunner) =>
        runWithCliTenant(queryRunner, tenant.schemaName, () =>
          service.previewTenant(queryRunner.manager),
        ),
    );
    process.stdout.write(`${JSON.stringify({ mode: flags.mode, ...preview }, null, 2)}\n`);
  } finally {
    await AppDataSource.destroy();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    const message =
      error instanceof ExpireRetentionCliError
        ? error.message
        : 'La operación no se completó. No se exponen detalles sensibles; verifica la conexión y el alcance operativo.';
    process.stderr.write(`[PRIVACY-EXPIRE-RETENTION] ${message}\n`);
    process.exitCode = 1;
  });
}
