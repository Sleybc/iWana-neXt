'use client';

import '@iwana/ui/styles/globals.css';
import './portal-typography.css';
import RouteError from './error';

/** Falla el layout raíz: reemplaza el documento entero. */
export default function GlobalError(props: { error: Error; reset: () => void }) {
  return (
    <html lang="es">
      <body className="antialiased">
        <title>Algo salió mal</title>
        <RouteError {...props} />
      </body>
    </html>
  );
}
