'use client';

import { Card, SkeletonBlock } from '@iwana/ui';

/** Esqueleto de listado con buscador, filtros y tarjeta de tabla (productos, categorías, bodegas). */
export function InventoryCatalogProductsSkeleton({
  label = 'Cargando productos',
  filterCount = 5,
}: {
  label?: string;
  filterCount?: number;
}) {
  return (
    <div className="space-y-4" aria-busy="true" aria-label={label}>
      <SkeletonBlock className="h-5 w-32 rounded-full" />
      <div className="space-y-3">
        <SkeletonBlock className="h-10 rounded-xl" />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: filterCount }).map((_, index) => (
            <SkeletonBlock key={index} className="h-10 rounded-xl" />
          ))}
        </div>
      </div>
      <Card padding="none">
        <div className="space-y-3 p-4">
          {Array.from({ length: 5 }).map((_, index) => (
            <SkeletonBlock key={index} className="h-4 w-full rounded-full" />
          ))}
        </div>
      </Card>
    </div>
  );
}
