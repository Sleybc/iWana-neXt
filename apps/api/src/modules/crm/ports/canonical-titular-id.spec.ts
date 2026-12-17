import { canonicalTitularId } from './canonical-titular-id';

const CANONICAL = '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b';

describe('canonicalTitularId', () => {
  it.each([
    ['ya canónico', CANONICAL],
    ['mayúsculas', CANONICAL.toUpperCase()],
    ['espacios y saltos alrededor', ` \t${CANONICAL}\n `],
    ['sin guiones', CANONICAL.replaceAll('-', '')],
    [
      'sin guiones, en mayúsculas y con espacios',
      ` ${CANONICAL.replaceAll('-', '').toUpperCase()} `,
    ],
  ])('%s → forma canónica', (_caso, id) => {
    expect(canonicalTitularId(id)).toBe(CANONICAL);
  });

  it.each([
    ['identificador externo', 'CRM-EXTERNO-1'],
    ['vacío', ''],
    ['solo espacios', '   '],
    ['un carácter de más', `${CANONICAL}0`],
    ['un carácter de menos', CANONICAL.slice(1)],
    ['carácter no hexadecimal', `${CANONICAL.slice(0, -1)}g`],
    ['espacio interior', `${CANONICAL.slice(0, 8)} ${CANONICAL.slice(9)}`],
  ])('%s → null', (_caso, id) => {
    expect(canonicalTitularId(id)).toBeNull();
  });
});
