import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/**
 * Elige una opción del `Select` del DS, que es un combobox propio (no un `<select>` nativo):
 * se abre por su nombre accesible y se pulsa la opción por su texto visible.
 */
export async function chooseSelectOption(
  name: string | RegExp,
  option: string | RegExp,
  scope: Pick<typeof screen, 'getByRole'> = screen,
): Promise<void> {
  const user = userEvent.setup();
  await user.click(scope.getByRole('combobox', { name }));
  await user.click(await screen.findByRole('option', { name: option }));
}
