import { ConfigService } from '@nestjs/config';
import type { QueryRunner } from 'typeorm';
import * as sql from '../../crm/privacy-adapters/titular-erasure/titular-erasure-sql';
import { canonicalTitularIdSql } from '../../crm/ports/canonical-titular-id';
import type {
  ErasureKeys,
  TenantColumn,
} from '../../crm/privacy-adapters/titular-erasure/titular-erasure-sql';
import type { TitularErasureScope } from '../../crm/privacy-adapters/titular-erasure/titular-erasure.types';
import { WfmTitularErasureParticipant } from './wfm-titular-erasure.participant';

const SUBSCRIBER_ID = '11111111-1111-4111-8111-111111111111';
const EXPEDIENTE_ID = '22222222-2222-4222-8222-222222222222';
const CONTRACT_ID = '33333333-3333-4333-8333-333333333333';
const VISIT_ID = '44444444-4444-4444-8444-444444444444';
const EVENT_ID = '55555555-5555-4555-8555-555555555555';
const WORK_ORDER_ID = '66666666-6666-4666-8666-666666666666';
const TICKET_WORK_ORDER_ID = '77777777-7777-4777-8777-777777777777';
const EXECUTION_ORDER_ID = '88888888-8888-4888-8888-888888888888';

const buildColumns = (...qualified: string[]): Map<string, TenantColumn> =>
  new Map(
    qualified.map((key) => {
      const [table, column] = key.split('.') as [string, string];
      return [
        key,
        {
          table_name: table,
          column_name: column,
          is_nullable: 'YES' as const,
          data_type: 'uuid',
          udt_name: 'uuid',
        },
      ];
    }),
  );

const ALL_COLUMNS = buildColumns(
  'visit_requests.expediente_id',
  'visit_requests.subscriber_id',
  'visit_requests.contract_id',
  'visit_requests.ticket_id',
  'visit_requests.origin_context',
  'visit_requests.origin_ref',
  'schedule_events.id',
  'schedule_events.expediente_id',
  'schedule_events.subscriber_id',
  'schedule_events.contract_id',
  'schedule_events.ticket_id',
  'work_orders.id',
  'work_orders.scheduled_event_id',
  'work_orders.source_ref',
  'work_orders.source_context',
);

/** Expediente, suscriptor, contrato y ticket vacíos: el origen es el único vínculo. */
const NO_OWN_LINKS = ['expediente_id', 'subscriber_id', 'contract_id', 'ticket_id']
  .map((column) => `COALESCE(${canonicalTitularIdSql(`"${column}"::text`)}, '') = ''`)
  .join(' AND ');

const buildScope = (overrides: Partial<TitularErasureScope> = {}): TitularErasureScope => ({
  partyId: null,
  subscriberIds: [SUBSCRIBER_ID],
  expedienteIds: [EXPEDIENTE_ID],
  userIds: [],
  relatedIds: { contractIds: [CONTRACT_ID], ticketIds: ['ticket-fixture-1'] },
  ...overrides,
});

