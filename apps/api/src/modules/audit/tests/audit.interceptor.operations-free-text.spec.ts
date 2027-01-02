// Los controladores arrastran `otplib` (ESM) por sus guardias.
jest.mock('otplib', () => ({
  TOTP: class {},
  NobleCryptoPlugin: class {},
  ScureBase32Plugin: class {},
}));

import 'reflect-metadata';
import { getMetadataArgsStorage } from 'typeorm';
import { ExecutionOrder } from '@iwana/db';
import { ExecutionOrderResult, ExecutionOrderStatus } from '@iwana/shared';
import { permissionsFor } from '../../access-control/tests/role-permissions';
import { ExecutionOrdersController } from '../../tasks/execution-orders.controller';
import { TasksService } from '../../tasks/services/tasks.service';
import { TasksController } from '../../tasks/tasks.controller';
import { WfmController } from '../../wfm/wfm.controller';
import {
  actor,
  answering,
  auditedMutations,
  auditedValue,
  ID,
  mark,
  MARK,
  marked,
  mutationHandlers,
  skipsAudit,
} from './audited-controller';

/**
 * D13: el interceptor guarda la respuesta como `newValue` en una tabla inmutable y fuera de la
 * supresión de titulares. Aquí se ejecutan los controladores reales con el interceptor real y
 * servicios dobles que devuelven entidades completas con marcas sintéticas.
 */
// Con permisos de identidad la proyección no oculta nada antes de llegar al interceptor.
const admin = [...permissionsFor({ role: 'ADMIN' as never })];

/** Orden con todas las columnas de la entidad llenas, para que una columna nueva se note. */
const fullOrder = (): Record<string, unknown> => ({
  ...marked(
    ...getMetadataArgsStorage()
      .columns.filter((column) => column.target === ExecutionOrder)
      .map((column) => column.propertyName),
  ),
  id: ID,
  status: ExecutionOrderStatus.COMPLETED,
  result: ExecutionOrderResult.EXECUTED,
  version: 3,
});

const fullTask = () => ({
  id: ID,
  taskNumber: 'TSK-0001',
  status: 'OPEN',
  responsibleRefId: ID,
  ...marked('title', 'description', 'recipientLabel', 'responsibleLabel'),
});

const fullEvent = () => ({
  id: ID,
  status: 'SCHEDULED',
  assignedUserId: ID,
  nonRealizationCauseId: ID,
  ...marked('title', 'description', 'address', 'municipality', 'sector', 'failureReason'),
  ...marked('reviewNotes'),
  latitude: '4.000000',
  longitude: '-74.000000',
});

const fullVisit = () => ({
  ...fullEvent(),
  originContext: 'CRM',
  ...marked('originLabel', 'customerDisplayName', 'additionalReason', 'cancelReason'),
});

const eventuality = () => ({
  id: ID,
  userId: ID,
  type: 'SICK_LEAVE',
  status: 'OPEN',
  startsAt: new Date('2099-01-01T08:00:00Z'),
  ...marked('reason', 'origin'),
});

