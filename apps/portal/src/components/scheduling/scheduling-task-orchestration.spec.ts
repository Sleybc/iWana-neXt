/**
 * scheduling-task-orchestration.spec.ts
 *
 * Pruebas unitarias del orquestador Task -> Agenda -> OT.
 *
 * Patrón: mock completo de tasksApi y wfmApi antes de cada test.
 */

import {
  TaskExecutionMode,
  TaskOriginContext,
  TaskPriority,
  TaskRecipientType,
  TaskType,
  WfmWorkType,
  WorkOrderPriority,
  WorkOrderSourceContext,
} from '@iwana/shared';
import { tasksApi, wfmApi } from '@/lib/api-client';
import type { CreateTaskSchedulingValues } from './CreateTaskSchedulingDialog';
import {
  buildOrchestrationFeedback,
  createTaskWithOptionalScheduling,
  submitTaskWithAttempt,
  type TaskSubmitAttempt,
} from './scheduling-task-orchestration';

// ——— Mocks de módulo ———
jest.mock('@/lib/api-client', () => ({
  tasksApi: {
    create: jest.fn(),
    linkScheduleEvent: jest.fn(),
    linkWorkOrder: jest.fn(),
  },
  wfmApi: {
    events: {
      create: jest.fn(),
    },
  },
}));

// ——— Fixtures ———

function makeScheduledValues(
  overrides: Partial<CreateTaskSchedulingValues> = {},
): CreateTaskSchedulingValues {
  return {
    title: 'Instalación barrio norte',
    type: TaskType.INSTALLATION,
    priority: TaskPriority.HIGH,
    executionMode: TaskExecutionMode.SCHEDULED,
    dueAt: '',
    responsibleRefId: 'user-123',
    recipientType: TaskRecipientType.PROSPECT,
    recipientRefId: 'pros-1',
    recipientLabel: 'Cliente Demo',

    scheduleWorkType: WfmWorkType.INSTALLATION,
    scheduledDateLocal: '2026-06-24',
    scheduledStartTimeLocal: '09:00',
    durationMinutes: 120,
    agendaResponsibleRefId: '',
    address: 'Calle 1 #2-3',
    municipality: 'Bogotá',
    sector: 'Kennedy',
    coordinates: '',

    createWorkOrder: true,
    workOrderSummary: 'OT de instalación cliente Demo',
    workOrderNotes: 'Sin acceso por ascensor.',
    workOrderPriority: WorkOrderPriority.HIGH,
    workOrderType: WfmWorkType.INSTALLATION,
    workOrderSourceContext: WorkOrderSourceContext.CRM,
    workOrderSourceRef: 'exp-abc-123',
    ...overrides,
  };
}

function makeManualValues(
  overrides: Partial<CreateTaskSchedulingValues> = {},
): CreateTaskSchedulingValues {
  return {
    ...makeScheduledValues(),
    executionMode: TaskExecutionMode.IMMEDIATE,
    ...overrides,
  };
}

const MOCK_TASK = { id: 'task-001', taskNumber: 'TSK-001' } as any;
const MOCK_EVENT = { id: 'evt-001', workOrderId: 'wo-001' } as any;
const MOCK_EVENT_NO_WO = { id: 'evt-002', workOrderId: null } as any;

// jsdom no trae crypto.randomUUID: llaves únicas y deterministas.
let uuidCounter = 0;
beforeAll(() => {
  Object.defineProperty(globalThis.crypto, 'randomUUID', {
    configurable: true,
    value: () => `00000000-0000-4000-8000-${String(++uuidCounter).padStart(12, '0')}`,
  });
});

// ——— Suite ———

const TIME_ZONE = 'America/Bogota';

