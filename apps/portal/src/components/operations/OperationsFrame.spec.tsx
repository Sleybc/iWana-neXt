// El marco del módulo (encabezado «Operaciones» + pestañas) cede en «Nueva tarea»: una pantalla = un h1.
import { render, screen } from '@testing-library/react';
import { OperationsFrame } from './OperationsFrame';

let pathnameMock = '/dashboard/operations/tasks';

jest.mock('next/navigation', () => ({
  usePathname: () => pathnameMock,
  useSearchParams: () => new URLSearchParams(),
}));
jest.mock('./OperationsCreateTaskAction', () => ({
  OperationsCreateTaskAction: () => <a href="/dashboard/operations/tasks/new">Nueva tarea</a>,
}));
jest.mock('./OperationsModuleTabs', () => ({
  OperationsModuleTabs: () => <nav aria-label="Secciones de Operaciones" />,
}));

describe('OperationsFrame', () => {
  it('en la bandeja pinta el encabezado, la acción y las pestañas', () => {
    pathnameMock = '/dashboard/operations/tasks';
    render(
      <OperationsFrame>
        <p>contenido</p>
      </OperationsFrame>,
    );

    expect(screen.getByRole('heading', { level: 1, name: 'Operaciones' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Nueva tarea' })).toBeInTheDocument();
    expect(
      screen.getByRole('navigation', { name: 'Secciones de Operaciones' }),
    ).toBeInTheDocument();
    expect(screen.getByText('contenido')).toBeInTheDocument();
  });

  it('en «Nueva tarea» deja solo el contenido (la página trae su propio h1)', () => {
    pathnameMock = '/dashboard/operations/tasks/new';
    render(
      <OperationsFrame>
        <h1>Nueva tarea</h1>
      </OperationsFrame>,
    );

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.queryByRole('heading', { name: 'Operaciones' })).not.toBeInTheDocument();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });
});