describe('AuditInterceptor — órdenes de ejecución sin datos del cliente ni texto libre', () => {
  /** Las rutas que devuelven la orden entera, con los argumentos que pide cada una. */
  const ORDER_ROUTES: Array<[string, unknown[]]> = [
    ['start', [ID, {}, actor]],
    ['close', [ID, {}, actor]],
  ];
  /** Comandos que responden `{ id, status, version }` (contrato v1.10). */
  const RECEIPT_ROUTES = [
    'annul',
    'assign',
    'block',
    'extendRetention',
    'unblock',
    'unblockSupervised',
  ];
  /** Rutas que no devuelven la orden: recibos, ids y actividades (`description` ya se omite). */
  const OTHER_MUTATIONS = [
    'createEvidenceAsset',
    'createFollowUp',
    'deleteFieldWork',
    'dispatch',
    'redrive',
    'registerEvidence',
    'registerFieldWork',
    'registerItemUsage',
    'reverseItemUsage',
    'updateFieldWork',
  ];

  it.each(ORDER_ROUTES)(
    '%s conserva id, estado y resultado y nada más sensible',
    async (name, args) => {
      const order = fullOrder();
      const controller = new ExecutionOrdersController(answering(order), {} as never);

      const { newValue, response } = await auditedValue(controller, name, 'POST', args);

      expect(newValue).toMatchObject({
        id: ID,
        status: order['status'],
        result: ExecutionOrderResult.EXECUTED,
      });
      // La respuesta HTTP no se toca.
      expect(response).toBe(order);
      // Una columna nueva de la orden obliga a decidir aquí si puede llegar a la auditoría.
      expect(Object.keys(newValue!).sort()).toEqual(
        [
          'assignedCrewId',
          'assignedTechnicianId',
          'closedAt',
          'createdAt',
          'createdByUserId',
          'executionOrderNumber',
          'id',
          'isAnnulled',
          'organizationSiteId',
          'originContext',
          'originRefId',
          'plannedWindowEndAt',
          'plannedWindowStartAt',
          'result',
          'retentionExtensionMonths',
          'scheduleEventId',
          'startedAt',
          'status',
          'subscriberId',
          'taskId',
          'templateId',
          'templateKey',
          'templateLabel',
          'templateRequirementsSnapshot',
          'templateVersionId',
          'templateVersionNumber',
          'tenantId',
          'ticketId',
          'updatedAt',
          'updatedByUserId',
          'version',
          'visitRequestId',
          'workType',
        ].sort(),
      );
    },
  );

  it.each(RECEIPT_ROUTES)('%s guarda solo el recibo, igual que responde', async (name) => {
    const controller = new ExecutionOrdersController(answering(fullOrder()), {} as never);

    const { newValue, response } = await auditedValue(controller, name, 'POST', [ID, {}, actor]);

    const receipt = { id: ID, status: ExecutionOrderStatus.COMPLETED, version: 3 };
    expect(newValue).toEqual(receipt);
    expect(response).toEqual(receipt);
  });

  it('toda mutación del controlador está clasificada y se audita', () => {
    expect(mutationHandlers(ExecutionOrdersController).sort()).toEqual(
      [...ORDER_ROUTES.map(([name]) => name), ...RECEIPT_ROUTES, ...OTHER_MUTATIONS].sort(),
    );
    expect(
      mutationHandlers(ExecutionOrdersController).filter((name) =>
        skipsAudit(ExecutionOrdersController, name),
      ),
    ).toEqual([]);
  });
});

describe('AuditInterceptor — tareas sin destinatario ni texto libre', () => {
  const TASK_ROUTES = [
    'create',
    'update',
    'assign',
    'transition',
    'linkScheduleEvent',
    'linkWorkOrder',
  ];

  it('toda mutación auditada del controlador está cubierta', () => {
    expect(auditedMutations(TasksController).sort()).toEqual([...TASK_ROUTES].sort());
  });

  it.each(TASK_ROUTES)('%s conserva id y estado', async (name) => {
    const controller = new TasksController(
      answering(fullTask()),
      answering(fullTask()),
      {} as never,
    );

    const { newValue } = await auditedValue(controller, name, 'POST', [ID, {}, actor]);

    expect(newValue).toMatchObject({ id: ID, status: 'OPEN' });
    expect(JSON.stringify(newValue)).not.toContain(MARK);
  });

  it('bloquear no copia el motivo ni los nombres de las respuestas a la auditoría', async () => {
    // Servicio real sobre una base doble: la respuesta es la que él arma con el motivo recibido,
    // así que si lo devolviera llegaría a la auditoría.
    const manager = {
      findOne: async () => ({
        ...fullTask(),
        tenantId: ID,
        status: 'IN_PROGRESS',
        responsibleType: 'USER',
        ...marked('actorLabel', 'previousResponsibleLabel', 'newResponsibleLabel'),
      }),
      save: async (_entity: unknown, value: unknown) => value,
    };
    const noop = async () => undefined;
    const dataSource = {
      createQueryRunner: () => ({
        connect: noop,
        startTransaction: noop,
        commitTransaction: noop,
        rollbackTransaction: noop,
        release: noop,
        query: noop,
        manager,
      }),
    };
    const recordWithManager = jest.fn();
    const service = new TasksService(
      dataSource as never,
      { recordWithManager } as never,
      { findDisplayNamesByIds: async () => new Map([[ID, mark('nombre')]]) } as never,
      { getOrThrow: () => 'x'.repeat(40) } as never,
    );
    const controller = new TasksController(service, {} as never, {} as never);

    const { newValue, response } = await auditedValue(controller, 'transition', 'POST', [
      ID,
      { status: 'BLOCKED', notes: mark('motivo') },
      actor,
      'ALL',
    ]);

    expect(recordWithManager.mock.calls[0]![1].payload).toMatchObject({ notes: mark('motivo') });
    expect(response).toMatchObject({ responsibleLabel: mark('nombre') });
    expect(JSON.stringify(response)).not.toContain(mark('motivo'));
    expect(newValue).toMatchObject({ id: ID, status: 'BLOCKED' });
    expect(JSON.stringify(newValue)).not.toContain(mark('motivo'));
    expect(JSON.stringify(newValue)).not.toContain(mark('nombre'));
    expect(JSON.stringify(newValue)).not.toContain(mark('actorLabel'));
  });
});

