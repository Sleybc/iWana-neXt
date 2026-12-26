/**
 * E2E — la consola de plataforma explica en español una dirección inexistente (contrato DS §3.17).
 */
import { expect, test } from '@playwright/test';

test('una dirección inexistente se explica en español y deja volver al inicio', async ({
  page,
}) => {
  const response = await page.goto('/no-existe');

  expect(response?.status()).toBe(404);
  await expect(page.locator('html')).toHaveAttribute('lang', /^es/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'No encontramos esta página' }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Volver al inicio' })).toHaveAttribute(
    'href',
    '/dashboard',
  );
  await expect(page.getByText(/could not be found/i)).toHaveCount(0);
});
