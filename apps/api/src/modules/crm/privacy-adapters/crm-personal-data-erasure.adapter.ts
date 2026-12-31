import { AssuranceTitularErasureParticipant } from '../../assurance/privacy/assurance-titular-erasure.participant';
import { NetworkTitularErasureParticipant } from '../../network/privacy/network-titular-erasure.participant';
import { SupplierProfileReadAdapter } from '../../inventory/privacy/supplier-profile-read.adapter';
import {
  erasureCandidatesChanged,
  erasureSupplierProfile,
} from '../../privacy/requests/erasure-errors';
import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { STORAGE_PORT, type StoragePort } from '@iwana/storage';
import type { ErasureBlocker, ErasureCategory } from '@iwana/shared';
import { ExpedienteStatus } from '@iwana/shared';
import { QueryFailedError, type EntityManager, type QueryRunner } from 'typeorm';
import { summarizeErrorForLog, TenantContext } from '@iwana/db';
import {
  IPersonalDataErasurePort,
  type PersonalDataErasurePlan,
  type PersonalDataErasureTarget,
  type ProspectIdentity,
  type TitularDocument,
  type TitularPartyDocument,
} from '../../privacy/ports/personal-data-erasure.port';
import { MediaTitularErasureParticipant } from '../../media/privacy/media-titular-erasure.participant';
import { PartyTitularErasureParticipant } from '../../parties/privacy/party-titular-erasure.participant';
import { UserAccountErasureParticipant } from '../../users/privacy/user-account-erasure.participant';
import { CrmTitularErasureParticipant } from './titular-erasure/crm-titular-erasure.participant';
import { WfmTitularErasureParticipant } from '../../wfm/privacy/wfm-titular-erasure.participant';
import { ExecutionOrderTitularErasureParticipant } from '../../tasks/privacy/execution-order-titular-erasure.participant';
import { OperationalTaskTitularErasureParticipant } from '../../tasks/privacy/operational-task-titular-erasure.participant';
import { BillingTitularErasureParticipant } from '../../billing/privacy/billing-titular-erasure.participant';
import { MigrationTitularErasureParticipant } from '../../migration/privacy/migration-titular-erasure.participant';
import { InventoryTitularErasureParticipant } from '../../inventory/privacy/inventory-titular-erasure.participant';
import {
  columnOf,
  readTenantColumns,
  tableExists,
  type ErasureKeys,
  type TenantColumn,
} from './titular-erasure/titular-erasure-sql';
import {
  erasurePartyIds,
  type TitularErasureParticipant,
  type TitularErasureScope,
  type TitularErasureTableResult,
} from './titular-erasure/titular-erasure.types';

const CATEGORIES = [
  'IDENTIFICACION',
  'CONTACTO',
  'UBICACION',
  'FISCAL',
  'COMERCIAL',
  'EVIDENCIA_CONSENTIMIENTO',
  'CUENTA_USUARIO',
  'EVIDENCIA_DOCUMENTAL',
  'OPERACION_CAMPO',
] as const satisfies readonly ErasureCategory[];

/**
 * SQLSTATE que delatan una deriva entre el SQL de un participante y el esquema
 * tenant (tabla o columna ausente, literal fuera del enum, tipos incompatibles).
 * Son fallos esperables del alcance: se responden con código de dominio y no
 * como 500 genérico.
 */
const PARTICIPANT_SCHEMA_SQLSTATES = new Set(['42P01', '42703', '22P02', '42883', '42804']);

type ParticipantPhase = 'resolveScope' | 'plan' | 'apply';

interface NamedParticipant {
  name: string;
  participant: TitularErasureParticipant;
}

interface ResolvedScope {
  scope: TitularErasureScope;
  candidateExpedienteIds: string[];
  blockers: ErasureBlocker[];
  results: TitularErasureTableResult[];
}

@Injectable()
export class CrmPersonalDataErasureAdapter extends IPersonalDataErasurePort {
  private readonly logger = new Logger(CrmPersonalDataErasureAdapter.name);
  private readonly participants: readonly NamedParticipant[];
  private readonly assurance: AssuranceTitularErasureParticipant;
  private readonly network: NetworkTitularErasureParticipant;
  private readonly suppliers: SupplierProfileReadAdapter;

