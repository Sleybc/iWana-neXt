'use client';

import { useState } from 'react';

/**
 * Usuario para las dependencias de un efecto de lectura. `AuthProvider` publica otro objeto para la
 * misma persona (llega el nombre, o recupera la sesión en sitio) y volver a leer en ese momento
 * borra lo que se está escribiendo. El valor devuelto solo cambia con otra persona, sin sesión, o
 * con un objeto nuevo cuando la última lectura había fallado. Sus demás campos pueden estar
 * atrasados: para pintar se usa el `user` de `useAuth()`.
 */
export function useSessionUser<T extends { id: string }>(
  user: T | null,
  readFailed: boolean,
): T | null {
  const [state, setState] = useState({ latest: user, session: user });
  if (state.latest !== user) {
    const renew = !user || state.session?.id !== user.id || readFailed;
    setState({ latest: user, session: renew ? user : state.session });
  }
  return state.session;
}