describe('createTaskWithOptionalScheduling', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (tasksApi.create as jest.Mock).mockResolvedValue(MOCK_TASK);
    (wfmApi.events.create as jest.Mock).mockResolvedValue(MOCK_EVENT);
    (tasksApi.linkScheduleEvent as jest.Mock).mockResolvedValue({});
    (tasksApi.linkWorkOrder as jest.Mock).mockResolvedValue({});
  });

  describe('flujo SCHEDULED', () => {
    it('crea la tarea primero y luego el evento de agenda', async () => {
      const values = makeScheduledValues();
      const result = await createTaskWithOptionalScheduling({ values, timeZone: TIME_ZONE });

      expect(tasksApi.create).toHaveBeenCalledTimes(1);
      expect(wfmApi.events.create).toHaveBeenCalledTimes(1);
      expect(result.task).toEqual(MOCK_TASK);
      expect(result.event).toEqual(MOCK_EVENT);
    });

    it('vincula el evento a la tarea con linkScheduleEvent', async () => {
      const values = makeScheduledValues();
      await createTaskWithOptionalScheduling({ values, timeZone: TIME_ZONE });

      expect(tasksApi.linkScheduleEvent).toHaveBeenCalledWith('task-001', {
        scheduleEventId: 'evt-001',
      });
    });

    it('vincula la OT a la tarea cuando el evento la incluye', async () => {
      const values = makeScheduledValues({ executionMode: TaskExecutionMode.FIELD_SERVICE });
      await createTaskWithOptionalScheduling({ values, timeZone: TIME_ZONE });

      expect(tasksApi.linkWorkOrder).toHaveBeenCalledWith('task-001', {
        workOrderId: 'wo-001',
      });
    });

    it('NO vincula OT cuando el evento no genera workOrderId', async () => {
      (wfmApi.events.create as jest.Mock).mockResolvedValue(MOCK_EVENT_NO_WO);
      const values = makeScheduledValues({ createWorkOrder: false });
      await createTaskWithOptionalScheduling({ values, timeZone: TIME_ZONE });

      expect(tasksApi.linkWorkOrder).not.toHaveBeenCalled();
    });

    // El navegador de la prueba (Bogotá, Los Ángeles, Madrid) no entra: la agenda es de la empresa.
    it('el evento de agenda lleva inicio y fin en la hora de la empresa (09:00 a 11:00 de Bogotá)', async () => {
      await createTaskWithOptionalScheduling({
        values: makeScheduledValues(),
        timeZone: TIME_ZONE,
      });

      expect(wfmApi.events.create).toHaveBeenCalledWith(
        expect.objectContaining({
          scheduledStartAt: '2026-06-24T14:00:00.000Z',
          scheduledEndAt: '2026-06-24T16:00:00.000Z',
        }),
      );
    });

    it('en Nueva York el 14-mar-2027 (cambio de hora) las 09:00 son las 13:00 UTC y la duración no se corre', async () => {
      await createTaskWithOptionalScheduling({
        values: makeScheduledValues({
          scheduledDateLocal: '2027-03-14',
          scheduledStartTimeLocal: '09:00',
          durationMinutes: 120,
        }),
        timeZone: 'America/New_York',
      });

      expect(wfmApi.events.create).toHaveBeenCalledWith(
        expect.objectContaining({
          scheduledStartAt: '2027-03-14T13:00:00.000Z',
          scheduledEndAt: '2027-03-14T15:00:00.000Z',
        }),
      );
    });

    it('usa el agendaResponsibleRefId como assignedUserId cuando se especifica', async () => {
      const values = makeScheduledValues({ agendaResponsibleRefId: 'tech-456' });
      await createTaskWithOptionalScheduling({ values, timeZone: TIME_ZONE });

      const eventDto = (wfmApi.events.create as jest.Mock).mock.calls[0][0];
      expect(eventDto.assignedUserId).toBe('tech-456');
    });

    it('usa el responsibleRefId de la tarea como fallback de assignedUserId', async () => {
      const values = makeScheduledValues({ agendaResponsibleRefId: '' });
      await createTaskWithOptionalScheduling({ values, timeZone: TIME_ZONE });

      const eventDto = (wfmApi.events.create as jest.Mock).mock.calls[0][0];
      expect(eventDto.assignedUserId).toBe('user-123');
    });
  });

  describe('flujo IMMEDIATE (sin agenda)', () => {
    it('crea la tarea y NO crea evento ni vinculaciones', async () => {
      const values = makeManualValues();
      const result = await createTaskWithOptionalScheduling({ values, timeZone: TIME_ZONE });

      expect(tasksApi.create).toHaveBeenCalledTimes(1);
      expect(wfmApi.events.create).not.toHaveBeenCalled();
      expect(tasksApi.linkScheduleEvent).not.toHaveBeenCalled();
      expect(tasksApi.linkWorkOrder).not.toHaveBeenCalled();
      expect(result.event).toBeNull();
    });
  });

  describe('flujo FIELD_SERVICE', () => {
    it('crea tarea + evento porque FIELD_SERVICE exige agenda', async () => {
      const values = makeScheduledValues({ executionMode: TaskExecutionMode.FIELD_SERVICE });
      const result = await createTaskWithOptionalScheduling({ values, timeZone: TIME_ZONE });

      expect(wfmApi.events.create).toHaveBeenCalledTimes(1);
      expect(tasksApi.linkScheduleEvent).toHaveBeenCalledTimes(1);
      expect(result.event).not.toBeNull();
    });
  });

  describe('flujo DUE_DATE (sin agenda, con fecha objetivo)', () => {
    it('crea la tarea con dueAt y sin evento', async () => {
      const values = makeScheduledValues({
        executionMode: TaskExecutionMode.DUE_DATE,
        dueAt: '2026-07-01T10:00',
      });
      const result = await createTaskWithOptionalScheduling({ values, timeZone: TIME_ZONE });

      const taskDto = (tasksApi.create as jest.Mock).mock.calls[0][0];
      expect(taskDto.dueAt).toBeTruthy();
      expect(wfmApi.events.create).not.toHaveBeenCalled();
      expect(result.event).toBeNull();
    });
  });

  describe('vencimiento en la zona de la empresa (CA-3)', () => {
    it('guarda dueAt con la hora de la empresa, no con la del navegador', async () => {
      const values = makeScheduledValues({
        executionMode: TaskExecutionMode.DUE_DATE,
        dueAt: '2026-12-17T09:00',
      });

      // Ciudad de México es UTC−6 en diciembre; el navegador de la prueba está en otra zona.
      await createTaskWithOptionalScheduling({ values, timeZone: 'America/Mexico_City' });

      expect((tasksApi.create as jest.Mock).mock.calls[0][0].dueAt).toBe(
        '2026-12-17T15:00:00.000Z',
      );
    });
  });

  describe('contextos vinculados', () => {
    it('propaga linkedTicketId al task DTO y al event DTO', async () => {
      const values = makeScheduledValues();
      await createTaskWithOptionalScheduling({
        values,
        timeZone: TIME_ZONE,
        linkedTicketId: 'ticket-999',
      });

      const taskDto = (tasksApi.create as jest.Mock).mock.calls[0][0];
      const eventDto = (wfmApi.events.create as jest.Mock).mock.calls[0][0];

      expect(taskDto.ticketId).toBe('ticket-999');
      expect(eventDto.ticketId).toBe('ticket-999');
    });

    it('propaga linkedExpedienteId al task DTO y al event DTO', async () => {
      const values = makeScheduledValues();
      await createTaskWithOptionalScheduling({
        values,
        timeZone: TIME_ZONE,
        linkedExpedienteId: 'exp-xyz',
      });

      const taskDto = (tasksApi.create as jest.Mock).mock.calls[0][0];
      const eventDto = (wfmApi.events.create as jest.Mock).mock.calls[0][0];

      expect(taskDto.originRefId).toBe('exp-xyz');
      expect(eventDto.expedienteId).toBe('exp-xyz');
    });

    it('usa TaskOriginContext.MANUAL por defecto', async () => {
      const values = makeScheduledValues();
      await createTaskWithOptionalScheduling({ values, timeZone: TIME_ZONE });

      const taskDto = (tasksApi.create as jest.Mock).mock.calls[0][0];
      expect(taskDto.originContext).toBe(TaskOriginContext.MANUAL);
    });

    it('acepta TaskOriginContext.CRM como override', async () => {
      const values = makeScheduledValues();
      await createTaskWithOptionalScheduling({
        values,
        timeZone: TIME_ZONE,
        sourceContext: TaskOriginContext.CRM,
      });

      const taskDto = (tasksApi.create as jest.Mock).mock.calls[0][0];
      expect(taskDto.originContext).toBe(TaskOriginContext.CRM);
    });
  });

  describe('manejo de errores', () => {
    it('propaga el error de tasksApi.create al llamador', async () => {
      (tasksApi.create as jest.Mock).mockRejectedValue(new Error('API error'));
      const values = makeScheduledValues();

      await expect(
        createTaskWithOptionalScheduling({ values, timeZone: TIME_ZONE }),
      ).rejects.toThrow('API error');
    });

    it('propaga el error de wfmApi.events.create al llamador', async () => {
      (wfmApi.events.create as jest.Mock).mockRejectedValue(new Error('Schedule error'));
      const values = makeScheduledValues();

      await expect(
        createTaskWithOptionalScheduling({ values, timeZone: TIME_ZONE }),
      ).rejects.toThrow('Schedule error');
    });
  });
});

