'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle, Button, SkeletonBlock } from '@iwana/ui';
import { subscriberServicesHref } from './use-subscriber-360';

/** Enlace «Volver a servicios» de las páginas de servicio. */
export function BackToServicesLink({ subscriberId }: { subscriberId: string }) {
  return (
    <Button asChild variant="link" size="sm">
      <Link href={subscriberServicesHref(subscriberId)}>
        <ArrowLeft className="h-4 w-4" aria-hidden />
        Volver a servicios
      </Link>
    </Button>
  );
}

/** Estados de carga y error compartidos por el detalle y el alta de servicio. */
export function ServicePageFrame({
  subscriberId,
  loading,
  error,
  onRetry,
  notFound,
  children,
}: {
  subscriberId: string;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  /** Mensaje cuando la ficha cargó pero el recurso pedido no existe. */
  notFound?: { title: string; description: string } | null;
  children: () => ReactNode;
}) {
  if (loading) {
    return (
      <div className="space-y-4" aria-busy="true">
        <p className="sr-only" role="status">
          Cargando el servicio
        </p>
        <SkeletonBlock className="h-24 rounded-2xl" />
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <SkeletonBlock className="h-64 rounded-xl" />
          <SkeletonBlock className="h-64 rounded-xl" />
        </div>
      </div>
    );
  }
  if (error) {
    return (
      <div className="space-y-4">
        <BackToServicesLink subscriberId={subscriberId} />
        <Alert
          variant="error"
          live="assertive"
          action={
            <Button type="button" variant="secondary" onClick={onRetry}>
              Reintentar
            </Button>
          }
        >
          <AlertTitle>No pudimos cargar el servicio</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      </div>
    );
  }
  if (notFound) {
    return (
      <div className="space-y-4">
        <BackToServicesLink subscriberId={subscriberId} />
        <Alert variant="warning">
          <AlertTitle>{notFound.title}</AlertTitle>
          <AlertDescription>{notFound.description}</AlertDescription>
        </Alert>
      </div>
    );
  }
  return <>{children()}</>;
}