  constructor(
    private readonly crm: CrmTitularErasureParticipant,
    private readonly party: PartyTitularErasureParticipant,
    private readonly users: UserAccountErasureParticipant,
    private readonly wfm: WfmTitularErasureParticipant,
    private readonly executionOrders: ExecutionOrderTitularErasureParticipant,
    private readonly operationalTasks: OperationalTaskTitularErasureParticipant,
    private readonly media: MediaTitularErasureParticipant,
    @Optional()
    @Inject(BillingTitularErasureParticipant)
    private readonly billing?: BillingTitularErasureParticipant,
    @Optional()
    @Inject(AssuranceTitularErasureParticipant)
    assurance?: AssuranceTitularErasureParticipant,
    @Optional()
    @Inject(NetworkTitularErasureParticipant)
    network?: NetworkTitularErasureParticipant,
    @Optional()
    @Inject(SupplierProfileReadAdapter)
    suppliers?: SupplierProfileReadAdapter,
    @Optional()
    @Inject(MigrationTitularErasureParticipant)
    migration?: MigrationTitularErasureParticipant,
    @Optional()
    @Inject(STORAGE_PORT)
    private readonly storage?: StoragePort,
    @Inject(InventoryTitularErasureParticipant)
    inventory?: InventoryTitularErasureParticipant,
  ) {
    super();
    // Sin valores por defecto: un cableado olvidado fallaba en silencio con
    // participantes creados con un ConfigService vacío. Falla cerrado aquí.
    if (!assurance || !network || !suppliers || !migration || !inventory) {
      throw new Error(
        'CrmPersonalDataErasureAdapter exige assurance, network, suppliers, migration e inventory; registra sus módulos.',
      );
    }
    this.assurance = assurance;
    this.network = network;
    this.suppliers = suppliers;
    this.participants = [
      { name: 'crm', participant: crm },
      { name: 'party', participant: party },
      { name: 'users', participant: users },
      { name: 'assurance', participant: assurance },
      { name: 'wfm', participant: wfm },
      { name: 'execution-orders', participant: executionOrders },
      { name: 'operational-tasks', participant: operationalTasks },
      { name: 'network', participant: network },
      { name: 'media', participant: media },
      ...(billing ? [{ name: 'billing', participant: billing }] : []),
      { name: 'migration', participant: migration },
      { name: 'inventory', participant: inventory },
    ];
  }

  async titularDocument(
    partyId: string,
    ctx: { manager: EntityManager },
  ): Promise<TitularPartyDocument> {
    return this.party.document(partyId, this.requireTransaction(ctx.manager));
  }

  async lockTitular(
    partyId: string,
    document: TitularDocument,
    ctx: { manager: EntityManager },
  ): Promise<void> {
    const qr = this.requireTransaction(ctx.manager);
    const unlinked = (await this.crm.findUnlinkedSubscribers(qr, document)).flatMap((row) =>
      row.proven ? [row.id] : [],
    );
    const find = async (lock: boolean): Promise<string[]> => {
      const partyIds = await this.party.findScopeIds(qr, [partyId], document.hmac, false);
      const subscriberIds = await this.crm.findScopeSubscriberIds(qr, partyIds, unlinked, lock);
      return [
        ...subscriberIds,
        ...(lock ? await this.party.findScopeIds(qr, [partyId], document.hmac, true) : partyIds),
      ];
    };
    await qr.query('SAVEPOINT titular_lock');
    // Si un alta dejó algo durante la espera, se suelta todo: tomarlo ahora rompería el orden.
    while (!this.sameSet(await find(true), await find(false))) {
      await qr.query('ROLLBACK TO SAVEPOINT titular_lock');
    }
    await qr.query('RELEASE SAVEPOINT titular_lock');
  }

  async lockScope(
    target: PersonalDataErasureTarget & { expedienteIds?: string[] },
    ctx: { manager: EntityManager },
  ): Promise<void> {
    const qr = this.requireTransaction(ctx.manager);
    const scope = {
      partyIds: erasurePartyIds(target),
      documentHmac: target.requesterDocumentHmac,
      expedienteIds: target.expedienteIds ?? [],
    };
    const locked = await this.crm.findScopeIds(qr, scope, true);
    await this.party.findScopeIds(qr, scope.partyIds, scope.documentHmac, true);
    // Lo que apareció durante la espera no está tomado: tomarlo ahora rompería el orden.
    if (!this.sameSet(locked, await this.crm.findScopeIds(qr, scope, false))) {
      throw erasureCandidatesChanged();
    }
  }

