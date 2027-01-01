import type { EntityManager } from 'typeorm';
import {
  taskReferenceNotFound,
  type ExecutionOrderSchedulingPort,
} from '../../tasks/ports/execution-order-scheduling.port';
import { assertExecutionOrderPort } from './parked-visit';

/** Una referencia escrita debe ser una tarea de la empresa; vacía se admite. La tabla es de MOD11. */
export async function assertTaskReference(
  port: ExecutionOrderSchedulingPort | undefined,
  manager: EntityManager,
  tenantId: string,
  reference: string | null | undefined,
): Promise<void> {
  const value = reference?.trim();
  if (!value) return;
  const exists = await assertExecutionOrderPort(port).taskReferenceExistsWithManager(
    manager,
    tenantId,
    value,
  );
  if (!exists) throw taskReferenceNotFound();
}