// ——— Reintento tras un fallo posterior a crear la tarea ———

/**
 * Los cuatro pasos son llamadas HTTP independientes. El reenvío conserva la llave y el progreso
 * (`submitTaskWithAttempt`); el backend simulado deduplica `POST /tasks` por llave como el real.
 */
describe('reintento tras un fallo posterior a crear la tarea', () => {
  let persistedTasks: Array<{ id: string; taskNumber: string }>;
  let tasksByKey: Map<string, { id: string; taskNumber: string }>;
  let attemptRef: { current: TaskSubmitAttempt | null };

  beforeEach(() => {
    jest.clearAllMocks();
    persistedTasks = [];
    tasksByKey = new Map();
    attemptRef = { current: null };
    (tasksApi.create as jest.Mock).mockImplementation(async (_dto: unknown, key?: string) => {
      const existing = key ? tasksByKey.get(key) : undefined;
      if (existing) return existing;
      const task = {
        id: `task-${persistedTasks.length + 1}`,
        taskNumber: `TSK-${persistedTasks.length + 1}`,
      };
      persistedTasks.push(task);
      if (key) tasksByKey.set(key, task);
      return task;
    });
    (wfmApi.events.create as jest.Mock).mockResolvedValue(MOCK_EVENT);
    (tasksApi.linkScheduleEvent as jest.Mock).mockResolvedValue({});
    (tasksApi.linkWorkOrder as jest.Mock).mockResolvedValue({});
  });

  async function submitTwiceWithSameValues(): Promise<void> {
    const values = makeScheduledValues({ executionMode: TaskExecutionMode.FIELD_SERVICE });
    await expect(
      submitTaskWithAttempt(attemptRef, { values, timeZone: TIME_ZONE }),
    ).rejects.toThrow('fallo simulado');
    await submitTaskWithAttempt(attemptRef, { values, timeZone: TIME_ZONE });
  }

  it('tras un fallo al crear el evento de agenda, el reintento no crea otra tarea', async () => {
    (wfmApi.events.create as jest.Mock).mockRejectedValueOnce(new Error('fallo simulado'));

    await submitTwiceWithSameValues();

    expect(persistedTasks).toHaveLength(1);
  });

  it('tras un fallo al vincular el evento a la tarea, el reintento no crea otra tarea ni otro evento', async () => {
    (tasksApi.linkScheduleEvent as jest.Mock).mockRejectedValueOnce(new Error('fallo simulado'));

    await submitTwiceWithSameValues();

    expect(persistedTasks).toHaveLength(1);
    expect(wfmApi.events.create).toHaveBeenCalledTimes(1);
    expect(tasksApi.linkScheduleEvent).toHaveBeenCalledTimes(2);
  });

  it('tras un fallo al vincular la orden de trabajo, el reintento no repite tarea, evento ni vínculo del evento', async () => {
    (tasksApi.linkWorkOrder as jest.Mock).mockRejectedValueOnce(new Error('fallo simulado'));

    await submitTwiceWithSameValues();

    expect(persistedTasks).toHaveLength(1);
    expect(wfmApi.events.create).toHaveBeenCalledTimes(1);
    expect(tasksApi.linkScheduleEvent).toHaveBeenCalledTimes(1);
    expect(tasksApi.linkWorkOrder).toHaveBeenCalledTimes(2);
  });

  it('si se pierde la respuesta de POST /tasks tras crear la tarea, el reintento con la misma llave no crea otra', async () => {
    const realCreate = (tasksApi.create as jest.Mock).getMockImplementation()!;
    (tasksApi.create as jest.Mock).mockImplementationOnce(async (...args: unknown[]) => {
      await realCreate(...args);
      throw new Error('fallo simulado');
    });

    await submitTwiceWithSameValues();

    expect(persistedTasks).toHaveLength(1);
    const keys = (tasksApi.create as jest.Mock).mock.calls.map((call) => call[1]);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
  });

  it('el reintento tras un fallo del evento conserva la tarea aunque cambien los datos de agenda', async () => {
    (wfmApi.events.create as jest.Mock).mockRejectedValueOnce(new Error('fallo simulado'));
    const values = makeScheduledValues();
    await expect(
      submitTaskWithAttempt(attemptRef, { values, timeZone: TIME_ZONE }),
    ).rejects.toThrow('fallo simulado');

    await submitTaskWithAttempt(attemptRef, {
      timeZone: TIME_ZONE,
      values: { ...values, title: 'Otro título', scheduledStartTimeLocal: '10:00' },
    });

    expect(persistedTasks).toHaveLength(1);
    expect(tasksApi.create).toHaveBeenCalledTimes(1);
    const eventDto = (wfmApi.events.create as jest.Mock).mock.calls[1][0];
    expect(eventDto.title).toBe('Otro título');
  });

  it('un 409 por llave con otro cuerpo se relanza tal cual y no crea otra tarea', async () => {
    const conflict = Object.assign(new Error('conflicto'), { code: 'IDEMPOTENCY_CONFLICT' });
    const realCreate = (tasksApi.create as jest.Mock).getMockImplementation()!;
    (tasksApi.create as jest.Mock)
      .mockImplementationOnce(async (...args: unknown[]) => {
        await realCreate(...args);
        throw new Error('fallo simulado');
      })
      .mockRejectedValueOnce(conflict);
    const values = makeScheduledValues();
    await expect(
      submitTaskWithAttempt(attemptRef, { values, timeZone: TIME_ZONE }),
    ).rejects.toThrow('fallo simulado');

    await expect(
      submitTaskWithAttempt(attemptRef, {
        values: { ...values, title: 'Título editado' },
        timeZone: TIME_ZONE,
      }),
    ).rejects.toBe(conflict);

    expect(persistedTasks).toHaveLength(1);
    expect(attemptRef.current).not.toBeNull();
  });
});

