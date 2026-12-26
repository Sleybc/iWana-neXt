import { render, screen } from '@testing-library/react';
import { STOCK_COMMITTED_NEXT_STEP_TEXT } from './inventory-labels';
import { StockErrorMessage } from './StockErrorMessage';

/** Textos literales de la API (`stock-balance.service.ts`). */
const insufficient = (reserved: string) =>
  `No hay disponible suficiente: 12.00 en existencia, ${reserved} comprometidos.`;

describe('StockErrorMessage', () => {
  it.each([
    [insufficient('2.00'), true],
    [insufficient('10.00'), true],
    [insufficient('0.50'), true],
    [insufficient('0.00'), false],
    ['Esta salida ya se registró con otros datos.', false],
  ])('«%s» muestra el próximo paso: %s', (message, shown) => {
    render(<StockErrorMessage message={message} />);

    expect(screen.getByText(message)).toBeInTheDocument();
    expect(screen.queryByText(STOCK_COMMITTED_NEXT_STEP_TEXT) !== null).toBe(shown);
  });
});
