import { renderHook } from '@testing-library/react';
import { useSessionUser } from './use-session-user';

type User = { id: string; name?: string } | null;

function setup(user: User) {
  return renderHook(({ user, failed }) => useSessionUser(user, failed), {
    initialProps: { user, failed: false },
  });
}

describe('useSessionUser', () => {
  const first = { id: 'u1' };

  it('con el mismo id conserva el objeto anterior', () => {
    const { result, rerender } = setup(first);
    rerender({ user: { id: 'u1', name: 'Persona' }, failed: false });
    expect(result.current).toBe(first);
  });

  it('con otra persona entrega el nuevo', () => {
    const { result, rerender } = setup(first);
    const other = { id: 'u2' };
    rerender({ user: other, failed: false });
    expect(result.current).toBe(other);
  });

  it('tras una lectura fallida entrega el objeto nuevo, y solo cuando llega uno', () => {
    const { result, rerender } = setup(first);
    rerender({ user: first, failed: true });
    expect(result.current).toBe(first);

    const recovered = { id: 'u1' };
    rerender({ user: recovered, failed: true });
    expect(result.current).toBe(recovered);
  });

  it('un objeto ya visto no se entrega si la lectura falla después', () => {
    const { result, rerender } = setup(first);
    const named = { id: 'u1', name: 'Persona' };
    rerender({ user: named, failed: false });
    rerender({ user: named, failed: true });
    expect(result.current).toBe(first);
  });

  it('pasa por null y al volver entrega el nuevo', () => {
    const { result, rerender } = setup(first);
    rerender({ user: null, failed: false });
    expect(result.current).toBeNull();

    const back = { id: 'u1' };
    rerender({ user: back, failed: false });
    expect(result.current).toBe(back);
  });
});