  prospectIdentities(
    expedienteIds: string[],
    ctx: { manager: EntityManager },
  ): Promise<ProspectIdentity[]> {
    return this.crm.prospectIdentities(ctx.manager, expedienteIds);
  }

  async tryLockProspect(
    scope: Parameters<IPersonalDataErasurePort['tryLockProspect']>[0],
    ctx: { manager: EntityManager },
  ): Promise<boolean> {
    const qr = this.requireTransaction(ctx.manager);
    const own = {
      partyIds: scope.partyIds,
      documentHmac: null,
      expedienteIds: scope.expedienteIds,
      subscriberIds: scope.subscriberIds,
    };
    await qr.query('SAVEPOINT prospect_lock');
    const locked = await this.crm.findScopeIds(qr, own, 'SKIP LOCKED');
    const taken =
      (await this.party.tryLockDocuments(qr, scope.documents)) &&
      this.sameSet(
        await this.party.findScopeIds(qr, scope.partyIds, null, 'SKIP LOCKED'),
        scope.partyIds,
      ) &&
      // Falta lo que otra sesión tiene y lo que apareció mientras tanto.
      this.sameSet(locked, await this.crm.findScopeIds(qr, own, false));
    if (!taken) await qr.query('ROLLBACK TO SAVEPOINT prospect_lock');
    await qr.query('RELEASE SAVEPOINT prospect_lock');
    return taken;
  }

  async plan(
    target: PersonalDataErasureTarget,
    ctx: { manager: EntityManager },
  ): Promise<PersonalDataErasurePlan> {
    this.assertBillingParticipantRegistered();
    const qr = this.requireTransaction(ctx.manager);
    const resolved = await this.resolve(target, qr);
    const counts = Object.fromEntries(CATEGORIES.map((category) => [category, 0])) as Record<
      ErasureCategory,
      number
    >;
    for (const result of resolved.results) counts[result.category] += result.selected;
    return {
      candidateExpedienteIds: resolved.candidateExpedienteIds,
      blockers: resolved.blockers.filter(
        (
          blocker,
        ): blocker is Extract<
          ErasureBlocker,
          | 'UNRECONCILED_TITULAR'
          | 'ACTIVE_USER_ACCOUNT'
          | 'SUPPLIER_PROFILE_LINKED'
          | 'TITULAR_DOCUMENT_REVIEW'
        > =>
          blocker === 'TITULAR_DOCUMENT_REVIEW' ||
          blocker === 'UNRECONCILED_TITULAR' ||
          blocker === 'ACTIVE_USER_ACCOUNT' ||
          blocker === 'SUPPLIER_PROFILE_LINKED',
      ),
      counts,
    };
  }

  async anonymize(
    input: PersonalDataErasureTarget & { expedienteIds: string[]; actorId: string },
    ctx: { manager: EntityManager },
  ): Promise<{ categories: ErasureCategory[]; changedRows: number; fileKeys: string[] }> {
    this.assertBillingParticipantRegistered();
    const qr = this.requireTransaction(ctx.manager);
    await qr.query(`SELECT set_config('iwana.titular_erasure', 'on', true)`);
    const resolved = await this.resolve(input, qr);
    if (!this.sameSet(input.expedienteIds, resolved.candidateExpedienteIds)) {
      throw erasureCandidatesChanged();
    }
    if (resolved.blockers.includes('ACTIVE_USER_ACCOUNT')) {
      throw new ConflictException({
        code: 'PRIVACY_ERASURE_ACTIVE_ACCOUNT',
        message: 'Una cuenta enlazada debe darse de baja antes de suprimir los datos.',
      });
    }
    if (resolved.blockers.includes('UNRECONCILED_TITULAR')) {
      throw new ConflictException({
        code: 'PRIVACY_ERASURE_UNRECONCILED_TITULAR',
        message: 'El titular debe conciliarse antes de suprimir los datos.',
      });
    }

    if (resolved.blockers.includes('SUPPLIER_PROFILE_LINKED')) throw erasureSupplierProfile();

    const applied: TitularErasureTableResult[] = [];
    for (const entry of this.participants) {
      applied.push(
        ...(await this.runParticipant(entry, 'apply', () =>
          entry.participant.apply(resolved.scope, qr, 'apply'),
        )),
      );
    }
    const residual = applied.reduce((sum, result) => sum + result.residual, 0);
    if (residual > 0) {
      throw new ConflictException({
        code: 'PRIVACY_ERASURE_VERIFICATION_FAILED',
        message: 'La verificación de anonimización no se completó; no se aplicaron cambios.',
      });
    }
    const changedByTable = new Map<string, number>();
    const categories = new Set<ErasureCategory>();
    for (const result of applied) {
      changedByTable.set(
        result.table,
        Math.max(changedByTable.get(result.table) ?? 0, result.changed),
      );
      if (result.changed > 0) categories.add(result.category);
    }
    return {
      categories: [...categories],
      changedRows: [...changedByTable.values()].reduce((sum, changed) => sum + changed, 0),
      fileKeys: this.fileKeysOf(applied),
    };
  }

