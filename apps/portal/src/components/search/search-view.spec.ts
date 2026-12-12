import { buildSnapshot } from './search-model';
import { buildGlobalSearchView } from './search-view';
import { okGroup, searchResult, subscriberItem } from './search-test-fixtures';

const links = [{ href: '/dashboard', label: 'Inicio', area: null }];
const view = (text: string, snapshot: ReturnType<typeof buildSnapshot> | null, pending = false) =>
  buildGlobalSearchView({ text, searchable: true, snapshot, pending, links });

describe('search-view: modelo de vista de GlobalSearch (§3.38)', () => {
  it('el título coincidente llega como fragmento con <mark> y un <mark> literal del tenant no se resalta', () => {
    const clean = buildSnapshot(
      'gómez',
      searchResult('gómez', [okGroup('subscriber', [subscriberItem({ title: 'Ana Gómez' })])]),
      links,
    );
    const hostile = buildSnapshot(
      'gómez',
      searchResult('gómez', [
        okGroup('subscriber', [subscriberItem({ title: 'Ana <mark>x</mark> Gómez' })]),
      ]),
      links,
    );

    const rowOf = (snapshot: typeof clean) =>
      view('gómez', snapshot).groups.find((group) => group.kind === 'records')?.rows[0];
    expect(rowOf(clean)?.titleSnippet).toBe('Ana <mark>Gómez</mark>');
    expect(rowOf(hostile)?.titleSnippet).toBeUndefined();
  });

  it('con una consulta pendiente el estado es `loading` y conserva las filas previas', () => {
    const snapshot = buildSnapshot(
      'ana',
      searchResult('ana', [okGroup('subscriber', [subscriberItem()])]),
      links,
    );

    const pending = view('anab', snapshot, true);
    expect(pending.status).toBe('loading');
    expect(pending.groups.length).toBeGreaterThan(0);
  });

  it('sin consulta al servidor (403 o rol sin nada que buscar) queda en `idle`, no en «sin resultados»', () => {
    const snapshot = buildSnapshot('inicio', null, links);

    expect(view('inicio', snapshot).status).toBe('idle');
  });
});
