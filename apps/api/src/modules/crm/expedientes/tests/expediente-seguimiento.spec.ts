import { OperationalResponsibilityHistory } from '../../responsibilities/entities/operational-responsibility-history.entity';
import { AccessPermissionKey } from '@iwana/shared';
import {
  crmGroupAllowed,
  crmProjectionAccess,
  projectCrmPersonalData,
} from '../../crm-personal-projection';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditLog, runInTenantSchema } from '@iwana/db';
import { AuditAction, ContactChannel, ContactResult, ExpedienteStatus } from '@iwana/shared';
import { ExpedienteService } from '../expediente.service';
import { ConsentRecord } from '../entities/consent-record-v2.entity';
import { ContactAttempt } from '../entities/contact-attempt.entity';
import { ExpedienteRecord } from '../entities/expediente-record.entity';
import { SalesAttribution } from '../../attributions/entities/sales-attribution.entity';
import {
  CreateContactAttemptSchema,
  UpdateNextContactSchema,
} from '../dto/create-contact-attempt.dto';

jest.mock('@iwana/db', () => ({
  ...jest.requireActual('@iwana/db'),
  TenantContext: {
    getOrThrow: jest.fn().mockReturnValue({ tenantId: 'tenant-1', schemaName: 'tenant_1' }),
  },
  runInTenantSchema: jest.fn(),
}));

const EXPEDIENTE_ID = '00000000-0000-4000-8000-0000000000e1';
const ACTOR_ID = '00000000-0000-4000-8000-0000000000a1';
const run = runInTenantSchema as jest.MockedFunction<typeof runInTenantSchema>;
const audit = { log: jest.fn() };
const actorRead = { findByIds: jest.fn().mockResolvedValue([]) };
const visits = { listInstallationVisitHistory: jest.fn() };
const tenantSettings = { getSnapshot: jest.fn() };
const config = {
  getOrThrow: (key: string) => (key === 'PII_HASH_KEY' ? 'ab'.repeat(32) : '01'.repeat(32)),
  get: () => undefined,
} as unknown as ConfigService;
const service = new ExpedienteService(
  {} as never,
  config,
  audit as never,
  {} as never,
  actorRead as never,
  {} as never,
  {} as never,
  undefined,
  undefined,
  undefined,
  visits as never,
  tenantSettings as never,
);

const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString();
const yesterday = () => new Date(Date.now() - 86_400_000).toISOString();

beforeEach(() => {
  jest.clearAllMocks();
  actorRead.findByIds.mockResolvedValue([]);
  visits.listInstallationVisitHistory.mockResolvedValue([]);
  tenantSettings.getSnapshot.mockResolvedValue({ timezone: 'America/Bogota' });
});