  async removeFiles(fileKeys: string[]): Promise<void> {
    if (fileKeys.length === 0) return;
    if (!this.storage) {
      throw new Error('La supresión requiere storage para retirar los soportes del titular.');
    }
    // Antes del primer borrado: una sola clave ajena no deja borrar ninguna.
    const { schemaName } = TenantContext.getOrThrow();
    if (
      fileKeys.some((key) => !key.startsWith(`${schemaName}/`) || key.split('/').includes('..'))
    ) {
      throw new Error('Clave de archivo fuera del schema del tenant.');
    }
    // atajo: un archivo borrado no vuelve; si falla el borrado de otro o el commit, sus filas
    // regresan sin él (repetir es seguro). Subir a una cola de borrado si llega a ocurrir.
    let deleted = 0;
    try {
      for (const key of fileKeys) {
        await this.storage.deleteObject(key);
        deleted += 1;
      }
    } catch (error) {
      this.logger.error(
        `Borrado de archivos incompleto: ${deleted} de ${fileKeys.length} borrados.`,
      );
      throw error;
    }
  }

  private fileKeysOf(results: TitularErasureTableResult[]): string[] {
    return [...new Set(results.flatMap((result) => result.fileKeys ?? []))];
  }

  /**
   * Entrada común al CLI de emergencia: las mismas instancias y reglas se usan sin Nest.
   * `remediation`: todo el alcance ya se anonimizó, así que ser proveedor no detiene la limpieza.
   */
  async applyScope(
    scope: TitularErasureScope,
    qr: QueryRunner,
    mode: 'dry-run' | 'apply',
    remediation = false,
  ): Promise<{ results: TitularErasureTableResult[]; fileKeys: string[] }> {
    this.assertBillingParticipantRegistered();
    await this.resolveParticipants(scope, qr);
    if (mode === 'apply') {
      if (!remediation) await this.assertNotSupplier(scope, qr);
      const active = await this.users.activeAccountCount(scope.userIds, qr);
      if (active > 0) {
        throw new Error(`Hay ${active} cuenta(s) enlazada(s) activa(s); no se aplicaron cambios.`);
      }
    }
    const results: TitularErasureTableResult[] = [];
    for (const { participant } of this.participants) {
      results.push(...(await participant.apply(scope, qr, mode)));
    }
    return { results, fileKeys: this.fileKeysOf(results) };
  }

