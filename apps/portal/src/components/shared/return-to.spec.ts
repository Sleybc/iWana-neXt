import { resolveReturnTo, splitPathAndQuery } from './return-to';

const TICKET =
  /^\/dashboard\/assurance\/tickets\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const ALLOWED = ['/dashboard/operations/tasks', TICKET] as const;
const TICKET_ID = '3f2b7c1e-9a4d-4e8b-8c1f-0d5a6b7c8d9e';

describe('resolveReturnTo', () => {
  it('acepta un camino exacto, con o sin su query', () => {
    expect(resolveReturnTo('/dashboard/operations/tasks', ALLOWED)).toBe(
      '/dashboard/operations/tasks',
    );
    expect(resolveReturnTo('/dashboard/operations/tasks?status=OPEN&page=3', ALLOWED)).toBe(
      '/dashboard/operations/tasks?status=OPEN&page=3',
    );
  });

  it('acepta un camino que cumple un patrón (ruta con identificador)', () => {
    const url = `/dashboard/assurance/tickets/${TICKET_ID}`;
    expect(resolveReturnTo(url, ALLOWED)).toBe(url);
  });

  it.each([
    ['otro origen', 'https://example.test/phishing'],
    ['sin origen explícito', '//example.test/dashboard/operations/tasks'],
    ['ruta no listada', '/dashboard/operations/tasks/new'],
    ['id que no es UUID', '/dashboard/assurance/tickets/no-es-uuid'],
    ['prefijo del patrón con más camino', `/dashboard/assurance/tickets/${TICKET_ID}/otro`],
    ['barra invertida', '/dashboard/operations/tasks\\evil'],
    ['carácter de control', '/dashboard/operations/tasks\n'],
    ['fragmento', '/dashboard/operations/tasks#x'],
    ['demasiado largo', `/dashboard/operations/tasks?q=${'a'.repeat(520)}`],
    ['vacío', ''],
  ])('descarta %s', (_name, value) => {
    expect(resolveReturnTo(value, ALLOWED)).toBeNull();
  });

  it('descarta null y undefined', () => {
    expect(resolveReturnTo(null, ALLOWED)).toBeNull();
    expect(resolveReturnTo(undefined, ALLOWED)).toBeNull();
  });
});

describe('splitPathAndQuery', () => {
  it('separa el camino y la query', () => {
    expect(splitPathAndQuery('/a/b?x=1&y=2')).toEqual({ path: '/a/b', query: 'x=1&y=2' });
    expect(splitPathAndQuery('/a/b')).toEqual({ path: '/a/b', query: '' });
  });
});
