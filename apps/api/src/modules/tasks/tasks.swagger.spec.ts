import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { TASK_DUE_FILTERS, TASK_QUEUES, TaskPriority } from '@iwana/shared';
import { TasksController } from './tasks.controller';
import { ExecutionOrdersController } from './execution-orders.controller';
import { ExecutionOrderTemplatesController } from './execution-order-templates.controller';
import { SKIP_AUDIT_KEY } from '../audit/decorators/skip-audit.decorator';
import { ExecutionOrdersService } from './services/execution-orders.service';
import { ExecutionOrderProjectionConvergenceService } from './services/execution-order-projection-convergence.service';
import { EffectivePermissionsService } from '../access-control/services/effective-permissions.service';
import { PermissionsGuard } from '../access-control/guards/permissions.guard';
import { ExecutionOrderAccessGuard } from './guards/execution-order-access.guard';
import { TenantAwareThrottlerGuard } from './guards/tenant-aware-throttler.guard';
import { REDIS_CLIENT } from '../redis/redis.module';
import { TaskAssignmentService } from './services/task-assignment.service';
import { TaskLinksService } from './services/task-links.service';
import { TaskTimelineService } from './services/task-timeline.service';
import { TasksService } from './services/tasks.service';

function getRequestSchema(
  operation: Record<string, unknown> | undefined,
  mimeType: string,
): Record<string, unknown> | undefined {
  const requestBody = operation?.requestBody as Record<string, unknown> | undefined;
  const content = requestBody?.content as Record<string, unknown> | undefined;
  const typedBody = content?.[mimeType] as Record<string, unknown> | undefined;

  return typedBody?.schema as Record<string, unknown> | undefined;
}

