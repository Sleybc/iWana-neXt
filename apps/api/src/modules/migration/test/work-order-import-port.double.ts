/**
 * Doble de `MigrationWorkOrderImportPort` para specs de la promoción que no usan tareas: todos
 * los métodos son `jest.fn()`, de modo que un specs puede afirmar que, sin tareas, la promoción
 * nunca llama al puerto de órdenes de trabajo (en lugar de pasar un `{}` que fallaría tarde y mudo).
 */
export function workOrderImportPortDouble() {
  return {
    createImportedWorkOrder: jest.fn(),
    refreshImportedAssignee: jest.fn(),
    revertBatch: jest.fn(),
    listBatchWorkOrderIds: jest.fn(),
    countPostBatchReferences: jest.fn(),
  };
}

export function expectNoWorkOrderPortCalls(double: ReturnType<typeof workOrderImportPortDouble>) {
  for (const method of Object.values(double)) expect(method).not.toHaveBeenCalled();
}
