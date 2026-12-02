import '@testing-library/jest-dom';
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { UsersTable } from './UsersTable';

describe('UsersTable', () => {
  it('ordena cada columna de datos y alterna la dirección de la columna activa', () => {
    const onSortChange = jest.fn();
    render(
      <UsersTable
        users={[]}
        isLoading={false}
        total={0}
        hasNextPage={false}
        hasPrevPage={false}
        onNext={jest.fn()}
        onPrev={jest.fn()}
        onManage={jest.fn()}
        sort={{ by: 'lastLogin', dir: 'asc' }}
        onSortChange={onSortChange}
      />,
    );

    const header = screen.getByRole('columnheader', { name: 'Último acceso' });
    expect(header).toHaveAttribute('aria-sort', 'ascending');
    fireEvent.click(within(header).getByRole('button'));
    expect(onSortChange).toHaveBeenLastCalledWith({ by: 'lastLogin', dir: 'desc' });

    for (const [label, by] of [
      ['Usuario', 'user'],
      ['Rol', 'role'],
      ['Estado', 'status'],
      ['MFA', 'mfa'],
      ['Restablecimiento', 'reset'],
    ] as const) {
      fireEvent.click(screen.getByRole('button', { name: label }));
      expect(onSortChange).toHaveBeenLastCalledWith({ by, dir: 'asc' });
    }
    expect(
      within(screen.getByRole('columnheader', { name: 'Acciones' })).queryByRole('button'),
    ).toBeNull();
  });

  it('renderiza el estado vacío contextual cuando se provee desde la página', () => {
    render(
      <UsersTable
        users={[]}
        isLoading={false}
        total={0}
        hasNextPage={false}
        hasPrevPage={false}
        emptyStateTitle="No encontramos usuarios en Empresa Demo."
        emptyStateDescription="Revisa el criterio de búsqueda o crea un usuario interno para continuar."
        onNext={jest.fn()}
        onPrev={jest.fn()}
        onManage={jest.fn()}
      />,
    );

    expect(screen.getByText('No encontramos usuarios en Empresa Demo.')).toBeInTheDocument();
    expect(
      screen.getByText('Revisa el criterio de búsqueda o crea un usuario interno para continuar.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Mostrando 0 de 0 usuarios de empresa')).toBeInTheDocument();
  });
});
