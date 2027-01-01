import type { OperationalTask } from '@iwana/db';
import { TaskResponsibleType } from '@iwana/shared';
import type { UsersService } from '../../users/users.service';

export type LabeledTask = OperationalTask & { responsibleLabel: string | null };

/** `responsibleLabel` de las respuestas de tareas: una consulta por respuesta, solo nombre (C8-1). */
export async function withResponsibleLabels(
  users: Pick<UsersService, 'findDisplayNamesByIds'>,
  tasks: OperationalTask[],
): Promise<LabeledTask[]> {
  const ids = [
    ...new Set(
      tasks
        .filter((task) => task.responsibleType === TaskResponsibleType.USER)
        .map((task) => task.responsibleRefId),
    ),
  ];
  const names = ids.length ? await users.findDisplayNamesByIds(ids) : new Map<string, string>();
  return tasks.map((task) => ({
    ...task,
    responsibleLabel:
      task.responsibleType === TaskResponsibleType.USER
        ? (names.get(task.responsibleRefId) ?? null)
        : null,
  }));
}

export async function withResponsibleLabel(
  users: Pick<UsersService, 'findDisplayNamesByIds'>,
  task: OperationalTask,
): Promise<LabeledTask> {
  const [labeled] = await withResponsibleLabels(users, [task]);
  return labeled!;
}