describe('WfmTitularErasureParticipant', () => {
  let participant: WfmTitularErasureParticipant;
  let query: jest.Mock;
  let qr: QueryRunner;
  let selectIds: jest.SpyInstance;
  let columnValues: jest.SpyInstance;
  let anonymize: jest.SpyInstance;
  let loadKeys: jest.SpyInstance;

  beforeEach(() => {
    query = jest.fn().mockResolvedValue([]);
    qr = { query } as unknown as QueryRunner;
    participant = new WfmTitularErasureParticipant(new ConfigService());
    jest.spyOn(sql, 'readTenantColumns').mockResolvedValue(ALL_COLUMNS);
    selectIds = jest
      .spyOn(sql, 'selectErasureIds')
      .mockImplementation(async (_qr, table, _columns, predicates) => {
        // Como el helper real: sin predicados no selecciona nada.
        if (predicates.length === 0) return [];
        if (table === 'visit_requests') return [VISIT_ID];
        if (table === 'schedule_events') return [EVENT_ID];
        if (table === 'work_orders') return [WORK_ORDER_ID];
        return [];
      });
    columnValues = jest
      .spyOn(sql, 'selectErasureColumnValues')
      .mockImplementation(async (_qr, table, column, ids) => {
        if (ids.length === 0) return [];
        if (table === 'visit_requests' && column === 'schedule_event_id') return [EVENT_ID];
        if (table === 'visit_requests' && column === 'work_order_id') return [WORK_ORDER_ID];
        if (table === 'visit_requests' && column === 'execution_order_id')
          return [EXECUTION_ORDER_ID];
        if (table === 'schedule_events' && column === 'execution_order_id')
          return [EXECUTION_ORDER_ID];
        return [];
      });
    anonymize = jest
      .spyOn(sql, 'anonymizeConfiguredTable')
      .mockResolvedValue({ selected: 2, changed: 2, residual: 0 });
    loadKeys = jest.spyOn(sql, 'loadErasureKeys').mockReturnValue({} as ErasureKeys);
  });

  afterEach(() => jest.restoreAllMocks());

  describe('resolveScope', () => {
    it('une por expediente, suscriptor, contrato, ticket y origen único para hallar las solicitudes del titular', async () => {
      const scope = buildScope();

      await participant.resolveScope(scope, qr);

      const [, table, , predicates, parameters] = selectIds.mock.calls[0];
      expect(table).toBe('visit_requests');
      expect(predicates).toEqual([
        `${canonicalTitularIdSql('"contract_id"::text')} = ANY($3::text[])`,
        `${canonicalTitularIdSql('"ticket_id"::text')} = ANY($4::text[])`,
        '"expediente_id" = ANY($1::uuid[])',
        '"subscriber_id" = ANY($2::uuid[])',
        `("origin_context"::text = 'CRM' AND ${NO_OWN_LINKS} AND ${canonicalTitularIdSql('"origin_ref"::text')} = ANY($5::text[]))`,
      ]);
      // Cada predicado apunta por posición al parámetro de su propio vínculo.
      expect(parameters).toEqual([
        [EXPEDIENTE_ID],
        [SUBSCRIBER_ID],
        [CONTRACT_ID],
        ['ticket-fixture-1'],
        [EXPEDIENTE_ID],
      ]);
      expect(scope.relatedIds?.visitRequestIds).toEqual([VISIT_ID]);
    });

    it('encadena eventos de agenda desde las solicitudes, y OT y órdenes de ejecución desde ambos', async () => {
      const scope = buildScope({
        relatedIds: {
          contractIds: [CONTRACT_ID],
          ticketIds: ['ticket-fixture-1'],
          ticketWorkOrderIds: [TICKET_WORK_ORDER_ID],
        },
      });

      await participant.resolveScope(scope, qr);

      const schedulePredicates = selectIds.mock.calls.find(([, t]) => t === 'schedule_events')?.[3];
      expect(schedulePredicates).toEqual(
        expect.arrayContaining([
          '"id" = ANY($3::uuid[])',
          `${canonicalTitularIdSql('"ticket_id"::text')} = ANY($5::text[])`,
        ]),
      );
      const workCall = selectIds.mock.calls.find(([, t]) => t === 'work_orders');
      expect(workCall?.[4][0]).toEqual(
        expect.arrayContaining([WORK_ORDER_ID, TICKET_WORK_ORDER_ID]),
      );
      expect(workCall?.[3]).toEqual(
        expect.arrayContaining([
          '"scheduled_event_id" = ANY($2::uuid[])',
          `("source_context" = 'CRM' AND ${canonicalTitularIdSql('"source_ref"::text')} = ANY($3::text[]))`,
          `("source_context"::text = 'ASSURANCE' AND ${canonicalTitularIdSql('"source_ref"::text')} = ANY($4::text[]))`,
        ]),
      );
      expect(scope.relatedIds?.scheduleEventIds).toEqual([EVENT_ID]);
      expect(scope.relatedIds?.workOrderIds).toEqual([WORK_ORDER_ID]);
      expect(scope.relatedIds?.executionOrderIds).toEqual([EXECUTION_ORDER_ID]);
    });

    it('las OT por origen CRM se buscan por expediente y suscriptor sin repetir ids', async () => {
      const scope = buildScope({ subscriberIds: [SUBSCRIBER_ID], expedienteIds: [SUBSCRIBER_ID] });

      await participant.resolveScope(scope, qr);

      const workCall = selectIds.mock.calls.find(([, t]) => t === 'work_orders');
      expect(workCall?.[4]).toContainEqual([SUBSCRIBER_ID]);
    });

    it('publica los orígenes de Tareas solo si la solicitud del titular los tiene, bloqueando filas', async () => {
      query.mockResolvedValue([{ value: 'task-a' }, { value: 'task-a' }, { value: 'task-b' }]);
      const scope = buildScope();

      await participant.resolveScope(scope, qr);

      expect(query).toHaveBeenCalledTimes(1);
      expect(query.mock.calls[0][0]).toContain(`"origin_context"::text = 'TASKS'`);
      expect(query.mock.calls[0][0]).toContain('FOR UPDATE');
      expect(query.mock.calls[0][1]).toEqual([[VISIT_ID]]);
      expect(scope.relatedIds?.taskOriginRefIds).toEqual(['task-a', 'task-b']);
    });

    it('sin columnas de origen en el schema no consulta Tareas y deja la lista vacía', async () => {
      jest
        .spyOn(sql, 'readTenantColumns')
        .mockResolvedValue(buildColumns('visit_requests.subscriber_id'));
      const scope = buildScope();

      await participant.resolveScope(scope, qr);

      expect(query).not.toHaveBeenCalled();
      expect(scope.relatedIds?.taskOriginRefIds).toEqual([]);
    });

    it('sin solicitudes del titular no consulta Tareas ni inventa un alcance', async () => {
      selectIds.mockResolvedValue([]);
      const scope = buildScope();

      await participant.resolveScope(scope, qr);

      expect(query).not.toHaveBeenCalled();
      expect(scope.relatedIds).toMatchObject({
        visitRequestIds: [],
        scheduleEventIds: [],
        workOrderIds: [],
        executionOrderIds: [],
        taskOriginRefIds: [],
      });
    });

    it('un titular sin vínculos no arma predicados ni parámetros y crea el contexto relacionado', async () => {
      const scope: TitularErasureScope = {
        partyId: null,
        subscriberIds: [],
        expedienteIds: [],
        userIds: [],
      };

      await participant.resolveScope(scope, qr);

      for (const call of selectIds.mock.calls) {
        expect(call[3]).toEqual([]);
        expect(call[4]).toEqual([]);
      }
      expect(scope.relatedIds?.visitRequestIds).toBeDefined();
    });

    it('no usa una columna que el schema del tenant no tiene', async () => {
      jest
        .spyOn(sql, 'readTenantColumns')
        .mockResolvedValue(buildColumns('visit_requests.subscriber_id'));
      const scope = buildScope();

      await participant.resolveScope(scope, qr);

      const [, , , predicates] = selectIds.mock.calls[0];
      expect(predicates).toEqual(['"subscriber_id" = ANY($1::uuid[])']);
    });
  });

  describe('plan y apply', () => {
    const scopeWithIds = (): TitularErasureScope =>
      buildScope({
        cryptoKeys: { marker: 'k' } as unknown as ErasureKeys,
        relatedIds: {
          visitRequestIds: [VISIT_ID],
          scheduleEventIds: [EVENT_ID],
          workOrderIds: [WORK_ORDER_ID],
        },
      });

    it('plan es un ensayo: recorre las cinco tablas de operación de campo en orden, sin aplicar', async () => {
      const results = await participant.plan(scopeWithIds(), qr);

      expect(results.map((result) => result.table)).toEqual([
        'visit_requests',
        'schedule_events',
        'work_orders',
        'work_order_tasks',
        'schedule_reschedule_logs',
      ]);
      expect(results.every((result) => result.category === 'OPERACION_CAMPO')).toBe(true);
      expect(results[0]).toEqual({
        table: 'visit_requests',
        category: 'OPERACION_CAMPO',
        selected: 2,
        changed: 2,
        residual: 0,
      });
      expect(anonymize.mock.calls.map((call) => call[6])).toEqual(Array(5).fill('dry-run'));
    });

    it('apply propaga el modo pedido a cada tabla', async () => {
      await participant.apply(scopeWithIds(), qr, 'apply');

      expect(anonymize.mock.calls.map((call) => call[6])).toEqual(Array(5).fill('apply'));
    });

    it('anonimiza los textos libres con la regla correcta de cada tabla', async () => {
      await participant.apply(scopeWithIds(), qr, 'apply');

      const rulesByTable = Object.fromEntries(
        anonymize.mock.calls.map((call) => [
          call[1],
          call[3].map((rule: sql.FieldRule) => rule.column),
        ]),
      );
      expect(rulesByTable['visit_requests']).toEqual(
        expect.arrayContaining(['title', 'address', 'latitude', 'cancel_reason']),
      );
      expect(rulesByTable['schedule_events']).toEqual(
        expect.arrayContaining(['failure_reason', 'review_notes']),
      );
      expect(rulesByTable['work_orders']).toEqual(['summary', 'notes']);
      expect(rulesByTable['work_order_tasks']).toEqual(['title', 'description', 'result_notes']);
      expect(rulesByTable['schedule_reschedule_logs']).toEqual(['notes', 'reason']);
    });

    it('las tareas y los reagendamientos se buscan solo por las OT y eventos del alcance', async () => {
      await participant.plan(scopeWithIds(), qr);

      const tasksCall = selectIds.mock.calls.find(([, t]) => t === 'work_order_tasks');
      const logsCall = selectIds.mock.calls.find(([, t]) => t === 'schedule_reschedule_logs');
      expect(tasksCall?.[3]).toEqual([`"work_order_id" = ANY($1::uuid[])`]);
      expect(tasksCall?.[4]).toEqual([[WORK_ORDER_ID]]);
      expect(logsCall?.[3]).toEqual([`"schedule_event_id" = ANY($1::uuid[])`]);
      expect(logsCall?.[4]).toEqual([[EVENT_ID]]);
    });

    it('sin alcance resuelto no arma predicados: no selecciona nada fuera del titular', async () => {
      const withoutRelated: TitularErasureScope = {
        partyId: null,
        subscriberIds: [SUBSCRIBER_ID],
        expedienteIds: [],
        userIds: [],
      };

      await participant.plan(withoutRelated, qr);

      const tasksCall = selectIds.mock.calls.find(([, t]) => t === 'work_order_tasks');
      const logsCall = selectIds.mock.calls.find(([, t]) => t === 'schedule_reschedule_logs');
      expect(tasksCall?.[3]).toEqual([]);
      expect(logsCall?.[3]).toEqual([]);
      expect(anonymize.mock.calls[0][2]).toEqual([]);
    });

    it('usa las claves de la solicitud si vienen y las carga de la configuración si no', async () => {
      const keys = { marker: 'k' } as unknown as ErasureKeys;
      await participant.plan(buildScope({ cryptoKeys: keys }), qr);
      expect(loadKeys).not.toHaveBeenCalled();
      expect(anonymize.mock.calls[0][5]).toBe(keys);

      await participant.plan(buildScope(), qr);
      expect(loadKeys).toHaveBeenCalledTimes(1);
    });
  });
});