describe('AuditInterceptor — WFM sin texto libre', () => {
  const build = (value: unknown) => {
    const service = answering(value);
    const Controller = WfmController as unknown as new (...args: unknown[]) => WfmController;
    const dependencies = Array.from({ length: WfmController.length }, () => service);
    return new Controller(...dependencies);
  };
  const workOrder = () => ({ id: ID, status: 'COMPLETED', ...marked('summary', 'notes') });
  const availability = () => ({ id: ID, userId: ID, type: 'AVAILABLE', ...marked('reason') });
  const window = () => ({ status: 'CLOSED', source: 'HOLIDAY_BLACKOUT', ...marked('reason') });

  const RECORD_ROUTES: Array<[string, string, () => object, unknown[], object]> = [
    ['transitionWorkOrderStatus', 'PATCH', workOrder, [ID, {}, actor], { status: 'COMPLETED' }],
    ['createAvailability', 'POST', availability, [{}, actor], { type: 'AVAILABLE' }],
    ['createOperationalEventuality', 'POST', eventuality, [{}, actor], { type: 'SICK_LEAVE' }],
    ['updateOperationalEventualityStatus', 'PATCH', eventuality, [ID, {}], { status: 'OPEN' }],
    ['resolveOperatingWindow', 'POST', window, [{}, actor], { source: 'HOLIDAY_BLACKOUT' }],
    ['scheduleVisitRequest', 'POST', fullVisit, [ID, {}, actor, admin], { status: 'SCHEDULED' }],
    ['transitionEventStatus', 'PATCH', fullEvent, [ID, {}, actor, admin], { status: 'SCHEDULED' }],
    ['rescheduleEvent', 'POST', fullEvent, [ID, {}, actor, admin], { status: 'SCHEDULED' }],
    ['moveEventToPending', 'POST', fullVisit, [ID, {}, actor, admin], { status: 'SCHEDULED' }],
    ['reviewNonRealizationCause', 'POST', fullEvent, [ID, {}, actor, admin], { id: ID }],
  ];
  const LIST_ROUTES = ['recommendSchedule', 'recommendVisitRequest'];

  it('toda mutación auditada del controlador está cubierta', () => {
    // El borrado no guarda la respuesta: no hay nada que comprobar en él.
    expect(auditedMutations(WfmController).sort()).toEqual(
      [...RECORD_ROUTES.map(([name]) => name), ...LIST_ROUTES].sort(),
    );
  });

  it.each(RECORD_ROUTES)(
    '%s conserva el asiento sin el texto',
    async (name, method, value, args, kept) => {
      const { newValue } = await auditedValue(build(value()), name, method, args);

      expect(newValue).toMatchObject(kept);
      expect(JSON.stringify(newValue)).not.toContain(MARK);
    },
  );

  it.each(LIST_ROUTES)('%s devuelve una lista y no guarda ningún valor', async (name) => {
    const recommendations = [{ technicianId: ID, labels: [mark('etiqueta')] }];

    const { newValue } = await auditedValue(build(recommendations), name, 'POST', [
      ID,
      {},
      actor,
      admin,
    ]);

    expect(newValue).toBeNull();
  });
});
