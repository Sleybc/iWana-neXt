jest.mock('bcryptjs', () => ({
  compare: jest.fn(),
  hash: jest.fn(),
  genSalt: jest.fn(),
}));

jest.mock('otplib', () => ({
  TOTP: jest.fn().mockImplementation(() => ({
    generate: jest.fn(),
    verify: jest.fn(),
  })),
  NobleCryptoPlugin: jest.fn(),
  ScureBase32Plugin: jest.fn(),
}));

jest.mock('bullmq', () => {
  class FakeBullQueue {
    async close(): Promise<void> {}
    async disconnect(): Promise<void> {}
    async add(): Promise<Record<string, never>> {
      return {};
    }
    async addBulk(): Promise<unknown[]> {
      return [];
    }
    async obliterate(): Promise<void> {}
    on(): this {
      return this;
    }
    once(): this {
      return this;
    }
    emit(): boolean {
      return false;
    }
  }
  class FakeBullWorker extends FakeBullQueue {}
  class FakeBullFlowProducer extends FakeBullQueue {}
  class FakeBullQueueEvents extends FakeBullQueue {}
  class FakeUnrecoverableError extends Error {}
  return {
    Queue: FakeBullQueue,
    Worker: FakeBullWorker,
    FlowProducer: FakeBullFlowProducer,
    QueueEvents: FakeBullQueueEvents,
    UnrecoverableError: FakeUnrecoverableError,
  };
});

import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { AppModule } from './app.module';
import { REDIS_CLIENT } from './modules/redis/redis.module';
import { TicketsService } from './modules/assurance/services/tickets.service';
import { ContractAutoCreationPort } from './modules/crm/ports/contract-auto-creation.port';
import { ExpedienteService } from './modules/crm/expedientes/expediente.service';
import { PortalSearchProviderRegistry } from './modules/search/portal/portal-search-provider.registry';
import { ExecutionOrdersService } from './modules/tasks/services/execution-orders.service';
import { TasksService } from './modules/tasks/services/tasks.service';
import { TasksModule } from './modules/tasks/tasks.module';
import { ScheduleEventsService } from './modules/wfm/services/schedule-events.service';
import { VisitRequestsService } from './modules/wfm/services/visit-requests.service';

describe('AppModule boot', () => {
  const syntheticEnv: Record<string, string> = {
    JWT_PRIVATE_KEY: 'synthetic-boot-test-private-key',
    JWT_PUBLIC_KEY: 'synthetic-boot-test-public-key',
    EXECUTION_ORDER_IDEMPOTENCY_SECRET: 'x'.repeat(32),
    TASK_IDEMPOTENCY_SECRET: 'x'.repeat(32),
    MFA_ENCRYPTION_KEY: 'a3d9f1c7b5e20846'.repeat(4),
    PII_ENCRYPTION_KEY: '4f8a2c1e9b7d3065'.repeat(4),
    PII_HASH_KEY: 'f'.repeat(64),
  };
  const previousEnv = new Map<string, string | undefined>();

  beforeAll(() => {
    for (const [key, value] of Object.entries(syntheticEnv)) {
      previousEnv.set(key, process.env[key]);
      process.env[key] ??= value;
    }
  });

  afterAll(() => {
    for (const [key, value] of previousEnv) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  it('compila el grafo completo sin dependencias sin resolver', async () => {
    const repositoryStub = {};
    const dataSourceStub = {
      isInitialized: true,
      options: { type: 'postgres' },
      entityMetadatas: [],
      subscribers: [],
      getRepository: jest.fn(() => repositoryStub),
      getTreeRepository: jest.fn(() => repositoryStub),
      getMongoRepository: jest.fn(() => repositoryStub),
      destroy: jest.fn(async () => undefined),
    };

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DataSource)
      .useValue(dataSourceStub)
      .overrideProvider(REDIS_CLIENT)
      .useValue({})
      .compile();

    expect(moduleRef.get(AppModule)).toBeDefined();
    // Puertos @Optional de TicketsService (spec MOD05 Soporte §16 B-1/B-2): si el cableado se
    // rompe, Nest los deja undefined en silencio y el listado pierde nombre, visita y orden.
    const tickets = moduleRef.get(TicketsService, { strict: false }) as unknown as Record<
      string,
      unknown
    >;
    expect(tickets['assigneeNamesPort']).toBeDefined();
    expect(tickets['executionOrderReadPort']).toBeDefined();
    // Spec MOD05 cierre de oportunidad, R6: sin el puerto de visitas, descartar y reactivar
    // fallan cerrados con 503 en producción sin que ninguna prueba de lógica lo note; y el
    // oyente del descarte busca el puerto de contratos por ModuleRef.
    const expedientes = moduleRef.get(ExpedienteService, { strict: false }) as unknown as Record<
      string,
      unknown
    >;
    expect(expedientes['installationVisits']).toBeDefined();
    expect(
      typeof moduleRef.get(ContractAutoCreationPort, { strict: false }).removeDraftForExpediente,
    ).toBe('function');
    // ADR-119 D3: cada módulo dueño registra su proveedor; si uno falta del grafo, el grupo
    // desaparece de la búsqueda del portal sin error.
    const portalSearch = moduleRef.get(PortalSearchProviderRegistry, { strict: false });
    portalSearch.onModuleInit();
    expect(portalSearch.providers().map((provider) => provider.group)).toEqual([
      'subscriber',
      'ticket',
      'contract',
      'invoice',
      'opportunity',
      'execution_order',
      'equipment',
      'user',
    ]);
    // Sin el puerto de tickets, agendar, crear la visita y despachar con un ticket dan 503.
    for (const writer of [ScheduleEventsService, VisitRequestsService]) {
      const service = moduleRef.get(writer, { strict: false }) as unknown as Record<
        string,
        unknown
      >;
      expect(service['ticketReferenceReadPort']).toBeDefined();
    }
    // Puertos @Optional de TasksService: sin el de CRM la búsqueda da 503 y sin el de ajustes,
    // las colas.
    const operationalTasks = moduleRef.get(TasksService, { strict: false }) as unknown as Record<
      string,
      unknown
    >;
    expect(operationalTasks['crm']).toBeDefined();
    expect(operationalTasks['tenantSettingsReadPort']).toBeDefined();
    // Hay dos instancias de órdenes: solo la de Tareas despacha.
    const dispatcher = moduleRef
      .select(TasksModule)
      .get(ExecutionOrdersService, { strict: true }) as unknown as Record<string, unknown>;
    expect(dispatcher['ticketReferenceReadPort']).toBeDefined();
    await moduleRef.close();
  }, 120_000);
});
