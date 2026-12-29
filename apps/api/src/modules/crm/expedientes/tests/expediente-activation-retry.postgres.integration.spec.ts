import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DataSource } from 'typeorm';
import {
  AuditLog,
  dataSourceOptions,
  runInTenantSchema,
  ServiceProvisioning,
  TenantContext,
  PlatformUser,
  User,
} from '@iwana/db';
import {
  ConsentStatus,
  ConsentType,
  ExpedienteStatus,
  SubscriberStatus,
  VatResponsibility,
} from '@iwana/shared';
import { encryptAes256Gcm, parseEncryptionKeyHex } from '../../../../common/crypto/aes-gcm.util';
import { AuditService } from '../../../audit/audit.service';
import { PlatformAuditService } from '../../../audit/platform-audit.service';
import { DataAuthorizationEntity } from '../../../privacy/entities/data-authorization.entity';
import { LegalTextEntity } from '../../../privacy/entities/legal-text.entity';
import { PartyPrivacyMarkEntity } from '../../../privacy/entities/party-privacy-mark.entity';
import { PrivacyAuthorizationAdapter } from '../../../privacy/authorizations/privacy-authorization.adapter';
import { LegalTextsService } from '../../../privacy/legal-texts/legal-texts.service';
import { PrivacyMarksAdapter } from '../../../privacy/marks/privacy-marks.adapter';
import { Party } from '../../../parties/entities/party.entity';
import { PartyContact } from '../../../parties/entities/party-contact.entity';
import { PartyRole } from '../../../parties/entities/party-role.entity';
import { PartyWriteAdapter } from '../../../parties/adapters/party-write.adapter';
import { PartyReadAdapter } from '../../../parties/adapters/party-read.adapter';
import { CommercialCatalogReadAdapter } from '../../../commercial/ports/commercial-catalog-read.adapter';
import { CatalogItem } from '../../../commercial/entities/catalog-item.entity';
import { ServiceProvisioningCommercialStatusAdapter } from '../../../network/adapters/service-provisioning-commercial-status.adapter';
import { ServiceProvisioningActivatedEvent } from '../../../network/events/service-provisioning-activated.event';
import { Subscriber } from '../../subscribers/entities/subscriber.entity';
import { SubscriberStatusTransitionService } from '../../subscribers/subscriber-status-transition.service';
import {
  evaluateSubscriberFiscalCompleteness,
  SubscriberFiscalCompletenessService,
} from '../../subscribers/subscriber-fiscal-completeness.service';
import { SubscriberCreationService } from '../../subscribers/subscriber-creation.service';
import { SubscribersService } from '../../subscribers/subscribers.service';
import { VatTreatmentService } from '../../subscribers/vat-treatment.service';
import { ServiceProvisioningActivationListener } from '../../subscribers/listeners/service-provisioning-activation.listener';
import { Contract } from '../../contracts/entities/contract.entity';
import { SalesAttribution } from '../../attributions/entities/sales-attribution.entity';
import { ExpedienteActivatedEvent } from '../events/expediente-pipeline.events';
import { ExpedienteRecord } from '../entities/expediente-record.entity';
import { ContactAttempt } from '../entities/contact-attempt.entity';
import { ConsentRecord } from '../entities/consent-record-v2.entity';
import { CoverageCheck } from '../entities/coverage-check.entity';
import { StatusChange } from '../entities/status-change.entity';
import { CrmConversionFailure } from '../entities/crm-conversion-failure.entity';
import { CrmActorReadAdapter } from '../crm-actor-read.adapter';
import { ExpedienteService } from '../expediente.service';
import { ExpedienteActivationRetryService } from '../expediente-activation-retry.service';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../../packages/database/test/ephemeral-schema';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const schemaName = ephemeralSchemaName('tenant_mod05_cierre_');
const tenantId = randomUUID();
const tenantSlug = `mod05-cierre-${randomUUID().slice(0, 8)}`;
const actorId = '00000000-0000-4000-8000-0000000000c5';
// Quien completa los datos no es quien creó la oportunidad: el cierre queda a su nombre (F7).
const editorId = '00000000-0000-4000-8000-0000000000c6';
const routerId = randomUUID();
const networkId = randomUUID();
const encryptionKeyHex = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const hashKeyHex = 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';
const encryptionKey = parseEncryptionKeyHex(encryptionKeyHex);
const testConfig = {
  getOrThrow: (key: string) => {
    if (key === 'MFA_ENCRYPTION_KEY') return encryptionKeyHex;
    if (key === 'PII_HASH_KEY') return hashKeyHex;
    throw new Error('Configuración de prueba no reconocida.');
  },
  get: () => undefined,
} as unknown as ConfigService;

