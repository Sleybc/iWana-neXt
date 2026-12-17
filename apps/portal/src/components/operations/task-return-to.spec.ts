import { buildLinkedTaskHref, resolveTaskReturnTo } from './task-return-to';

const TICKET_ID = '3f2b7c1e-9a4d-4e8b-8c1f-0d5a6b7c8d9e';

describe('resolveTaskReturnTo (D5-3)', () => {
  it.each([
    '/dashboard/operations/tasks',
    '/dashboard/operations/tasks?status=OPEN&page=3',
    '/dashboard/assurance',
    '/dashboard/assurance?status=OPEN&ticketId=abc',
    `/dashboard/assurance/tickets/${TICKET_ID}`,
  ])('acepta %s', (value) => {
    expect(resolveTaskReturnTo(value)).toBe(value);
  });

  it.each([
    'https://example.test/dashboard/assurance',
    '/dashboard/assurance/tablero',
    '/dashboard/assurance/tickets/otro',
    '/dashboard/scheduling/agenda',
    '/dashboard/operations/execution-orders',
  ])('descarta %s', (value) => {
    expect(resolveTaskReturnTo(value)).toBeNull();
  });
});

describe('buildLinkedTaskHref', () => {
  it('lleva el caso y su destino de retorno, ambos codificados', () => {
    const href = buildLinkedTaskHref(TICKET_ID, `/dashboard/assurance/tickets/${TICKET_ID}`);
    const url = new URL(href, 'https://portal.test');

    expect(url.pathname).toBe('/dashboard/operations/tasks/new');
    expect(url.searchParams.get('ticketId')).toBe(TICKET_ID);
    expect(url.searchParams.get('fromAssurance')).toBe('1');
    expect(url.searchParams.get('returnTo')).toBe(`/dashboard/assurance/tickets/${TICKET_ID}`);
  });
});
