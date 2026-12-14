import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CopyValue } from './CopyValue';

describe('CopyValue', () => {
  const writeText = jest.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    writeText.mockClear();
    Object.assign(navigator, { clipboard: { writeText } });
  });

  it('copia el valor completo y no propaga el clic a la fila', async () => {
    const onRowClick = jest.fn();
    render(
      <div onClick={onRowClick}>
        <CopyValue value="3f2a-uuid-completo" label="Copiar ID del cambio">
          <span>3f2a-uuid…</span>
        </CopyValue>
      </div>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Copiar ID del cambio' }));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('3f2a-uuid-completo'));
    expect(onRowClick).not.toHaveBeenCalled();
  });

  it('sin texto visible es solo icono y conserva el nombre accesible', () => {
    render(<CopyValue value="x" label="Copiar al portapapeles" />);
    expect(screen.getByRole('button', { name: 'Copiar al portapapeles' })).not.toHaveAttribute(
      'title',
    );
  });
});
