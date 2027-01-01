import { ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { runInTenantSchema } from '@iwana/db';
import {
  TaskRecipientType,
  TaskResponsibleType,
  TaskStatus,
  TaskTimelineEventType,
  UserRole,
  UserStatus,
} from '@iwana/shared';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import type { UsersService } from '../../users/users.service';
import { TransitionTaskSchema } from '../dto';
import type { TaskTimelineService } from '../services/task-timeline.service';
import { TasksService } from '../services/tasks.service';

jest.mock('../../users/users.service', () => ({ UsersService: class UsersService {} }));

jest.mock('@iwana/db', () => ({
  TenantContext: {
    getOrThrow: jest.fn().mockReturnValue({ tenantId: 'tenant-001', schemaName: 'tenant_001' }),
  },
  runInTenantSchema: jest.fn(),
  OperationalTask: class OperationalTask {},
  OperationalTaskIdempotencyRecord: class OperationalTaskIdempotencyRecord {},
}));

const actor = { sub: 'user-me', role: UserRole.SUPPORT } as JwtPayload;

describe('Detalle de la tarea: nombres y motivo del bloqueo (C8 a C10)', () => {
  let task: Record<string, unknown>;
  let manager: { findOne: jest.Mock; save: jest.Mock };
  let findOne: jest.Mock;
  let accountState: jest.Mock;
  let timeline: Record<'recordWithManager' | 'listTimeline' | 'listAssignmentHistory', jest.Mock>;
  let names: jest.Mock;
  let service: TasksService;

  beforeEach(() => {
    task = {
      id: 'task-001',
      tenantId: 'tenant-001',
      status: TaskStatus.IN_PROGRESS,
      responsibleType: TaskResponsibleType.USER,
      responsibleRefId: 'user-me',
    };
    manager = {
      findOne: jest.fn().mockImplementation(async () => task),
      save: jest.fn(async (_entity, value) => value),
    };
    (runInTenantSchema as jest.Mock).mockImplementation(async (_ds, _schema, work) =>
      work({ manager }),
    );
    timeline = {
      recordWithManager: jest.fn(),
      listTimeline: jest.fn(),
      listAssignmentHistory: jest.fn(),
    };
    names = jest.fn().mockResolvedValue(new Map([['user-me', 'Ana Torres']]));
    findOne = jest.fn();
    accountState = jest.fn().mockResolvedValue({ status: UserStatus.ACTIVE });
    service = new TasksService(
      {} as DataSource,
      timeline as unknown as TaskTimelineService,
      {
        findDisplayNamesByIds: names,
        findOne,
        findAccountStateWithManager: accountState,
      } as unknown as UsersService,
      { getOrThrow: () => 'x'.repeat(40) } as unknown as ConfigService,
    );
  });

  const block = (notes?: string) =>
    service.transitionStatus('task-001', { status: TaskStatus.BLOCKED, notes }, actor, 'ALL');
  const recordedPayload = () => timeline.recordWithManager.mock.calls[0]![1].payload;

  it('consultar, cambiar estado y editar devuelven solo el nombre', async () => {
    const expected = { responsibleLabel: 'Ana Torres' };
    await expect(service.getById('task-001', actor, 'ALL')).resolves.toMatchObject(expected);
    await expect(service.update('task-001', { title: 'Otro' }, actor)).resolves.toMatchObject(
      expected,
    );
    await expect(block()).resolves.toMatchObject(expected);
    names.mockResolvedValue(new Map());
    await expect(service.getById('task-001', actor, 'ALL')).resolves.toMatchObject({
      responsibleLabel: null,
    });
  });

  it('el motivo se recorta y va solo en el evento BLOCKED', async () => {
    const response = await block('  Falta el equipo  ');
    expect(timeline.recordWithManager.mock.calls[0]![1].eventType).toBe(
      TaskTimelineEventType.BLOCKED,
    );
    expect(recordedPayload()).toEqual({ to: TaskStatus.BLOCKED, notes: 'Falta el equipo' });
    expect(JSON.stringify(response)).not.toContain('Falta el equipo');
  });

  it('un motivo vacío equivale a ausente y con otro destino no se guarda', async () => {
    await block('   ');
    expect(recordedPayload()).toEqual({ to: TaskStatus.BLOCKED });

    task['status'] = TaskStatus.IN_PROGRESS;
    timeline.recordWithManager.mockClear();
    await service.transitionStatus(
      'task-001',
      { status: TaskStatus.PENDING_INTERNAL, notes: 'No se guarda' },
      actor,
      'ALL',
    );
    expect(recordedPayload()).toEqual({ to: TaskStatus.PENDING_INTERNAL });
  });

  it('repetir BLOCKED no crea otro evento ni otro motivo', async () => {
    task['status'] = TaskStatus.BLOCKED;
    await block('Otro motivo');
    expect(timeline.recordWithManager).not.toHaveBeenCalled();
    expect(manager.save).not.toHaveBeenCalled();
  });

  it('rechaza un motivo de 501 caracteres o con cédula, y solo al bloquear aplica el tope', () => {
    const parse = (status: TaskStatus, notes: string) =>
      TransitionTaskSchema.safeParse({ status, notes }).success;
    expect(parse(TaskStatus.BLOCKED, 'a'.repeat(500))).toBe(true);
    expect(parse(TaskStatus.BLOCKED, 'a'.repeat(501))).toBe(false);
    expect(parse(TaskStatus.BLOCKED, 'Cliente con CC 12345678')).toBe(false);
    expect(parse(TaskStatus.RESOLVED, 'a'.repeat(501))).toBe(true);
  });

  it('historial de cambios: una consulta, fuera de payload y null sin cuenta', async () => {
    timeline.listTimeline.mockResolvedValue([
      { id: 'e1', actorUserId: 'user-me', payload: { to: 'OPEN' } },
      { id: 'e2', actorUserId: 'user-deleted', payload: {} },
      { id: 'e3', actorUserId: null, payload: {} },
    ]);
    const events = await service.listTimeline('task-001', actor, 'ALL');
    expect(events.map((event) => event.actorLabel)).toEqual(['Ana Torres', null, null]);
    expect(events[0]!.payload).toEqual({ to: 'OPEN' });
    expect(names).toHaveBeenCalledTimes(1);
    expect(names).toHaveBeenCalledWith(['user-me', 'user-deleted']);
  });

  it('historial de responsables: autor, anterior y nuevo en una consulta', async () => {
    timeline.listAssignmentHistory.mockResolvedValue([
      {
        actorUserId: 'user-me',
        previousResponsibleType: TaskResponsibleType.TEAM,
        previousResponsibleRefId: 'user-me',
        newResponsibleType: TaskResponsibleType.USER,
        newResponsibleRefId: 'user-me',
      },
    ]);
    await expect(service.listAssignmentHistory('task-001', actor, 'ALL')).resolves.toMatchObject([
      {
        actorLabel: 'Ana Torres',
        previousResponsibleLabel: null,
        newResponsibleLabel: 'Ana Torres',
      },
    ]);
    expect(names).toHaveBeenCalledTimes(1);
  });

  it('fuera de alcance responde 403 sin leer historial ni nombres (C9-2)', async () => {
    task['responsibleRefId'] = 'user-other';
    await expect(service.listTimeline('task-001', actor, 'ASSIGNED')).rejects.toThrow(
      ForbiddenException,
    );
    await expect(service.listAssignmentHistory('task-001', actor, 'ASSIGNED')).rejects.toThrow(
      ForbiddenException,
    );
    expect(timeline.listTimeline).not.toHaveBeenCalled();
    expect(timeline.listAssignmentHistory).not.toHaveBeenCalled();
    expect(names).not.toHaveBeenCalled();
  });

  const edit = (input: Parameters<TasksService['update']>[1]) =>
    service.update('task-001', input, actor);

  it('cambiar el tipo de destinatario vacía la referencia y la etiqueta anteriores', async () => {
    const previous = {
      recipientType: TaskRecipientType.SUBSCRIBER,
      recipientRefId: 'ref-1',
      recipientLabel: 'Anterior',
    };
    Object.assign(task, previous);
    await expect(
      edit({ recipientType: TaskRecipientType.INTERNAL_AREA, recipientRefId: 'noc' }),
    ).resolves.toMatchObject({ recipientRefId: 'noc', recipientLabel: null });
    Object.assign(task, previous);
    await expect(edit({ recipientType: TaskRecipientType.SUBSCRIBER })).resolves.toMatchObject(
      previous,
    );
  });

  it('el destinatario interno se valida con el manager de la transacción', async () => {
    const input = { recipientType: TaskRecipientType.INTERNAL_USER, recipientRefId: 'user-2' };
    await edit(input);
    expect(accountState).toHaveBeenCalledWith(manager, 'user-2');
    expect(findOne).not.toHaveBeenCalled();

    accountState.mockResolvedValue({ status: UserStatus.INACTIVE });
    await expect(edit(input)).rejects.toThrow('no está activo');
    accountState.mockResolvedValue(null);
    await expect(edit(input)).rejects.toThrow('no encontrado');
  });

  it.each<[TaskRecipientType, string, string]>([
    [TaskRecipientType.INTERNAL_USER, 'recipientRefId', 'Selecciona el usuario destinatario.'],
    [
      TaskRecipientType.INTERNAL_AREA,
      'recipientRefId',
      'Selecciona o etiqueta el área destinataria.',
    ],
    [
      TaskRecipientType.SUBSCRIBER,
      'recipientLabel',
      'Identifica el destinatario externo o cliente de la tarea.',
    ],
  ])(
    'cambiar solo el tipo a %s se rechaza como al crear',
    async (recipientType, field, message) => {
      task['recipientType'] = TaskRecipientType.PROSPECT;
      task['recipientRefId'] = 'ref-1';
      await expect(edit({ recipientType })).rejects.toMatchObject({
        response: { code: 'VALIDATION_ERROR', details: { fieldErrors: { [field]: [message] } } },
      });
      expect(manager.save).not.toHaveBeenCalled();
    },
  );

  it('un destinatario viejo incompleto no impide editar otros campos', async () => {
    task['recipientType'] = TaskRecipientType.INTERNAL_USER;
    task['recipientRefId'] = null;
    await expect(edit({ title: 'Otro' })).resolves.toMatchObject({ title: 'Otro' });
  });
});
