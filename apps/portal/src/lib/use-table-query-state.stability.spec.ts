import { act, renderHook } from '@testing-library/react';
import { useTableQueryState } from './use-table-query-state';

const router = { push: jest.fn(), replace: jest.fn() };
let searchParamsMock = new URLSearchParams();

jest.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/dashboard/inventory',
  useSearchParams: () => searchParamsMock,
}));

const FILTER_KEYS = ['search'] as const;

describe('useTableQueryState — identidad de las acciones', () => {
  beforeEach(() => {
    router.push.mockReset();
    router.replace.mockReset();
    searchParamsMock = new URLSearchParams('tab=compras');
  });

  it('mantiene setQuery y sus derivadas cuando cambia otro parámetro de la URL', () => {
    const { result, rerender } = renderHook(() => useTableQueryState({ filterKeys: FILTER_KEYS }));
    const before = result.current;

    // Un parámetro ajeno a la tabla (p. ej. el que abre un panel) no debe recrear las acciones:
    // los cargadores que dependen de ellas volverían a pedir la lista.
    searchParamsMock = new URLSearchParams('tab=compras&requestId=abc');
    rerender();

    expect(result.current.setQuery).toBe(before.setQuery);
    expect(result.current.setPage).toBe(before.setPage);
    expect(result.current.setPageSize).toBe(before.setPageSize);
    expect(result.current.setSort).toBe(before.setSort);
    expect(result.current.setFilters).toBe(before.setFilters);
  });

  it('una acción guardada antes del cambio de URL conserva los parámetros vigentes', () => {
    const { result, rerender } = renderHook(() => useTableQueryState({ filterKeys: FILTER_KEYS }));
    const staleSetQuery = result.current.setQuery;

    searchParamsMock = new URLSearchParams('tab=compras&requestId=abc');
    rerender();
    act(() => staleSetQuery({ page: 2 }, { history: 'push' }));

    const params = new URLSearchParams(String(router.push.mock.calls[0]?.[0]).split('?')[1] ?? '');
    expect(params.get('requestId')).toBe('abc');
    expect(params.get('page')).toBe('2');
  });
});