describe('Próximo contacto', () => {
  function arrange(status: ExpedienteStatus) {
    const manager = {
      findOne: jest.fn().mockResolvedValue({ id: EXPEDIENTE_ID, status, anonymizedAt: null }),
      update: jest.fn(),
      create: jest.fn((_entity, value) => ({ id: 'attempt-1', ...value })),
      save: jest.fn(async (_entity, value) => value),
    };
    run.mockImplementation(async (_ds, _schema, fn) => fn({ manager } as never));
    jest.spyOn(service, 'findById').mockResolvedValue({ createdBy: ACTOR_ID } as never);
    jest
      .spyOn(service as unknown as { resolveActorName: () => Promise<string> }, 'resolveActorName')
      .mockResolvedValue('Asesora');
    return manager;
  }
  const attempt = (result: ContactResult, nextContactAt?: string | null) =>
    service.createContactAttempt(
      EXPEDIENTE_ID,
      {
        channel: ContactChannel.TELEFONO,
        result,
        ...(nextContactAt !== undefined ? { nextContactAt } : {}),
      },
      ACTOR_ID,
    );

  it('ausente conserva la fecha: no toca el expediente', async () => {
    const manager = arrange(ExpedienteStatus.PRECALIFICADO);
    await attempt(ContactResult.EXITOSO);
    expect(manager.update).not.toHaveBeenCalled();
    expect(manager.save).toHaveBeenCalled();
  });

  it.each([[null], [tomorrow()]])(
    '%s reemplaza la fecha en la misma transacción',
    async (value) => {
      const manager = arrange(ExpedienteStatus.PRECALIFICADO);
      await attempt(ContactResult.EXITOSO, value);
      expect(run).toHaveBeenCalledTimes(1);
      expect(manager.update).toHaveBeenCalledWith(
        ExpedienteRecord,
        { id: EXPEDIENTE_ID },
        { nextContactAt: value === null ? null : new Date(value) },
      );
    },
  );

  it.each([
    [ContactResult.EXITOSO, yesterday(), 'NEXT_CONTACT_IN_PAST'],
    [ContactResult.REPROGRAMADO, undefined, 'NEXT_CONTACT_REQUIRED'],
    [ContactResult.REPROGRAMADO, null, 'NEXT_CONTACT_REQUIRED'],
  ])('%s con %s responde 400 %s sin guardar nada', async (result, value, code) => {
    const manager = arrange(ExpedienteStatus.PRECALIFICADO);
    const error = await attempt(result, value).catch((caught: BadRequestException) => caught);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toMatchObject({ code });
    expect(manager.update).not.toHaveBeenCalled();
    expect(manager.save).not.toHaveBeenCalled();
  });

  describe.each([ExpedienteStatus.DESCARTADO, ExpedienteStatus.CLIENTE_ACTIVO])(
    'en %s',
    (status) => {
      it('fijar una fecha responde 409 en el intento y en el PATCH', async () => {
        const manager = arrange(status);
        for (const call of [
          () => attempt(ContactResult.EXITOSO, tomorrow()),
          () => service.updateNextContact(EXPEDIENTE_ID, tomorrow(), ACTOR_ID),
        ]) {
          const error = await call().catch((caught: ConflictException) => caught);
          expect((error as ConflictException).getResponse()).toMatchObject({
            code: 'EXPEDIENTE_STAGE_CLOSED',
          });
        }
        expect(manager.update).not.toHaveBeenCalled();
        expect(manager.save).not.toHaveBeenCalled();
      });

      it('REPROGRAMADO no exige fecha', async () => {
        const manager = arrange(status);
        await attempt(ContactResult.REPROGRAMADO);
        expect(manager.save).toHaveBeenCalled();
      });
    },
  );

  it('el PATCH guarda, quita y audita', async () => {
    const manager = arrange(ExpedienteStatus.PRECALIFICADO);
    const at = tomorrow();
    await expect(service.updateNextContact(EXPEDIENTE_ID, at, ACTOR_ID)).resolves.toEqual({
      nextContactAt: new Date(at),
    });
    await expect(service.updateNextContact(EXPEDIENTE_ID, null, ACTOR_ID)).resolves.toEqual({
      nextContactAt: null,
    });
    expect(manager.update).toHaveBeenCalledTimes(2);
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: AuditAction.UPDATE, newValue: { nextContactAt: null } }),
    );
  });

  it('el PATCH rechaza una fecha pasada', async () => {
    arrange(ExpedienteStatus.PRECALIFICADO);
    await expect(service.updateNextContact(EXPEDIENTE_ID, yesterday(), ACTOR_ID)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('los DTO exigen ISO 8601 con zona', () => {
    const base = { channel: ContactChannel.TELEFONO, result: ContactResult.EXITOSO };
    expect(
      CreateContactAttemptSchema.safeParse({ ...base, nextContactAt: '2027-01-01T09:00:00-05:00' })
        .success,
    ).toBe(true);
    expect(
      CreateContactAttemptSchema.safeParse({ ...base, nextContactAt: '2027-01-01T09:00:00' })
        .success,
    ).toBe(false);
    expect(UpdateNextContactSchema.safeParse({}).success).toBe(false);
  });
});

describe('Timeline paginado: agrupación y eventos nuevos', () => {
  const at = (iso: string) => new Date(iso);
  const edit = (id: string, iso: string, section: string, userId = 'user-1') => ({
    id,
    userId,
    action: AuditAction.UPDATE,
    section,
    actorName: null,
    createdAt: at(iso),
  });

  function arrange(source: {
    audits?: ReturnType<typeof edit>[];
    contacts?: object[];
    consents?: object[];
    attributions?: object[];
    consentAudits?: object[];
    responsibilities?: object[];
  }) {
    const rows = new Map<unknown, object[]>([
      [OperationalResponsibilityHistory, source.responsibilities ?? []],
      [ContactAttempt, source.contacts ?? []],
      [ConsentRecord, source.consents ?? []],
      [SalesAttribution, source.attributions ?? []],
    ]);
    const builder = {
      where: () => builder,
      andWhere: () => builder,
      select: () => builder,
      addSelect: () => builder,
      orderBy: () => builder,
      addOrderBy: () => builder,
      take: () => builder,
      getRawMany: async () => source.audits ?? [],
      getRawOne: async () => ({ count: String(source.audits?.length ?? 0) }),
    };
    const manager = {
      findOne: jest.fn().mockResolvedValue({
        id: 'exp-1',
        createdBy: null,
        updatedAt: at('2026-01-01T00:00:00Z'),
      }),
      findAndCount: jest.fn(async (entity: unknown) => {
        const found = rows.get(entity) ?? [];
        return [found, found.length];
      }),
      find: jest.fn(async (entity: unknown) =>
        entity === AuditLog ? (source.consentAudits ?? []) : [],
      ),
      createQueryBuilder: () => builder,
    };
    run.mockImplementation(async (_ds, _schema, fn) => fn({ manager } as never));
  }

  it('une ediciones consecutivas de la misma persona y día, con los rótulos de Gestión', async () => {
    arrange({
      audits: [
        edit('a3', '2026-08-08T15:00:00Z', 'location'),
        edit('a2', '2026-08-08T14:00:00Z', 'commercial_interest'),
        edit('a1', '2026-08-08T13:00:00Z', 'location'),
      ],
    });
    const result = await service.getTimelinePage('exp-1', 1, 8, 'system');
    expect(result.meta).toMatchObject({ total: 1, totalPages: 1 });
    expect(result.data.events).toEqual([
      expect.objectContaining({
        id: 'a3',
        sectionLabel: 'Dirección',
        sectionLabels: ['Dirección', 'Interés del cliente'],
      }),
    ]);
  });

  it('corta por persona, por día de la empresa y por un evento intercalado', async () => {
    arrange({
      // 04:30Z sigue siendo el día 8 en Bogotá; 05:30Z ya es el día 9.
      audits: [
        edit('a5', '2026-08-09T05:30:00Z', 'contact'),
        edit('a4', '2026-08-09T04:30:00Z', 'contact'),
        edit('a3', '2026-08-08T20:00:00Z', 'contact'),
        edit('a2', '2026-08-08T18:00:00Z', 'contact', 'user-2'),
        edit('a1', '2026-08-08T16:00:00Z', 'contact', 'user-2'),
        edit('a0', '2026-08-08T12:00:00Z', 'contact', 'user-2'),
      ],
      contacts: [{ id: 'c1', attemptedAt: at('2026-08-08T13:00:00Z'), advisorId: 'user-2' }],
    });
    const result = await service.getTimelinePage('exp-1', 1, 8, 'all');
    expect(result.data.events.map((event) => event.id)).toEqual(['a5', 'a4', 'a2', 'c1', 'a0']);
  });

  it('el resumen sin parámetros no agrupa, no suma eventos ni cambia rótulos', async () => {
    arrange({
      audits: [
        edit('a2', '2026-08-08T14:00:00Z', 'location'),
        edit('a1', '2026-08-08T13:00:00Z', 'location'),
      ],
      consents: [{ id: 'k1', obtainedAt: at('2026-08-09T00:00:00Z'), status: 'ACEPTADO' }],
    });
    visits.listInstallationVisitHistory.mockResolvedValue([{ id: 'v1' }]);
    const summary = await service.getTimelineSummary('exp-1');
    expect(summary.activities.map((item) => [item.id, item.sectionLabel])).toEqual([
      ['audit:a2', 'Ubicación'],
      ['audit:a1', 'Ubicación'],
    ]);
    expect(summary.metadata.lastActivityAt).toEqual(at('2026-08-08T14:00:00Z'));
    expect(visits.listInstallationVisitHistory).not.toHaveBeenCalled();
  });

  it('suma autorizaciones, revocaciones y visitas en su fecha, sin evidencia ni IP', async () => {
    arrange({
      consents: [
        {
          id: 'k1',
          consentType: 'TRATAMIENTO_DATOS',
          status: 'RECHAZADO',
          obtainedAt: at('2026-08-01T10:00:00Z'),
          revokedAt: at('2026-08-04T10:00:00Z'),
          revokedBy: 'user-2',
          ipAddress: '10.0.0.9',
        },
      ],
      consentAudits: [{ entityId: 'k1', userId: 'user-1', newValue: { status: 'ACEPTADO' } }],
      attributions: [
        {
          id: 't1',
          attributedAt: at('2026-08-02T10:00:00Z'),
          attributedBy: 'user-1',
          revokedAt: at('2026-08-05T10:00:00Z'),
          revokedBy: 'user-2',
          revokedReason: 'Motivo sintético',
          actorName: 'Asesora',
          actorRole: 'SALES',
          acquisitionChannel: 'WEB',
        },
      ],
    });
    visits.listInstallationVisitHistory.mockResolvedValue([
      {
        id: 'v1',
        type: 'SCHEDULED',
        occurredAt: at('2026-08-03T10:00:00Z'),
        scheduledStartAt: at('2026-08-10T10:00:00Z'),
        causeLabel: null,
        actorUserId: 'user-1',
      },
    ]);

    const all = await service.getTimelinePage('exp-1', 1, 8, 'all');
    expect(all.data.events.map((event) => event.kind)).toEqual([
      'attribution_revoked',
      'consent',
      'visit',
      'attribution',
      'consent',
    ]);
    expect(all.data.events[1]).toMatchObject({ type: 'REVOKED', actor: { userId: 'user-2' } });
    expect(all.data.events[4]).toMatchObject({
      type: 'REGISTERED',
      status: 'ACEPTADO',
      actor: { userId: 'user-1' },
    });
    expect(JSON.stringify(all)).not.toContain('10.0.0.9');
    // La actividad se calcula como antes: la atribución, no la revocación.
    expect(all.data.metadata.lastActivityAt).toEqual(at('2026-08-02T10:00:00Z'));

    const kinds = async (filter: 'contact' | 'pipeline' | 'asignaciones' | 'system') =>
      (await service.getTimelinePage('exp-1', 1, 8, filter)).data.events.map((event) => event.kind);
    await expect(kinds('contact')).resolves.toEqual([]);
    await expect(kinds('pipeline')).resolves.toEqual(['visit']);
    await expect(kinds('asignaciones')).resolves.toEqual(['attribution_revoked', 'attribution']);
    await expect(kinds('system')).resolves.toEqual(['consent', 'consent']);
  });

  it.each([
    ['RECHAZADO', at('2026-08-04T10:00:00Z'), null],
    ['PENDIENTE', null, 'PENDIENTE'],
  ])(
    'sin asiento de creación, %s no afirma un estado que no consta',
    async (status, revokedAt, expected) => {
      arrange({
        consents: [{ id: 'k1', status, obtainedAt: at('2026-08-01T10:00:00Z'), revokedAt }],
      });
      const page = await service.getTimelinePage('exp-1', 1, 8, 'system');
      expect(page.data.events.at(-1)).toMatchObject({ type: 'REGISTERED', status: expected });
    },
  );

  it('el motivo de revocar una atribución exige personal.read, también en el resumen', async () => {
    const attribution = (id: string, revokedReason: string | null) => ({
      id,
      attributedAt: at('2026-08-02T10:00:00Z'),
      attributedBy: 'user-1',
      revokedAt: revokedReason ? at('2026-08-05T10:00:00Z') : null,
      revokedBy: revokedReason ? 'user-2' : null,
      revokedReason,
      actorName: 'Asesora',
      actorRole: 'SALES',
      acquisitionChannel: 'WEB',
    });
    arrange({
      attributions: [attribution('t1', 'Motivo sintético'), attribution('t2', null)],
      audits: [edit('a1', '2026-08-01T10:00:00Z', 'location')],
    });
    const responses = {
      page: await service.getTimelinePage('exp-1', 1, 8, 'all'),
      summary: await service.getTimelineSummary('exp-1'),
    };
    const project = (keys: AccessPermissionKey[]) =>
      projectCrmPersonalData(
        responses,
        crmGroupAllowed(crmProjectionAccess(keys), 'record'),
      ) as typeof responses;

    expect(project([AccessPermissionKey.CRM_SUBSCRIBERS_PERSONAL_READ])).toEqual(responses);

    const denied = project([AccessPermissionKey.CRM_EXPEDIENTES_READ]);
    expect(JSON.stringify(denied)).not.toContain('Motivo sintético');
    expect(denied.summary.activities.map((item) => [item.id, item.reason])).toEqual(
      expect.arrayContaining([
        ['attribution:t2', 'Atribución comercial registrada'],
        ['audit:a1', 'Sección actualizada'],
      ]),
    );
  });

  it('la nota del responsable exige personal.read en el resumen; la de sistema no', async () => {
    const history = (id: string, notes: string) => ({
      id,
      changedAt: at('2026-08-02T10:00:00Z'),
      newResponsibleUserId: 'user-2',
      previousResponsibleUserId: null,
      changedBy: 'user-1',
      notes,
    });
    arrange({
      responsibilities: [
        history('r1', 'Nota sintética del responsable'),
        history('r2', 'Asignación inicial al creador del expediente'),
      ],
    });
    const summary = await service.getTimelineSummary('exp-1');
    const project = (keys: AccessPermissionKey[]) =>
      projectCrmPersonalData(
        summary,
        crmGroupAllowed(crmProjectionAccess(keys), 'record'),
      ) as typeof summary;

    expect(project([AccessPermissionKey.CRM_SUBSCRIBERS_PERSONAL_READ])).toEqual(summary);
    expect(
      project([AccessPermissionKey.CRM_EXPEDIENTES_READ]).activities.map((item) => [
        item.id,
        item.reason,
      ]),
    ).toEqual(
      expect.arrayContaining([
        ['responsibility:r1', null],
        ['responsibility:r2', 'Asignación inicial al creador del expediente'],
      ]),
    );
  });
});