  /**
   * Alcance explícito de prospecto (H-EXP B2-R2, D-EXP-2): toma solo el
   * expediente indicado y lo revalida en la transacción con `FOR UPDATE`
   * (DESCARTADO, sin suscriptor enlazado, sin contrato). Lo que haya con su
   * número en otras filas lo decide el motor. Nunca amplía por
   * HMAC: el HMAC, si viene, se ignora. Si algo falla, blocker y ningún
   * cambio; los demás participantes reciben el mismo alcance vacío fuera
   * del expediente y no escriben fuera de él.
   */
  private async resolveProspectScope(
    target: PersonalDataErasureTarget,
    qr: QueryRunner,
  ): Promise<ResolvedScope> {
    const expedienteId = target.prospectExpedienteId as string;
    const rows = (await qr.query(
      `SELECT e.id::text AS id, e.status AS status,
              EXISTS (SELECT 1 FROM subscribers s WHERE s.expediente_id = e.id) AS has_subscriber,
              EXISTS (
                SELECT 1 FROM subscribers s
                JOIN contracts c ON c.subscriber_id = s.id AND c.deleted_at IS NULL
                WHERE s.expediente_id = e.id
              ) AS has_contract
         FROM expediente_records e
        WHERE e.id = $1::uuid
        FOR UPDATE`,
      [expedienteId],
    )) as Array<{ id: string; status: string; has_subscriber: boolean; has_contract: boolean }>;
    const row = rows[0];
    const blockers: ErasureBlocker[] = [];
    if (
      !row ||
      row.status !== ExpedienteStatus.DESCARTADO ||
      row.has_subscriber ||
      row.has_contract
    ) {
      blockers.push('UNRECONCILED_TITULAR');
    }
    const scope: TitularErasureScope = {
      partyId: null,
      subscriberIds: [],
      expedienteIds: blockers.length > 0 ? [] : [expedienteId],
      userIds: [],
      requestId: target.requestId,
      requesterDocumentHmac: target.requesterDocumentHmac,
    };
    const userIds = await this.users.findUserIds(scope, qr);
    scope.userIds = userIds;
    const schemaRows = (await qr.query('SELECT current_schema() AS schema_name')) as Array<{
      schema_name: string;
    }>;
    if (schemaRows[0]?.schema_name) scope.tenantSchema = schemaRows[0].schema_name;
    const activeAccountCount = await this.users.activeAccountCount(userIds, qr);
    if (activeAccountCount > 0) blockers.push('ACTIVE_USER_ACCOUNT');
    await this.resolveParticipants(scope, qr, true);
    const results: TitularErasureTableResult[] = [];
    for (const entry of this.participants) {
      results.push(
        ...(await this.runParticipant(entry, 'plan', () => entry.participant.plan(scope, qr))),
      );
    }
    return { scope, candidateExpedienteIds: [expedienteId], blockers, results };
  }

  async resolveCliScope(
    target: PersonalDataErasureTarget,
    expedienteIds: string[],
    qr: QueryRunner,
    tenantSchema: string,
    cryptoKeys: ErasureKeys,
  ): Promise<TitularErasureScope> {
    this.assertBillingParticipantRegistered();
    const columns = await readTenantColumns(qr);
    const explicitExpedienteIds = [...new Set(expedienteIds.map((id) => id.toLowerCase()))];
    const markedExpedienteIds = await this.findExpedienteIdsByAnonymizedRequest(
      qr,
      columns,
      target.requestId,
    );
    const mergedExpedienteIds = [
      ...new Set([...explicitExpedienteIds, ...markedExpedienteIds]),
    ].sort();
    const byPartySubscriberIds = await this.crm.findSubscriberIds(qr, erasurePartyIds(target));
    const markedSubscriberIds = await this.findSubscriberIdsByAnonymizedRequest(
      qr,
      columns,
      target.requestId,
    );
    const subscriberIds = [...new Set([...byPartySubscriberIds, ...markedSubscriberIds])].sort();
    const userIds = await this.users.findUserIds(
      {
        partyId: target.partyId,
        additionalPartyIds: target.additionalPartyIds ?? [],
        subscriberIds,
        expedienteIds: mergedExpedienteIds,
        userIds: [],
      },
      qr,
    );
    return {
      partyId: target.partyId,
      additionalPartyIds: target.additionalPartyIds ?? [],
      subscriberIds,
      expedienteIds: mergedExpedienteIds,
      userIds,
      requestId: target.requestId,
      requesterDocumentHmac: target.requesterDocumentHmac,
      tenantSchema,
      cryptoKeys,
    };
  }