describe('llave de envío', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (tasksApi.create as jest.Mock).mockResolvedValue(MOCK_TASK);
    (wfmApi.events.create as jest.Mock).mockResolvedValue(MOCK_EVENT);
    (tasksApi.linkScheduleEvent as jest.Mock).mockResolvedValue({});
    (tasksApi.linkWorkOrder as jest.Mock).mockResolvedValue({});
  });

  it('es la misma en cada reintento y nueva tras un envío exitoso', async () => {
    const attemptRef: { current: TaskSubmitAttempt | null } = { current: null };
    const values = makeManualValues();
    (tasksApi.create as jest.Mock)
      .mockRejectedValueOnce(new Error('red'))
      .mockRejectedValueOnce(new Error('red'));

    await expect(
      submitTaskWithAttempt(attemptRef, { values, timeZone: TIME_ZONE }),
    ).rejects.toThrow('red');
    await expect(
      submitTaskWithAttempt(attemptRef, { values, timeZone: TIME_ZONE }),
    ).rejects.toThrow('red');
    await submitTaskWithAttempt(attemptRef, { values, timeZone: TIME_ZONE });
    expect(attemptRef.current).toBeNull();
    await submitTaskWithAttempt(attemptRef, { values, timeZone: TIME_ZONE });

    const keys = (tasksApi.create as jest.Mock).mock.calls.map((call) => call[1]);
    expect(keys).toHaveLength(4);
    expect(new Set(keys.slice(0, 3)).size).toBe(1);
    expect(keys[3]).not.toBe(keys[0]);
  });

  it('es nueva si el llamador descarta el intento al cerrar el diálogo', async () => {
    const attemptRef: { current: TaskSubmitAttempt | null } = { current: null };
    const values = makeManualValues();
    (tasksApi.create as jest.Mock).mockRejectedValueOnce(new Error('red'));
    await expect(
      submitTaskWithAttempt(attemptRef, { values, timeZone: TIME_ZONE }),
    ).rejects.toThrow('red');

    attemptRef.current = null;
    await submitTaskWithAttempt(attemptRef, { values, timeZone: TIME_ZONE });

    const keys = (tasksApi.create as jest.Mock).mock.calls.map((call) => call[1]);
    expect(keys[1]).not.toBe(keys[0]);
  });
});

