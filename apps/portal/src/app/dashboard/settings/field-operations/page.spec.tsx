import SettingsFieldOperationsPage from './page';

const redirect = jest.fn();
jest.mock('next/navigation', () => ({ redirect: (url: string) => redirect(url) }));

it('CA-10: «Operaciones de campo» redirige a Horarios y calendario', () => {
  SettingsFieldOperationsPage();
  expect(redirect).toHaveBeenCalledWith('/dashboard/settings/calendar');
});
