import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { DataSource, type QueryRunner } from 'typeorm';
import { dataSourceOptions, OperationalTask, TenantContext, runInTenantSchema } from '@iwana/db';
import {
  TASK_QUEUES,
  TaskExecutionMode,
  TaskOriginContext,
  TaskPriority,
  TaskRecipientType,
  TaskResponsibleType,
  TaskStatus,
  TaskType,
  UserRole,
} from '@iwana/shared';
import type { ReadAccessScope } from '../../access-control/decorators/read-scope-permissions.decorator';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import type { CrmTicketPartyLookup } from '../../crm/ports/crm-subscriber-read.port';
import { resolveTicketParties } from '../../crm/subscribers/ticket-party-resolution';
import { UsersService } from '../../users/users.service';
import type { SearchTasksInput } from '../dto';
import { TaskTimelineService } from '../services/task-timeline.service';
import { TasksService } from '../services/tasks.service';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const integrationTenantSlug = process.env['E2E_TENANT_SLUG'];
const describeWithDb = dbAvailable && integrationTenantSlug ? describe : describe.skip;

/**
 * `POST /tasks/search` contra PostgreSQL real, con la resolución de titulares del CRM. Las filas
 * comparten un `ticketId` de la corrida, así las demás tareas del tenant no alteran los conteos.
 */
