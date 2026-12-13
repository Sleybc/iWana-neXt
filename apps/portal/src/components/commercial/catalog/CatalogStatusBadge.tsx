import { CircleCheck, CirclePause } from 'lucide-react';
import { Badge } from '@iwana/ui';

/**
 * Estado activo o inactivo de un ítem del catálogo comercial (§3.40 «Mapa de estados»): una sola
 * fuente de `[texto, tono, icono]` para planes, productos, servicios, combos y promociones. El
 * texto concuerda con el sustantivo (`feminine` para promoción o combo en femenino).
 */
export function CatalogStatusBadge({
  isActive,
  feminine = false,
}: {
  isActive: boolean;
  feminine?: boolean;
}) {
  const Icon = isActive ? CircleCheck : CirclePause;
  const text = isActive ? (feminine ? 'Activa' : 'Activo') : feminine ? 'Inactiva' : 'Inactivo';

  return (
    <Badge variant={isActive ? 'success' : 'neutral'}>
      <Icon className="size-3" aria-hidden="true" />
      {text}
    </Badge>
  );
}