describe('TasksController Swagger', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [TasksController, ExecutionOrdersController],
      providers: [
        { provide: TasksService, useValue: {} },
        { provide: TaskAssignmentService, useValue: {} },
        { provide: TaskTimelineService, useValue: {} },
        { provide: TaskLinksService, useValue: {} },
        { provide: ExecutionOrdersService, useValue: {} },
        {
          provide: EffectivePermissionsService,
          useValue: { getEffectivePermissionsForUser: jest.fn() },
        },
        {
          provide: ExecutionOrderProjectionConvergenceService,
          useValue: {
            verifyConvergence: jest.fn().mockResolvedValue({ status: 'IN_SYNC' }),
            reconcileOrder: jest.fn(),
            getRelayHealth: jest.fn(),
          },
        },
        { provide: PermissionsGuard, useValue: { canActivate: () => true } },
        { provide: ExecutionOrderAccessGuard, useValue: { canActivate: () => true } },
        { provide: TenantAwareThrottlerGuard, useValue: { canActivate: () => true } },
        { provide: REDIS_CLIENT, useValue: { eval: jest.fn().mockResolvedValue(1) } },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('documenta endpoints esenciales del modulo tasks', () => {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('Swagger Tasks Test').setVersion('1.0').build(),
    );

    const listTasks = document.paths['/tasks']?.get;
    const createTask = document.paths['/tasks']?.post;
    const assignTask = document.paths['/tasks/{id}/assign']?.post;
    const transitionTask = document.paths['/tasks/{id}/transition']?.post;

    expect(listTasks).toBeDefined();
    expect(listTasks?.summary).toBe('Listar tareas operativas del tenant');

    expect(createTask).toBeDefined();
    expect(createTask?.summary).toBe('Crear tarea operativa');
    expect(
      getRequestSchema(createTask as unknown as Record<string, unknown>, 'application/json'),
    ).toBeDefined();

    expect(assignTask).toBeDefined();
    expect(assignTask?.summary).toBe('Reasignar responsable de la tarea');

    expect(transitionTask).toBeDefined();
    expect(transitionTask?.summary).toBe('Transicionar estado de la tarea');
  });

  it('documenta POST /tasks/search y no declara search en GET /tasks', () => {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('Swagger Tasks Test').setVersion('1.0').build(),
    );
    const search = document.paths['/tasks/search']?.post;

    expect(Object.keys(search?.responses ?? {})).toEqual(
      expect.arrayContaining(['200', '400', '422', '429', '503']),
    );
    const body = document.components?.schemas?.['SearchTasksDto'] as {
      properties: Record<string, unknown>;
      required?: string[];
    };
    expect(body.required).toEqual(['search']);
    expect(Object.keys(body.properties)).toEqual(
      expect.arrayContaining(['search', 'queue', 'priority', 'due', 'page', 'limit', 'sortBy']),
    );
    const listParams = (document.paths['/tasks']?.get?.parameters ?? []) as Array<{ name: string }>;
    expect(listParams.map((param) => param.name)).not.toContain('search');
  });

  it('documenta las colas, los filtros y el orden de GET /tasks', () => {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('Swagger Tasks Test').setVersion('1.0').build(),
    );
    const listTasks = document.paths['/tasks']?.get;
    const params = (listTasks?.parameters ?? []) as Array<{
      name: string;
      schema?: { enum?: string[] };
    }>;
    const enumOf = (name: string) => params.find((p) => p.name === name)?.schema?.enum;

    expect(enumOf('queue')).toEqual([...TASK_QUEUES]);
    expect(enumOf('due')).toEqual([...TASK_DUE_FILTERS]);
    expect(enumOf('priority')).toEqual(Object.values(TaskPriority));
    expect(params.map((p) => p.name)).toContain('sortBy');
    expect(params.map((p) => p.name)).not.toContain('search');
    expect(Object.keys(listTasks?.responses ?? {})).toEqual(
      expect.arrayContaining(['200', '400', '503']),
    );
  });

  it('verifica que los principales contratos REST estan documentados', () => {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('Swagger Tasks Test').setVersion('1.0').build(),
    );

    const requiredPaths = [
      '/tasks',
      '/tasks/{id}',
      '/tasks/{id}/assign',
      '/tasks/{id}/transition',
      '/tasks/{id}/link-schedule-event',
      '/tasks/{id}/link-work-order',
      '/tasks/{id}/timeline',
      '/tasks/{id}/assignment-history',
      '/tasks/{id}/links',
    ];

    for (const path of requiredPaths) {
      expect(document.paths[path]).toBeDefined();
    }
  });

  it('registra ExecutionOrdersController y mantiene el contrato v1 publicado', () => {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('Swagger Tasks Test').setVersion('1.0').build(),
    );
    expect(document.paths['/tasks/execution-orders/{id}']?.get).toBeDefined();
    expect(document.paths['/tasks/execution-orders/{id}/start']?.post).toBeDefined();
    expect(document.paths['/tasks/execution-orders/{id}/item-usage']?.post).toBeDefined();
    expect(document.paths['/tasks/execution-orders/{id}/close']?.post).toBeDefined();

    // La especificación máquina-legible es una fuente de contrato congelada,
    // y debe declarar seguridad, headers de concurrencia e idempotencia.
    const published = require('../../../openapi/tasks-execution-orders.v1.json') as {
      openapi: string;
      info: { version: string };
      paths: Record<string, Record<string, unknown>>;
      components?: {
        schemas?: Record<
          string,
          {
            required?: string[];
            properties?: Record<string, { type?: string; nullable?: boolean }>;
          }
        >;
      };
    };
    expect(published.openapi).toBe('3.0.3');
    expect(published.info.version).toBe('1.8.0');
    // v1.6.0 (contrato shared v1.8): enlaces de la consola, opcionales y nulables.
    const detail = published.components?.schemas?.['ExecutionOrderDetail'];
    for (const field of ['subscriber', 'sourceTicket', 'visit']) {
      expect(detail?.required).not.toContain(field);
      expect(detail?.properties?.[field]?.nullable).toBe(true);
    }
    expect(
      Object.keys(
        published.components?.schemas?.['ExecutionOrderSubscriberLink']?.properties ?? {},
      ),
    ).toEqual(['id', 'displayName', 'serviceAddress', 'municipality']);

    // Esquema efectivo (resolviendo $ref y allOf) frente al DTO vivo: en 3.0.3 un
    // `nullable` hermano de `$ref` se ignora, por eso se exige allOf + nullable.
    type Schema = {
      $ref?: string;
      allOf?: Schema[];
      nullable?: boolean;
      type?: string | string[];
      required?: string[];
      properties?: Record<string, Schema>;
    };
    const resolve = (
      root: { components?: { schemas?: Record<string, unknown> } },
      node: Schema,
    ) => {
      const deref = (n: Schema): Schema =>
        n.$ref ? deref(root.components?.schemas?.[n.$ref.split('/').pop()!] as Schema) : n;
      const parts = (node.allOf ?? []).map(deref);
      const base = deref(node);
      return {
        nullable: node.nullable === true || base.nullable === true,
        hasRefSibling: Boolean(node.$ref) && node.nullable !== undefined,
        type: base.type ?? parts[0]?.type ?? (parts.length || node.$ref ? 'object' : undefined),
      };
    };
    const live = document.components?.schemas?.['ExecutionOrderDetailResponseDto'] as Schema;
    const pub = detail as Schema;
    expect(pub.required).toContain('annulled');
    expect(live.required).toContain('annulled');
    expect(resolve(published as never, pub.properties!['annulled']!).type).toBe('boolean');
    for (const field of [
      'template',
      'allowedActions',
      'subscriber',
      'sourceTicket',
      'visit',
      'lastBlock',
    ]) {
      const effective = resolve(published as never, pub.properties![field]!);
      expect({ field, ...effective, hasRefSibling: effective.hasRefSibling }).toMatchObject({
        field,
        nullable: true,
        hasRefSibling: false,
      });
      expect(resolve(document as never, live.properties![field]!).nullable).toBe(true);
    }
    expect(resolve(published as never, pub.properties!['allowedActions']!).type).toBe('array');
    const schedule = published.components?.schemas?.['ExecutionOrderScheduleView'] as Schema;
    expect(schedule.properties!['eventId']!.nullable).toBe(true);
    expect(schedule.properties!['window']!.nullable).toBe(true);
    const itemUsageCommand = published.components?.schemas?.['RegisterItemUsageCommand'];
    const itemUsageResponse = published.components?.schemas?.['ExecutionOrderItemUsage'];
    expect(itemUsageCommand?.required).not.toContain('requirementKey');
    expect(itemUsageCommand?.properties?.['requirementKey']).toMatchObject({ type: 'string' });
    expect(itemUsageCommand?.properties?.['requirementKey']?.nullable).not.toBe(true);
    expect(itemUsageResponse?.required).toContain('requirementKey');
    expect(itemUsageResponse?.properties?.['requirementKey']).toMatchObject({
      type: 'string',
      nullable: true,
    });
    expect(published.paths['/tasks/execution-orders/{id}/close']?.post).toBeDefined();
    expect(published.paths['/tasks/execution-orders/{id}/activities']?.get).toBeDefined();
    expect(published.paths['/tasks/execution-orders/{id}/item-usage']?.get).toBeDefined();
    expect(published.paths['/tasks/execution-orders/{id}/evidences']?.get).toBeDefined();
    // B-23: el contrato no declara POST que el controlador no tiene (el alta va por /field-work y /evidence).
    expect(published.paths['/tasks/execution-orders/{id}/activities']?.post).toBeUndefined();
    expect(published.paths['/tasks/execution-orders/{id}/evidences']?.post).toBeUndefined();
    expect(
      (
        published.paths['/tasks/execution-orders/events/{eventId}/redrive']?.post as {
          requestBody?: { content?: { 'application/json'?: { schema?: { $ref?: string } } } };
        }
      ).requestBody?.content?.['application/json']?.schema?.$ref,
    ).toBe('#/components/schemas/RedriveExecutionOrderEventCommand');
    for (const path of [
      '/tasks/execution-orders/{id}/assign',
      '/tasks/execution-orders/{id}/evidence',
      '/tasks/execution-orders/{id}/evidence-assets',
      '/tasks/execution-orders/{id}/evidence-assets/{mediaAssetId}',
      '/tasks/execution-orders/{id}/block',
      '/tasks/execution-orders/{id}/unblock',
      '/tasks/execution-orders/{id}/unblock-supervised',
      '/tasks/execution-orders/{id}/annul',
      '/tasks/execution-orders/{id}/extend-retention',
      '/tasks/execution-orders/{id}/follow-ups',
    ])
      expect(published.paths[path]).toBeDefined();
    const closeParameters =
      (
        published.paths['/tasks/execution-orders/{id}/close']?.post as {
          parameters?: Array<{ $ref?: string }>;
        }
      ).parameters ?? [];
    expect(closeParameters.map((parameter) => parameter.$ref)).toEqual(
      expect.arrayContaining([
        '#/components/parameters/IfMatch',
        '#/components/parameters/IdempotencyKey',
      ]),
    );

    const schemas = published.components?.schemas as Record<string, Record<string, unknown>>;
    expect(schemas.ExecutionOrderCompletionView?.properties).toEqual(
      expect.objectContaining({
        progress: expect.objectContaining({ minimum: 0, maximum: 100 }),
        completed: expect.objectContaining({ type: 'integer' }),
        total: expect.objectContaining({ type: 'integer' }),
      }),
    );
    const detailProperties = schemas.ExecutionOrderDetail?.properties as
      | Record<string, unknown>
      | undefined;
    expect(detailProperties?.template).toEqual(expect.objectContaining({ nullable: true }));
    const templateReference = schemas.ExecutionOrderTemplateReference as
      | {
          required?: string[];
          properties?: Record<string, { type?: string; items?: { $ref?: string } }>;
        }
      | undefined;
    expect(templateReference?.properties?.requirements).toEqual(
      expect.objectContaining({
        type: 'array',
        items: { $ref: '#/components/schemas/ExecutionOrderTemplateRequirement' },
      }),
    );
    expect(templateReference?.required ?? []).not.toContain('requirements');
    expect(schemas.RegisterItemUsageCommand?.properties).toEqual(
      expect.objectContaining({ quantity: { type: 'integer', minimum: 1 } }),
    );
    expect(schemas.ExecutionOrderEvidence?.required).toEqual(expect.arrayContaining(['createdAt']));
  });
});