describe('orden de trabajo solo en FIELD_SERVICE', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (tasksApi.create as jest.Mock).mockResolvedValue(MOCK_TASK);
    (tasksApi.linkScheduleEvent as jest.Mock).mockResolvedValue({});
    (tasksApi.linkWorkOrder as jest.Mock).mockResolvedValue({});
    (wfmApi.events.create as jest.Mock).mockResolvedValue(MOCK_EVENT_NO_WO);
  });

  it('en SCHEDULED no envía workOrder aunque el formulario traiga la OT marcada', async () => {
    await createTaskWithOptionalScheduling({
      values: makeScheduledValues(),
      timeZone: TIME_ZONE,
    });

    expect((wfmApi.events.create as jest.Mock).mock.calls[0][0].workOrder).toBeUndefined();
  });

  it('en FIELD_SERVICE envía workOrder', async () => {
    await createTaskWithOptionalScheduling({
      timeZone: TIME_ZONE,
      values: makeScheduledValues({ executionMode: TaskExecutionMode.FIELD_SERVICE }),
    });

    expect((wfmApi.events.create as jest.Mock).mock.calls[0][0].workOrder).toMatchObject({
      summary: 'OT de instalación cliente Demo',
    });
  });
});

// ——— buildOrchestrationFeedback ———

describe('buildOrchestrationFeedback', () => {
  it('devuelve mensaje sin agenda cuando event es null', () => {
    const result = buildOrchestrationFeedback({
      task: MOCK_TASK,
      event: null,
    });
    expect(result).toContain('TSK-001');
    expect(result).toContain('sin agenda');
  });

  it('devuelve mensaje con agenda y OT cuando workOrderId existe', () => {
    const result = buildOrchestrationFeedback({
      task: MOCK_TASK,
      event: MOCK_EVENT,
    });
    expect(result).toContain('TSK-001');
    expect(result).toContain('agenda');
    expect(result).toContain('orden de trabajo');
  });

  it('devuelve mensaje con agenda pero sin OT cuando workOrderId es null', () => {
    const result = buildOrchestrationFeedback({
      task: MOCK_TASK,
      event: MOCK_EVENT_NO_WO,
    });
    expect(result).toContain('TSK-001');
    expect(result).not.toContain('orden de trabajo');
  });
});