describeWithDb('Búsqueda de tareas contra PostgreSQL real', () => {
  let dataSource: DataSource;
  let service: TasksService;
  let tenantId: string;
  let schemaName: string;
  const runTicket = `TS-${randomUUID()}`;
  const tag = runTicket.slice(3, 11);
  const me = randomUUID();
  const other = randomUUID();
  const subscribers = { open: randomUUID(), blocked: randomUUID(), anonymized: randomUUID() };
  const expedientes = { open: randomUUID(), blocked: randomUUID() };
  const blockedParty = randomUUID();
  const ids: Record<string, string> = {};
  const numbers: Record<string, string> = {};

  interface Seed {
    key: string;
    title?: string;
    label?: string;
    recipient?: [TaskRecipientType, string | null];
    crmOrigin?: string;
    mine?: boolean;
    foreign?: boolean;
  }

  const client = (id: string): [TaskRecipientType, string] => [TaskRecipientType.SUBSCRIBER, id];
  const prospect = (id: string): [TaskRecipientType, string] => [TaskRecipientType.PROSPECT, id];

  const seeds: Seed[] = [
    { key: 'title', title: 'Cambiar antena Quimbaya' },
    { key: 'label', label: 'Area Salento' },
    { key: 'strangers', title: 'Cambiar antena Quimbaya', mine: false },
    { key: 'foreign', title: 'Cambiar antena Quimbaya', label: 'Area Salento', foreign: true },
    { key: 'percent', title: 'Ajuste 100% listo' },
    { key: 'percentDecoy', title: 'Ajuste 1000 listo' },
    { key: 'underscore', title: 'Equipo a_b' },
    { key: 'underscoreDecoy', title: 'Equipo axb' },
    { key: 'backslash', title: 'Ruta c\\d' },
    { key: 'backslashDecoy', title: 'Ruta cd' },
    { key: 'open', label: 'Libre Perez', recipient: client(subscribers.open) },
    { key: 'openProspect', label: 'Libre Prospecto', recipient: prospect(expedientes.open) },
    { key: 'external', label: 'Libre Externo', recipient: client('erp-123') },
    {
      key: 'blocked',
      title: 'Visitar a Zuluaga',
      label: 'Zuluaga Bloqueada',
      recipient: client(subscribers.blocked),
    },
    // La misma referencia escrita en mayúsculas, sin guiones y con espacios.
    {
      key: 'blockedRaw',
      label: 'Zuluaga Bloqueada',
      recipient: client(` ${subscribers.blocked.toUpperCase().replace(/-/g, '')} `),
    },
    {
      key: 'anonymized',
      label: 'Zuluaga Anonimizada',
      recipient: client(subscribers.anonymized),
    },
    {
      key: 'blockedProspect',
      label: 'Zuluaga Prospecto',
      recipient: prospect(expedientes.blocked),
    },
    { key: 'blockedOrigin', title: 'Instalar a Zuluaga', crmOrigin: expedientes.blocked },
    { key: 'unknown', label: 'Zuluaga Inexistente', recipient: client(randomUUID()) },
    // Destinatario disponible con el expediente de origen protegido.
    {
      key: 'blockedOriginOpenRecipient',
      title: 'Instalar en Filandia',
      label: 'Cliente Filandia',
      recipient: client(subscribers.open),
      crmOrigin: expedientes.blocked,
    },
    // Tildes: guardadas en forma compuesta, sin tilde y descompuestas (NFD).
    { key: 'accentTitle', title: 'Revisar Cóndor' },
    { key: 'plainTitle', title: 'Revisar Condor' },
    { key: 'accentLabel', label: 'Jardín Núñez' },
    { key: 'plainLabel', label: 'Jardin Nunez' },
    { key: 'nfd', title: 'Poda Gévora'.normalize('NFD'), label: 'Belén'.normalize('NFD') },
    {
      key: 'blockedAccent',
      title: 'Visitar a Ibáñez',
      label: 'Ibáñez Bloqueada',
      recipient: client(subscribers.blocked),
    },
    {
      key: 'anonymizedAccent',
      label: 'Ibáñez Anonimizada',
      recipient: client(subscribers.anonymized),
    },
  ];

  const actor = (): JwtPayload => ({
    sub: me,
    email: 'busqueda-tareas@example.test',
    role: UserRole.ADMIN,
    tenantId,
    schemaName,
    jti: randomUUID(),
    type: 'tenant',
  });

  const search = (query: SearchTasksInput, scope: ReadAccessScope = 'ALL') =>
    TenantContext.run({ tenantId, schemaName, tenantSlug: integrationTenantSlug! }, () =>
      service.search({ ticketId: runTicket, limit: 100, ...query }, actor(), scope),
    );

  const keysOf = (rows: unknown[]) =>
    rows
      .map((row) => Object.entries(ids).find(([, id]) => id === (row as { id: string }).id)![0])
      .sort();

  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [OperationalTask],
      migrations: [],
      logging: false,
      extra: { ...dataSourceOptions.extra, max: 2, min: 1 },
    });
    await dataSource.initialize();
    const tenants = (await dataSource.query(
      'SELECT id, schema_name FROM public.tenants WHERE slug = $1 LIMIT 1',
      [integrationTenantSlug],
    )) as Array<{ id: string; schema_name: string }>;
    if (!tenants[0]) throw new Error('No existe el tenant indicado para la integración de tareas.');
    tenantId = tenants[0].id;
    schemaName = tenants[0].schema_name;

    const privacyMarks = {
      activeMarks: async (partyIds: string[]) =>
        Object.fromEntries(
          partyIds.map((id) => [id, id === blockedParty ? ['DATOS_BLOQUEADOS'] : []]),
        ),
    };
    service = new TasksService(
      dataSource,
      new TaskTimelineService(dataSource),
      {
        findDisplayNamesByIds: () => Promise.resolve(new Map()),
      } as unknown as UsersService,
      { getOrThrow: () => 'integration-secret-'.padEnd(40, 'x') } as unknown as ConfigService,
      { getSnapshot: () => Promise.resolve({ timezone: 'America/Bogota' }) } as never,
      {
        resolveTicketParties: (references: CrmTicketPartyLookup[], qr: QueryRunner) =>
          resolveTicketParties(references, qr, privacyMarks as never),
      } as never,
    );

    await runInTenantSchema(dataSource, schemaName, async (qr) => {
      for (const [id, party, anonymized] of [
        [subscribers.open, randomUUID(), false],
        [subscribers.blocked, blockedParty, false],
        [subscribers.anonymized, null, true],
      ] as const) {
        await qr.query(
          `INSERT INTO subscribers (
             id, tenant_id, party_id, person_type, customer_segment, document_type,
             document_number_encrypted, first_name, last_name, stratum, vat_treatment, tax_regime,
             address, created_by, status, vat_responsibility, rut_responsibilities, activated_at,
             anonymized_at, anonymized_request_id
           ) VALUES ($1, $2, $3, 'NATURAL', 'RESIDENTIAL', 'CC', $7, 'Titular', 'Sintético', 2,
             'EXCLUDED', 'SIMPLIFIED', 'Dirección sintética', $4, 'ACTIVE', 'RESPONSABLE',
             ARRAY['O-13']::text[], now(), $5, $6)`,
          [
            id,
            tenantId,
            party,
            me,
            anonymized ? new Date() : null,
            anonymized ? randomUUID() : null,
            anonymized ? null : 'cifrado-sintetico',
          ],
        );
      }
      // El expediente bloqueado toma las marcas de un suscriptor enlazado: aquí, anonimizado.
      await qr.query(
        `INSERT INTO expediente_records (id, tenant_id, full_name, created_by, anonymized_at, anonymized_request_id)
         VALUES ($1, $3, 'Prospecto Sintético', $4, NULL, NULL),
                ($2, $3, 'Prospecto Sintético', $4, now(), $5)`,
        [expedientes.open, expedientes.blocked, tenantId, me, randomUUID()],
      );

      for (const [index, seed] of seeds.entries()) {
        const id = randomUUID();
        numbers[seed.key] = `TS-${tag}-${String(index).padStart(2, '0')}`;
        const [recipientType, recipientRefId] = seed.recipient ?? [
          TaskRecipientType.INTERNAL_AREA,
          'operaciones',
        ];
        await qr.manager.insert(OperationalTask, {
          id,
          tenantId: seed.foreign ? randomUUID() : tenantId,
          taskNumber: numbers[seed.key]!,
          type: TaskType.INTERNAL_OPERATION,
          status: TaskStatus.OPEN,
          priority: TaskPriority.NORMAL,
          title: seed.title ?? `Tarea ${index}`,
          originContext: seed.crmOrigin ? TaskOriginContext.CRM : TaskOriginContext.MANUAL,
          originRefId: seed.crmOrigin ?? null,
          ticketId: runTicket,
          responsibleType: TaskResponsibleType.USER,
          responsibleRefId: seed.mine === false ? other : me,
          recipientType,
          recipientRefId,
          recipientLabel: seed.label ?? null,
          executionMode: TaskExecutionMode.IMMEDIATE,
          createdByUserId: other,
        });
        ids[seed.key] = id;
      }
    });
  });

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    if (schemaName) {
      await runInTenantSchema(dataSource, schemaName, async (qr) => {
        await qr.query('DELETE FROM operational_tasks WHERE id = ANY($1::uuid[])', [
          Object.values(ids),
        ]);
        // Las filas anonimizadas son de solo lectura: el trigger se suspende solo en esta transacción.
        for (const [table, rows] of [
          ['expediente_records', expedientes],
          ['subscribers', subscribers],
        ] as const) {
          const trigger = `trg_${table}_prevent_anonymized_mutation`;
          await qr.query(`ALTER TABLE ${table} DISABLE TRIGGER ${trigger}`);
          await qr.query(`DELETE FROM ${table} WHERE id = ANY($1::uuid[])`, [Object.values(rows)]);
          await qr.query(`ALTER TABLE ${table} ENABLE TRIGGER ${trigger}`);
        }
      });
    }
    await dataSource.destroy();
  });

  it.each([
    ['por número', () => numbers['title']!.toLowerCase(), ['title']],
    ['por título, sin distinguir mayúsculas', () => 'QUIMBAYA', ['strangers', 'title']],
    ['por destinatario', () => 'salento', ['label']],
    ['% literal', () => '0%', ['percent']],
    ['_ literal', () => 'a_b', ['underscore']],
    ['\\ literal', () => 'c\\d', ['backslash']],
    [
      'titulares disponibles y referencias externas',
      () => 'libre',
      ['external', 'open', 'openProspect'],
    ],
    ['titulares protegidos o no comprobables', () => 'zuluaga', []],
    ['destinatario disponible con origen protegido', () => 'filandia', []],
    ['título: sin tilde encuentra con tilde', () => 'condor', ['accentTitle', 'plainTitle']],
    ['título: con tilde encuentra sin tilde', () => 'CÓNDOR', ['accentTitle', 'plainTitle']],
    ['destinatario: sin tilde ni eñe', () => 'jardin nunez', ['accentLabel', 'plainLabel']],
    ['destinatario: mayúsculas con tilde', () => 'JARDÍN NÚÑEZ', ['accentLabel', 'plainLabel']],
    ['título guardado en NFD', () => 'gevora', ['nfd']],
    ['título guardado en NFD, buscado con tilde', () => 'Gévora', ['nfd']],
    ['destinatario guardado en NFD', () => 'BELÉN', ['nfd']],
    ['titulares protegidos con tilde, buscados sin ella', () => 'ibanez', []],
  ])('%s', async (_case, term, expected) => {
    const result = await search({ search: term() });

    expect(keysOf(result.data)).toEqual(expected);
    expect(result.meta.total).toBe(expected.length);
  });

  it.each([
    'blocked',
    'blockedRaw',
    'anonymized',
    'blockedProspect',
    'blockedOrigin',
    'blockedOriginOpenRecipient',
    'unknown',
    'blockedAccent',
    'anonymizedAccent',
  ])('titular protegido (%s): el número sí la encuentra', async (key) => {
    const result = await search({ search: numbers[key]!, queue: 'ALL' });

    expect(keysOf(result.data)).toEqual([key]);
    expect(result.queueCounts?.ALL).toBe(1);
  });

  it.each(['zuluaga', 'antena', 'libre', 'ibanez', 'condor'])(
    'CA-12 con texto «%s»: conteo = total en cada cola',
    async (term) => {
      for (const queue of TASK_QUEUES) {
        const result = await search({ search: term, queue });
        expect(result.queueCounts?.[queue]).toBe(result.meta.total);
        expect(result.data).toHaveLength(result.meta.total);
        if (term === 'zuluaga' || term === 'ibanez') expect(result.meta.total).toBe(0);
      }
    },
  );

  it('el alcance y la paginación siguen rigiendo', async () => {
    const own = await search({ search: 'quimbaya', queue: 'ALL' }, 'ASSIGNED');
    expect(keysOf(own.data)).toEqual(['title']);
    expect(own.queueCounts?.ALL).toBe(1);

    const page = await search({ search: 'quimbaya', limit: 1, page: 2, sortBy: 'dueAt' });
    expect(page.data).toHaveLength(1);
    expect(page.meta.total).toBe(2);
  });
});