  /**
   * Remediación por solicitud (R2): un `--apply --request` sobre una solicitud
   * ya resuelta vuelve a seleccionar los expedientes que esa solicitud marcó,
   * sin exigir `--expediente`. Solo lee marcas; no cambia el comportamiento API.
   */
  private async findExpedienteIdsByAnonymizedRequest(
    qr: QueryRunner,
    columns: Map<string, TenantColumn>,
    requestId: string,
  ): Promise<string[]> {
    if (!requestId) return [];
    if (
      !tableExists(columns, 'expediente_records') ||
      !columnOf(columns, 'expediente_records', 'anonymized_request_id')
    ) {
      return [];
    }
    const rows = (await qr.query(
      `SELECT id::text AS id FROM expediente_records
         WHERE anonymized_request_id = $1::uuid ORDER BY id::text FOR SHARE`,
      [requestId],
    )) as Array<{ id: string }>;
    return [...new Set(rows.map((row) => String(row.id).toLowerCase()))];
  }

  /** Igual que expedientes: suscriptores ya marcados por esta solicitud. */
  private async findSubscriberIdsByAnonymizedRequest(
    qr: QueryRunner,
    columns: Map<string, TenantColumn>,
    requestId: string,
  ): Promise<string[]> {
    if (!requestId) return [];
    if (
      !tableExists(columns, 'subscribers') ||
      !columnOf(columns, 'subscribers', 'anonymized_request_id')
    ) {
      return [];
    }
    const rows = (await qr.query(
      `SELECT id::text AS id FROM subscribers
         WHERE anonymized_request_id = $1::uuid ORDER BY id::text FOR SHARE`,
      [requestId],
    )) as Array<{ id: string }>;
    return [...new Set(rows.map((row) => String(row.id).toLowerCase()))];
  }

  private async resolve(
    target: PersonalDataErasureTarget,
    qr: QueryRunner,
  ): Promise<ResolvedScope> {
    if (target.prospectExpedienteId) {
      return this.resolveProspectScope(target, qr);
    }
    const columns = await readTenantColumns(qr);
    const partyIds = erasurePartyIds(target);
    // Antes que los expedientes: el orden de `assertTitularWritable`.
    const subscriberIds = await this.crm.findSubscriberIds(qr, partyIds);
    const matches = target.requesterDocumentHmac
      ? await this.crm.findExpedientesByDocument(
          qr,
          { type: target.requesterDocumentType ?? null, hmac: target.requesterDocumentHmac },
          partyIds,
        )
      : [];
    const unlinked = await this.crm.findUnlinkedSubscribers(qr, {
      type: target.requesterDocumentType ?? null,
      hmac: target.requesterDocumentHmac,
    });
    const candidateExpedienteIds = matches.flatMap((row) => (row.own ? [row.id] : [])).sort();
    const preliminary: TitularErasureScope = {
      partyId: target.partyId,
      ...(target.additionalPartyIds ? { additionalPartyIds: target.additionalPartyIds } : {}),
      subscriberIds,
      expedienteIds: candidateExpedienteIds,
      userIds: [],
      requestId: target.requestId,
      requesterDocumentHmac: target.requesterDocumentHmac,
    };
    const userIds = await this.users.findUserIds(preliminary, qr);
    const schemaRows = (await qr.query('SELECT current_schema() AS schema_name')) as Array<{
      schema_name: string;
    }>;
    const scope: TitularErasureScope = {
      ...preliminary,
      userIds,
      ...(schemaRows[0]?.schema_name ? { tenantSchema: schemaRows[0].schema_name } : {}),
    };
    const blockers: ErasureBlocker[] = [];
    if (matches.some((row) => !row.own && !row.anonymized) || unlinked.some((row) => !row.proven)) {
      blockers.push('TITULAR_DOCUMENT_REVIEW');
    }
    if (unlinked.some((row) => row.proven)) blockers.push('UNRECONCILED_TITULAR');
    // Contra una ficha ya anonimizada no se puede probar que un expediente suelto sea suyo.
    if (
      target.partyId &&
      matches.some((row) => row.own && !row.linked && !row.anonymized) &&
      (await this.party.document(target.partyId, qr)).anonymized
    ) {
      blockers.push('UNRECONCILED_TITULAR');
    }
    if (
      !target.partyId &&
      target.requesterDocumentHmac &&
      columns.has('subscribers.document_number_hmac')
    ) {
      const linked = (await qr.query(
        'SELECT COUNT(*)::int AS count FROM subscribers WHERE document_number_hmac = $1',
        [target.requesterDocumentHmac],
      )) as Array<{ count: number }>;
      if ((linked[0]?.count ?? 0) > 0) blockers.push('UNRECONCILED_TITULAR');
    }
    const activeAccountCount = await this.users.activeAccountCount(userIds, qr);
    if (activeAccountCount > 0) blockers.push('ACTIVE_USER_ACCOUNT');
    if (await this.hasSupplierProfile(scope, qr)) blockers.push('SUPPLIER_PROFILE_LINKED');

    await this.resolveParticipants(scope, qr, true);
    const results: TitularErasureTableResult[] = [];
    for (const entry of this.participants) {
      results.push(
        ...(await this.runParticipant(entry, 'plan', () => entry.participant.plan(scope, qr))),
      );
    }
    return { scope, candidateExpedienteIds, blockers: [...new Set(blockers)], results };
  }

