// apps/portal/src/components/operations/TaskDetailDrawer.spec.tsx
// PROD-UX #1 (OLA 4.1): el detalle de tarea ofrece un control «Cerrar» visible
// con la primitive `DialogClose` y objetivo táctil ≥44 px (UX spec §8.2/§11.3).
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TaskStatus } from '@iwana/shared';
import { CompanyZoneProvider } from '@/components/shared/company-zone';
import { TaskDetailDrawer } from './TaskDetailDrawer';

const TASK = {
  id: 'task-001',
  taskNumber: 'TSK-001',
  type: 'INTERNAL_OPERATION',
  status: TaskStatus.OPEN,
  priority: 'NORMAL',
  title: 'Revisar inventario',
  responsibleRefId: 'user-001',
  responsibleLabel: 'Laura Ruiz',
  recipientType: 'INTERNAL_AREA',
  recipientRefId: 'operations-area',
  recipientLabel: 'Operaciones',
  executionMode: 'IMMEDIATE',
  scheduledRequired: false,
  createdAt: '2026-09-13T10:00:00.000Z',
} as never;

describe('TaskDetailDrawer — cierre visible (OLA 4.1)', () => {
  it('expone «Cerrar» con nombre accesible y objetivo de 44 px', () => {
    render(
      <TaskDetailDrawer
        open
        task={TASK}
        timeline={[]}
        assignmentHistory={[]}
        onClose={jest.fn()}
      />,
    );

    const close = screen.getByRole('button', { name: 'Cerrar detalle de la tarea' });
    expect(close).toHaveClass('min-h-11', 'min-w-11');
  });

  it('el destinatario guardado como «NOC» se ve como «Monitoreo operativo»; sin etiqueta, el área', () => {
    const { rerender } = render(
      <TaskDetailDrawer
        open
        task={{ ...(TASK as object), recipientRefId: 'noc-area', recipientLabel: 'NOC' } as never}
        timeline={[]}
        assignmentHistory={[]}
        onClose={jest.fn()}
      />,
    );
    expect(screen.getByText('Monitoreo operativo')).toBeInTheDocument();
    expect(screen.queryByText('NOC')).not.toBeInTheDocument();

    rerender(
      <TaskDetailDrawer
        open
        task={
          { ...(TASK as object), recipientRefId: 'operations-area', recipientLabel: null } as never
        }
        timeline={[]}
        assignmentHistory={[]}
        onClose={jest.fn()}
      />,
    );
    expect(screen.getByText('Operaciones')).toBeInTheDocument();
    expect(screen.queryByText('operations-area')).not.toBeInTheDocument();
  });

  it('el control «Cerrar» invoca onClose a través de DialogClose', async () => {
    const user = userEvent.setup();
    const onClose = jest.fn();
    render(
      <TaskDetailDrawer open task={TASK} timeline={[]} assignmentHistory={[]} onClose={onClose} />,
    );

    await user.click(screen.getByRole('button', { name: 'Cerrar detalle de la tarea' }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('TaskDetailDrawer — hora de la empresa (CA-3)', () => {
  const timeline = [
    { id: 'ev-1', eventType: 'CREATED', occurredAt: '2026-09-13T10:00:00.000Z' },
  ] as never;
  const history = [
    {
      id: 'h-1',
      previousResponsibleRefId: 'user-001',
      newResponsibleRefId: 'user-002',
      reason: null,
      createdAt: '2026-09-13T10:00:00.000Z',
    },
  ] as never;
  const drawer = (
    <TaskDetailDrawer
      open
      task={TASK}
      timeline={timeline}
      assignmentHistory={history}
      onClose={jest.fn()}
    />
  );

  it('pinta creación, timeline y reasignaciones en la zona de la empresa', () => {
    // 10:00Z son las 12:00 en Madrid (UTC+2 en septiembre), sea cual sea la zona del navegador.
    render(<CompanyZoneProvider timeZone="Europe/Madrid">{drawer}</CompanyZoneProvider>);

    expect(screen.getAllByText('13/09/2026, 12:00 p. m.')).toHaveLength(3);
  });

  it('sin la zona de la empresa no pinta ninguna hora', () => {
    render(drawer);

    expect(screen.getAllByText('Hora no disponible')).toHaveLength(3);
  });
});
