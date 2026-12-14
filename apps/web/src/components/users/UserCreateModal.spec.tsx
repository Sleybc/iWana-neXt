import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { usersApi } from '@/lib/api-client';
import { UserCreateModal } from './UserCreateModal';

jest.mock('@/lib/api-client', () => {
  class ApiError extends Error {
    constructor(
      public readonly status: number,
      public readonly code: string,
      message: string,
    ) {
      super(message);
      this.name = 'ApiError';
    }
  }
  return { ApiError, usersApi: { create: jest.fn() } };
});

const createMock = usersApi.create as jest.Mock;

/** Pulsa el velo de la capa del DS, como el clic del usuario. */
function pressVeil(): void {
  const veil = document.querySelector<HTMLElement>('[data-portal-veil]');
  if (!veil) throw new Error('No hay velo de capa montado.');
  act(() => {
    veil.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  });
}

function renderModal(overrides: Partial<Parameters<typeof UserCreateModal>[0]> = {}) {
  const props = {
    tenantSlug: 'acme',
    open: true,
    onClose: jest.fn(),
    onCreated: jest.fn(),
    ...overrides,
  };
  render(<UserCreateModal {...props} />);
  return props;
}

describe('UserCreateModal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    Object.defineProperty(globalThis, 'crypto', {
      value: { randomUUID: () => 'idem-test-uuid' },
      configurable: true,
    });
  });

  it('el velo cierra el diálogo mientras no se ha tocado ningún campo', () => {
    const { onClose } = renderModal();
    pressVeil();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('con un campo tocado el velo no cierra el diálogo', () => {
    const { onClose } = renderModal();
    fireEvent.change(screen.getByLabelText(/Correo electrónico/), {
      target: { value: 'nuevo@example.com' },
    });
    pressVeil();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Crear usuario' })).toBeInTheDocument();
  });

  it('con un Select del DS tocado el velo tampoco cierra', async () => {
    const { onClose } = renderModal();
    fireEvent.click(screen.getByRole('combobox', { name: 'Rol' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Soporte' }));
    pressVeil();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('el pie envía el formulario y muestra la contraseña temporal hasta confirmar', async () => {
    createMock.mockResolvedValue({ id: 'u-1', temporaryPassword: 'Temp-1234567890' });
    const { onClose, onCreated } = renderModal();
    fireEvent.change(screen.getByLabelText(/Correo electrónico/), {
      target: { value: 'nuevo@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Crear usuario' }));

    expect(await screen.findByText('Usuario creado exitosamente')).toBeVisible();
    expect(screen.getByLabelText('Contraseña temporal')).toHaveTextContent('Temp-1234567890');
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Entendido, cerrar' }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('la sección de perfil se despliega con un botón que anuncia su estado', () => {
    renderModal();
    const toggle = screen.getByRole('button', { name: 'Mostrar datos de perfil' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(screen.getByRole('button', { name: 'Ocultar datos de perfil' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(screen.getByLabelText('Nombres')).toBeInTheDocument();
  });
});