/**
 * ADR-027, enmienda del 2026-12-21 (spec MOD05 cierre de oportunidad, R1, R2 y CA1 a CA3):
 * cierre automático sin cierres a medias y reintento al completar los datos del suscriptor,
 * con los servicios reales de CRM y el adaptador real de estado comercial de MOD13.
 */
describeWithDb('Cierre de oportunidad sin cierres a medias — PostgreSQL real', () => {
  let dataSource: DataSource;
  let tenantDataSource: DataSource | undefined;
  let subscribersService: SubscribersService;
  let expedienteService: ExpedienteService;
  let retry: ExpedienteActivationRetryService;
  let listener: ServiceProvisioningActivationListener;
  let creation: SubscriberCreationService;

  const context = () => ({ tenantId, schemaName, tenantSlug });
  const inTenant = <T>(fn: () => Promise<T>) => TenantContext.run(context(), fn);
  const query = <T>(sql: string, params: unknown[] = []) =>
    runInTenantSchema(dataSource, schemaName, (qr) => qr.query(sql, params)) as Promise<T>;

  /** Prospecto sin contacto ni datos fiscales, con su oportunidad en «Instalación agendada». */
  async function arrangeProspect(): Promise<{ expedienteId: string; subscriberId: string }> {
    const expediente = Object.assign(new ExpedienteRecord(), {
      id: randomUUID(),
      tenantId,
      status: ExpedienteStatus.LISTO_PARA_INSTALACION,
      previousStatus: null,
      statusChangedAt: new Date(),
      fullName: 'Persona sintética cierre',
      firstName: 'Persona',
      lastName: 'Sintética cierre',
      documentType: 'CC',
      personType: 'PERSONA_NATURAL',
      stratum: 2,
      documentNumberEncrypted: encryptAes256Gcm(
        `78${randomUUID().replace(/\D/g, '').slice(0, 6).padEnd(6, '0')}`,
        encryptionKey,
      ),
      address: 'Dirección sintética de integración',
      municipality: 'Municipio sintético',
      source: 'CIERRE_OPORTUNIDAD_INTEGRATION',
      createdBy: actorId,
    });
    await runInTenantSchema(dataSource, schemaName, async (qr) => {
      await qr.manager.save(ExpedienteRecord, expediente);
      await qr.manager.save(
        ConsentRecord,
        Object.assign(new ConsentRecord(), {
          tenantId,
          expedienteId: expediente.id,
          legacyProspectId: expediente.id,
          consentType: ConsentType.TRATAMIENTO_DATOS,
          status: ConsentStatus.ACEPTADO,
          legacyAccepted: true,
          channel: 'WEB',
          obtainedAt: new Date('2026-12-01T12:00:00.000Z'),
          ipAddress: '127.0.0.1',
          legalTextVersion: 'privacy-v1',
          evidenceRef: null,
          revokedAt: null,
          revokedReason: null,
          revokedBy: null,
        }),
      );
    });
    const subscriberId = await inTenant(() =>
      creation.createFromExpediente(expediente.id, actorId),
    );
    await setExpedienteStatus(expediente.id, ExpedienteStatus.INSTALACION_AGENDADA);
    return { expedienteId: expediente.id, subscriberId };
  }

  async function setExpedienteStatus(id: string, status: ExpedienteStatus): Promise<void> {
    await query('UPDATE expediente_records SET status = $2 WHERE id = $1', [id, status]);
  }

  /** Servicio activado por MOD13 con la activación comercial en espera de CRM. */
  async function insertActivatedService(subscriberId: string, expedienteId: string) {
    const id = randomUUID();
    await query(
      `INSERT INTO service_provisionings (
         id, tenant_id, subscriber_id, execution_order_id, execution_order_number, expediente_id,
         router_id, ipv4_network_id, control_method, control_params, status, activated_at,
         commercial_activation_status
       ) VALUES ($1, $2, $3, $4, 'OTE-CIERRE-0001', $5, $6, $7, 'PCQ_ADDRESS_LIST',
                 '{"method":"PCQ_ADDRESS_LIST","addressList":"subscribers"}'::jsonb,
                 'ACTIVE', now(), 'PENDING')`,
      [id, tenantId, subscriberId, randomUUID(), expedienteId, routerId, networkId],
    );
    return new ServiceProvisioningActivatedEvent(
      tenantId,
      schemaName,
      id,
      subscriberId,
      expedienteId,
      null,
      randomUUID(),
      null,
    );
  }

  async function state(expedienteId: string, serviceId: string) {
    const [expediente] = await query<Array<{ status: string }>>(
      'SELECT status FROM expediente_records WHERE id = $1',
      [expedienteId],
    );
    const [subscriber] = await query<Array<{ status: string }>>(
      'SELECT status FROM subscribers WHERE expediente_id = $1',
      [expedienteId],
    );
    const [service] = await query<Array<{ status: string; detail: string | null }>>(
      `SELECT commercial_activation_status AS status, commercial_activation_detail AS detail
         FROM service_provisionings WHERE id = $1`,
      [serviceId],
    );
    const failures = await query<Array<{ resolved_at: Date | null; resolved_by: string | null }>>(
      `SELECT resolved_at, resolved_by::text AS resolved_by FROM crm_conversion_failures
        WHERE expediente_id = $1 AND event_name = 'crm.expediente.activated'`,
      [expedienteId],
    );
    const [closes] = await query<Array<{ total: number }>>(
      `SELECT count(*)::int AS total FROM status_changes
        WHERE expediente_id = $1 AND to_status = 'CLIENTE_ACTIVO'`,
      [expedienteId],
    );
    return {
      expediente: expediente?.status,
      subscriber: subscriber?.status,
      service,
      failures,
      closes: closes?.total ?? 0,
    };
  }

  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [
        AuditLog,
        User,
        PlatformUser,
        Party,
        PartyContact,
        PartyRole,
        Subscriber,
        ExpedienteRecord,
        ContactAttempt,
        ConsentRecord,
        CoverageCheck,
        StatusChange,
        SalesAttribution,
        CrmConversionFailure,
        Contract,
        CatalogItem,
        DataAuthorizationEntity,
        LegalTextEntity,
        PartyPrivacyMarkEntity,
        ServiceProvisioning,
      ],
      migrations: [],
      logging: false,
      extra: { ...dataSourceOptions.extra, max: 8, min: 1 },
    });
    await dataSource.initialize();
    await dataSource.query(`CREATE SCHEMA "${schemaName}"`);
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, $2, $3, $4, 'ACTIVE', $5)`,
      [tenantId, 'MOD05 cierre integration', tenantSlug, schemaName, 'integration@example.invalid'],
    );
    tenantDataSource = createTenantDataSource(dataSource, schemaName, `mod05-cierre-${schemaName}`);
    await tenantDataSource.initialize();
    await applyTenantMigrationsInOrder(tenantDataSource);
    await tenantDataSource.destroy();
    tenantDataSource = undefined;

    await dataSource.query(
      `INSERT INTO "${schemaName}".legal_texts (id, type, version, sha256, content, published_at)
       VALUES ('00000000-0000-4000-8000-000000000099', 'AUTORIZACION', 'privacy-v1', repeat('a', 64),
               'Texto legal sintético', now())`,
    );
    await query(
      `INSERT INTO network_routers
         (id, tenant_id, name, management_host, supported_control_methods, created_by)
       VALUES ($1, $2, 'Router cierre', 'router.example.invalid', ARRAY['PCQ_ADDRESS_LIST'], $3)`,
      [routerId, tenantId, actorId],
    );
    await query(
      `INSERT INTO ipv4_networks
         (id, tenant_id, router_id, name, cidr, gateway, assignable_from, assignable_to,
          default_control_method, created_by)
       VALUES ($1, $2, $3, 'Red cierre', '10.78.0.0/24', '10.78.0.1', '10.78.0.10', '10.78.0.250',
               'PCQ_ADDRESS_LIST', $4)`,
      [networkId, tenantId, routerId, actorId],
    );

    const auditService = new AuditService(dataSource, {
      log: jest.fn().mockResolvedValue(undefined),
    } as unknown as PlatformAuditService);
    const privacyAuthorization = new PrivacyAuthorizationAdapter(dataSource);
    subscribersService = new SubscribersService(
      dataSource,
      testConfig,
      new VatTreatmentService(),
      new SubscriberStatusTransitionService(
        dataSource,
        auditService,
        new SubscriberFiscalCompletenessService(),
      ),
      auditService,
      new PartyWriteAdapter(testConfig, new PrivacyMarksAdapter(dataSource)),
      new CommercialCatalogReadAdapter(dataSource),
      privacyAuthorization,
      privacyAuthorization,
      new LegalTextsService(dataSource, auditService),
      new PrivacyMarksAdapter(dataSource),
      undefined,
      new PartyReadAdapter(dataSource, testConfig),
    );
    // Igual que SubscriberActivationListener: la etapa 2 activa al suscriptor.
    const eventEmitter = new EventEmitter2();
    eventEmitter.on('crm.expediente.activated', async (event: ExpedienteActivatedEvent) => {
      await subscribersService.activateFromExpediente(event.expedienteId, event.actorUserId);
    });
    expedienteService = new ExpedienteService(
      dataSource,
      testConfig,
      auditService,
      { calculate: jest.fn().mockResolvedValue({ overall: 100 }) } as never,
      Object.assign(new CrmActorReadAdapter(dataSource), {
        findById: async () => ({ id: actorId, name: 'Actor cierre', role: null }),
      }),
      eventEmitter,
      subscribersService,
      new LegalTextsService(dataSource, auditService),
    );
    const commercialStatus = new ServiceProvisioningCommercialStatusAdapter(
      dataSource,
      auditService,
    );
    retry = new ExpedienteActivationRetryService(
      dataSource,
      expedienteService,
      subscribersService,
      auditService,
      commercialStatus,
    );
    // Lo que en la app resuelve `moduleRef.get(ExpedienteActivationRetryPort, { strict: false })`.
    Object.assign(subscribersService, { moduleRef: { get: () => retry } });
    listener = new ServiceProvisioningActivationListener(
      expedienteService,
      subscribersService,
      commercialStatus,
    );
    creation = new SubscriberCreationService(
      dataSource,
      testConfig,
      subscribersService,
      new EventEmitter2(),
      auditService,
    );
  }, 180_000);

  afterAll(async () => {
    if (tenantDataSource?.isInitialized) await tenantDataSource.destroy();
    if (!dataSource?.isInitialized) return;
    await dataSource.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
    await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
    await dataSource.destroy();
  });

  it('CA1 y CA2: sin datos no mueve la oportunidad; al completarlos cierra, activa y marca DONE una sola vez', async () => {
    const { expedienteId, subscriberId } = await arrangeProspect();
    const event = await insertActivatedService(subscriberId, expedienteId);

    await inTenant(() => listener.handle(event));
    expect(await state(expedienteId, event.serviceProvisioningId)).toMatchObject({
      expediente: ExpedienteStatus.INSTALACION_AGENDADA,
      subscriber: SubscriberStatus.PROSPECT,
      service: { status: 'BLOCKED', detail: 'CONTACT_REQUIRED' },
      failures: [],
      closes: 0,
    });

    // Con contacto pero sin datos fiscales: sigue pendiente y la causa se actualiza.
    await inTenant(() =>
      subscribersService.update(subscriberId, { email: 'cierre@example.test' }, actorId),
    );
    expect(await state(expedienteId, event.serviceProvisioningId)).toMatchObject({
      expediente: ExpedienteStatus.INSTALACION_AGENDADA,
      subscriber: SubscriberStatus.PROSPECT,
      service: { status: 'BLOCKED', detail: 'FISCAL_INCOMPLETE' },
      failures: [],
    });

    await inTenant(() =>
      subscribersService.update(
        subscriberId,
        { vatResponsibility: VatResponsibility.NO_RESPONSABLE },
        editorId,
      ),
    );
    const closed = await state(expedienteId, event.serviceProvisioningId);
    expect(closed).toMatchObject({
      expediente: ExpedienteStatus.CLIENTE_ACTIVO,
      subscriber: SubscriberStatus.ACTIVE,
      service: { status: 'DONE', detail: null },
      failures: [],
      closes: 1,
    });
    expect(
      await query(
        `SELECT changed_by::text AS changed_by FROM status_changes
          WHERE expediente_id = $1 AND to_status = 'CLIENTE_ACTIVO'`,
        [expedienteId],
      ),
    ).toEqual([{ changed_by: editorId }]);

    // Idempotencia: otro guardado y un reintento manual no vuelven a cerrar ni fallan.
    await inTenant(() => subscribersService.update(subscriberId, { phone: '3000000099' }, actorId));
    await inTenant(() => expedienteService.retryConversionEvent(expedienteId, actorId));
    await inTenant(() => retry.retryPendingActivation(expedienteId, actorId));
    expect(await state(expedienteId, event.serviceProvisioningId)).toEqual(closed);
  }, 60_000);

  it('CA3: oportunidad ya cerrada con el suscriptor en prospecto se activa al completar los datos', async () => {
    const { expedienteId, subscriberId } = await arrangeProspect();
    const event = await insertActivatedService(subscriberId, expedienteId);
    await inTenant(() =>
      subscribersService.update(subscriberId, { email: 'cierre3@example.test' }, actorId),
    );
    // Caso del estable: el cierre anterior dejó la oportunidad cerrada y el fallo registrado.
    await setExpedienteStatus(expedienteId, ExpedienteStatus.CLIENTE_ACTIVO);
    await query(
      `UPDATE service_provisionings SET commercial_activation_status = 'BLOCKED',
              commercial_activation_detail = 'FISCAL_INCOMPLETE' WHERE id = $1`,
      [event.serviceProvisioningId],
    );
    await query(
      `INSERT INTO crm_conversion_failures
         (tenant_id, expediente_id, event_name, error_code, attempts, first_failed_at, last_failed_at)
       VALUES ($1, $2, 'crm.expediente.activated', 'SUBSCRIBER_FISCAL_DATA_INCOMPLETE', 1, now(), now())`,
      [tenantId, expedienteId],
    );

    await inTenant(() =>
      subscribersService.update(
        subscriberId,
        { vatResponsibility: VatResponsibility.NO_RESPONSABLE },
        actorId,
      ),
    );

    const after = await state(expedienteId, event.serviceProvisioningId);
    expect(after).toMatchObject({
      expediente: ExpedienteStatus.CLIENTE_ACTIVO,
      subscriber: SubscriberStatus.ACTIVE,
      service: { status: 'DONE', detail: null },
    });
    // F7: el reintento lo disparó el guardado de esa persona; el fallo queda resuelto a su nombre.
    expect(after.failures).toEqual([{ resolved_at: expect.any(Date), resolved_by: actorId }]);
  }, 60_000);

  it('H10: activarlo desde su ficha resuelve el fallo pendiente con el usuario que activó', async () => {
    const { expedienteId, subscriberId } = await arrangeProspect();
    await inTenant(() =>
      subscribersService.update(
        subscriberId,
        { email: 'cierre10@example.test', vatResponsibility: VatResponsibility.NO_RESPONSABLE },
        actorId,
      ),
    );
    await setExpedienteStatus(expedienteId, ExpedienteStatus.CLIENTE_ACTIVO);
    await query(
      `INSERT INTO crm_conversion_failures
         (tenant_id, expediente_id, event_name, error_code, attempts, first_failed_at, last_failed_at)
       VALUES ($1, $2, 'crm.expediente.activated', 'CONVERSION_FAILED', 1, now(), now())`,
      [tenantId, expedienteId],
    );
    await inTenant(() =>
      subscribersService.transitionStatus(subscriberId, SubscriberStatus.ACTIVE, null, actorId),
    );

    const failures = await query<Array<{ resolved_at: Date | null; resolved_by: string }>>(
      `SELECT resolved_at, resolved_by::text AS resolved_by FROM crm_conversion_failures
        WHERE expediente_id = $1`,
      [expedienteId],
    );
    expect(failures).toEqual([{ resolved_at: expect.any(Date), resolved_by: actorId }]);
  }, 60_000);

  it('F1: suscriptor ya activo con datos fiscales incompletos; la activación de MOD13 cierra y marca DONE', async () => {
    const { expedienteId, subscriberId } = await arrangeProspect();
    await inTenant(() =>
      subscribersService.update(subscriberId, { email: 'cierre-f1@example.test' }, actorId),
    );
    // Activado antes de exigir el RUT: responsable de IVA sin responsabilidades RUT. La CHECK
    // ck_subscribers_fiscal_complete_when_active (157) solo exige IVA, así que la fila es posible.
    await query(
      `UPDATE subscribers SET status = 'ACTIVE', activated_at = now(),
              vat_responsibility = 'RESPONSABLE', rut_responsibilities = '{}'
        WHERE id = $1`,
      [subscriberId],
    );
    expect(
      await inTenant(async () =>
        evaluateSubscriberFiscalCompleteness(await subscribersService.findById(subscriberId)),
      ),
    ).toEqual(expect.objectContaining({ missing: ['RUT_RESPONSIBILITIES'] }));
    const event = await insertActivatedService(subscriberId, expedienteId);

    await inTenant(() => listener.handle(event));

    expect(await state(expedienteId, event.serviceProvisioningId)).toMatchObject({
      expediente: ExpedienteStatus.CLIENTE_ACTIVO,
      subscriber: SubscriberStatus.ACTIVE,
      service: { status: 'DONE', detail: null },
      failures: [],
      closes: 1,
    });
    // El cierre automático es del sistema: visible en la línea de tiempo y con fila de auditoría.
    const timeline = await inTenant(() =>
      expedienteService.getTimelinePage(expedienteId, 1, 20, 'pipeline'),
    );
    expect(timeline.data.events).toEqual([
      expect.objectContaining({
        toStatus: ExpedienteStatus.CLIENTE_ACTIVO,
        actor: { userId: '00000000-0000-0000-0000-000000000000', name: 'Sistema', role: null },
      }),
    ]);
    expect(
      await query(
        `SELECT user_id, new_value->>'systemActor' AS "systemActor" FROM audit_logs
          WHERE entity_type = 'ExpedienteRecord' AND entity_id = $1
            AND new_value->>'toStatus' = 'CLIENTE_ACTIVO'`,
        [expedienteId],
      ),
    ).toEqual([{ user_id: null, systemActor: 'network-worker' }]);
  }, 60_000);

  it('el cierre de MOD13 que activa al prospecto deja auditado al suscriptor a nombre del sistema', async () => {
    const { expedienteId, subscriberId } = await arrangeProspect();
    await inTenant(() =>
      subscribersService.update(
        subscriberId,
        { email: 'cierre-mod13@example.test', vatResponsibility: VatResponsibility.NO_RESPONSABLE },
        actorId,
      ),
    );
    const event = await insertActivatedService(subscriberId, expedienteId);

    await inTenant(() => listener.handle(event));

    expect(await state(expedienteId, event.serviceProvisioningId)).toMatchObject({
      expediente: ExpedienteStatus.CLIENTE_ACTIVO,
      subscriber: SubscriberStatus.ACTIVE,
    });
    expect(
      await query(
        `SELECT entity_type, user_id, new_value->>'systemActor' AS "systemActor" FROM audit_logs
          WHERE entity_id IN ($1, $2) AND new_value->>'toStatus' IN ('CLIENTE_ACTIVO', 'ACTIVE')
          ORDER BY entity_type`,
        [expedienteId, subscriberId],
      ),
    ).toEqual(
      ['ExpedienteRecord', 'Subscriber'].map((entity_type) => ({
        entity_type,
        user_id: null,
        systemActor: 'network-worker',
      })),
    );
  }, 60_000);

  it('nunca reintenta con la oportunidad descartada', async () => {
    const { expedienteId, subscriberId } = await arrangeProspect();
    const event = await insertActivatedService(subscriberId, expedienteId);
    await inTenant(() => listener.handle(event));
    await setExpedienteStatus(expedienteId, ExpedienteStatus.DESCARTADO);

    await inTenant(() =>
      subscribersService.update(
        subscriberId,
        { email: 'cierre4@example.test', vatResponsibility: VatResponsibility.NO_RESPONSABLE },
        actorId,
      ),
    );

    expect(await state(expedienteId, event.serviceProvisioningId)).toMatchObject({
      expediente: ExpedienteStatus.DESCARTADO,
      subscriber: SubscriberStatus.PROSPECT,
      service: { status: 'BLOCKED', detail: 'CONTACT_REQUIRED' },
    });
  }, 60_000);
});
