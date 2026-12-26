'use client';

import { Fragment, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';

/**
 * Con `cacheComponents` la pantalla visitada sigue montada y conserva su estado: lo que se leyó de la
 * dirección al montar no se vuelve a leer. Cada llegada por enlace la monta de nuevo; escribir
 * parámetros en la propia pantalla y Atrás/Adelante la conservan (`bfcacheId`).
 */
export function FreshOnNavigation({ children }: { children: ReactNode }) {
  const { bfcacheId } = useRouter();
  return <Fragment key={bfcacheId}>{children}</Fragment>;
}
