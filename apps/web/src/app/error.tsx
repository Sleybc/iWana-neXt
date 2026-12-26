'use client';

import AreaError from './(protected)/error';

/** Fallo fuera del área con menú (acceso o el propio layout). */
export default function RouteError(props: { error: Error; reset: () => void }) {
  return (
    <main className="grid min-h-dvh place-items-center p-4">
      <AreaError {...props} />
    </main>
  );
}