  /** `applyScope` solo lo exige al aplicar: la verificación recorre titulares ya anonimizados. */
  async assertNotSupplier(scope: TitularErasureScope, qr: QueryRunner): Promise<void> {
    if (await this.hasSupplierProfile(scope, qr)) throw erasureSupplierProfile();
  }

  private async hasSupplierProfile(scope: TitularErasureScope, qr: QueryRunner): Promise<boolean> {
    const partyIds = erasurePartyIds(scope);
    if (await this.party.hasSupplierRole(partyIds, qr)) return true;
    for (const partyId of partyIds) {
      if (await this.suppliers.hasSupplierProfile(partyId, qr)) return true;
    }
    return false;
  }

  private requireTransaction(manager: EntityManager): QueryRunner {
    const qr = manager.queryRunner;
    if (!qr?.isTransactionActive) {
      throw new Error('La anonimización requiere una transacción activa.');
    }
    return qr;
  }

  private assertBillingParticipantRegistered(): void {
    if (this.billing) return;
    throw new ServiceUnavailableException({
      code: 'PRIVACY_ERASURE_PARTICIPANT_UNAVAILABLE',
      message: 'El participante fiscal de supresión no está disponible.',
    });
  }

  /** El CLI conserva el error original (`domainErrors = false`); la API lo traduce. */
  private async resolveParticipants(
    scope: TitularErasureScope,
    qr: QueryRunner,
    domainErrors = false,
  ): Promise<void> {
    // Una ficha ya anonimizada perdió su número: quien lo tenga ahora volvió como cliente.
    if (
      scope.partyId &&
      scope.requesterDocumentHmac &&
      (await this.party.document(scope.partyId, qr)).anonymized
    ) {
      scope.requesterDocumentHmac = null;
    }
    for (const entry of this.participants) {
      const resolveScope = entry.participant.resolveScope?.bind(entry.participant);
      if (!resolveScope) continue;
      if (domainErrors) {
        await this.runParticipant(entry, 'resolveScope', () => resolveScope(scope, qr));
      } else {
        await resolveScope(scope, qr);
      }
    }
  }

  /**
   * Ejecuta un paso de un participante. Un fallo de esquema esperable se
   * registra con participante, fase y un resumen sin datos del driver; se
   * responde con un código de dominio. Cualquier otro error se propaga intacto.
   */
  private async runParticipant<T>(
    entry: NamedParticipant,
    phase: ParticipantPhase,
    step: () => Promise<T>,
  ): Promise<T> {
    try {
      return await step();
    } catch (error) {
      const sqlState = this.schemaSqlState(error);
      if (!sqlState) throw error;
      this.logger.error(
        `PRIVACY_ERASURE_PARTICIPANT_UNAVAILABLE participant=${entry.name} phase=${phase} ` +
          summarizeErrorForLog(error),
      );
      throw new ServiceUnavailableException({
        code: 'PRIVACY_ERASURE_PARTICIPANT_UNAVAILABLE',
        message:
          'No se pudo calcular el alcance de la supresión en este momento; no se aplicaron cambios.',
      });
    }
  }

  private schemaSqlState(error: unknown): string | null {
    if (!(error instanceof QueryFailedError)) return null;
    const code = (error.driverError as { code?: unknown } | undefined)?.code;
    return typeof code === 'string' && PARTICIPANT_SCHEMA_SQLSTATES.has(code) ? code : null;
  }

  private sameSet(left: string[], right: string[]): boolean {
    if (left.length !== right.length) return false;
    const sortedRight = [...right].sort();
    return [...left].sort().every((value, index) => value === sortedRight[index]);
  }
}