describe('ExecutionOrders list Swagger (MOD11 F1)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [TasksController, ExecutionOrdersController],
      providers: [
        { provide: TasksService, useValue: {} },
        { provide: TaskAssignmentService, useValue: {} },
        { provide: TaskTimelineService, useValue: {} },
        { provide: TaskLinksService, useValue: {} },
        { provide: ExecutionOrdersService, useValue: {} },
        {
          provide: EffectivePermissionsService,
          useValue: { getEffectivePermissionsForUser: jest.fn() },
        },
        {
          provide: ExecutionOrderProjectionConvergenceService,
          useValue: {
            verifyConvergence: jest.fn().mockResolvedValue({ status: 'IN_SYNC' }),
            reconcileOrder: jest.fn(),
            getRelayHealth: jest.fn(),
          },
        },
        { provide: PermissionsGuard, useValue: { canActivate: () => true } },
        { provide: ExecutionOrderAccessGuard, useValue: { canActivate: () => true } },
        { provide: TenantAwareThrottlerGuard, useValue: { canActivate: () => true } },
        { provide: REDIS_CLIENT, useValue: { eval: jest.fn().mockResolvedValue(1) } },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('documenta GET /tasks/execution-orders sin sortBy/sortDir (ADR-065 §22-bis punto 3)', () => {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('Swagger Tasks Test').setVersion('1.0').build(),
    );

    const listOrders = document.paths['/tasks/execution-orders']?.get as
      | { parameters?: Array<{ name?: string }> }
      | undefined;
    expect(listOrders).toBeDefined();

    const paramNames = (listOrders?.parameters ?? []).map((parameter) => parameter.name);
    // Filtros y paginación anunciados…
    for (const expected of [
      'status',
      'result',
      'workType',
      'assigneeId',
      'organizationSiteId',
      'ticketId',
      'taskId',
      'visitRequestId',
      'windowFrom',
      'windowTo',
      'page',
      'limit',
      'queue',
      'number',
    ]) {
      expect(paramNames).toContain(expected);
    }
    // …pero el orden NO, con la lista blanca vacía.
    expect(paramNames).not.toContain('sortBy');
    expect(paramNames).not.toContain('sortDir');
    expect(paramNames).not.toContain('cursor');
  });

  it('no altera el contrato máquina-legible congelado tasks-execution-orders.v1.json', () => {
    const published = require('../../../openapi/tasks-execution-orders.v1.json') as {
      paths: Record<string, Record<string, unknown>>;
    };
    // El JSON v1 congela detalle y comandos; el listado vive en los tipos
    // `execution-orders-list.ts` v1 + decoradores vivos (precedente MOD12).
    expect(published.paths['/tasks/execution-orders']).toBeUndefined();
  });
});

describe('Tasks guard order', () => {
  it('ejecuta throttling antes de permisos en Tasks y Templates', () => {
    for (const controller of [TasksController, ExecutionOrderTemplatesController]) {
      const guards = Reflect.getMetadata('__guards__', controller) as unknown[];
      // AudienceGuard (ADR-120 SR-3) va justo después de JwtAuthGuard.
      expect(guards.indexOf(TenantAwareThrottlerGuard)).toBe(2);
      expect(guards.indexOf(PermissionsGuard)).toBe(4);
    }
  });

  it('las escrituras que auditan por su cuenta no duplican con el interceptor', () => {
    for (const method of ['publishTemplate', 'publish', 'retire'] as const) {
      expect(
        Reflect.getMetadata(SKIP_AUDIT_KEY, ExecutionOrderTemplatesController.prototype[method]),
      ).toBe(true);
    }
  });
});
