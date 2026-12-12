// packages/ui/src/components/Avatar.tsx
'use client';

import { useState } from 'react';
import { User } from 'lucide-react';
import { getInitials } from '@iwana/shared';
import { cn } from '../lib/utils';

export type AvatarSize = 'sm' | 'md' | 'lg' | 'xl';
export type AvatarVariant = 'default' | 'soft';
export type AvatarShape = 'circle' | 'tile';

interface AvatarBaseProps {
  /**
   * Nombre visible completo, ya compuesto con `formatFullName`.
   * Alimenta iniciales y nombre accesible. Nunca email (contrato §5).
   */
  name: string;
  /** URL de imagen. `null`/`undefined`/`''`/solo-blancos → sin imagen. */
  avatarUrl?: string | null | undefined;
  /** `default`: fondo de marca pleno. `soft`: tintado para triggers y cabeceras. */
  variant?: AvatarVariant | undefined;
  /**
   * Cuando el nombre visible ya está junto al avatar, el contenedor es
   * decorativo (`aria-hidden`). Solo cuando el avatar va solo (sin este prop)
   * se usa `role="img"` + `aria-label` (contrato §7, sin tercera opción).
   */
  labelledById?: string | undefined;
}

/**
 * `circle` (defecto): personas y chip de usuario, escala cerrada contra clases vigentes (contrato
 * §6). `tile` (contrato DS 2026-12-08 §2.1, §3.14 y §3.15): baldosa de entidad en fichas, filas y
 * tarjetas; solo `sm` 28 px, `md` 36 px y `lg` 48 px y un par de color propio, así que ignora
 * `variant`. El tipo no admite `size="xl"` con `shape="tile"`.
 */
export type AvatarProps = AvatarBaseProps &
  (
    | { shape?: 'circle' | undefined; size?: AvatarSize | undefined }
    | { shape: 'tile'; size?: Exclude<AvatarSize, 'xl'> | undefined }
  );

const sizeClasses: Record<AvatarSize, string> = {
  sm: 'h-8 w-8 text-xs',
  md: 'h-10 w-10 text-sm',
  lg: 'h-16 w-16 text-xl',
  xl: 'h-20 w-20 text-2xl',
};

const iconClasses: Record<AvatarSize, string> = {
  sm: 'h-4 w-4',
  md: 'h-5 w-5',
  lg: 'h-8 w-8',
  xl: 'h-10 w-10',
};

// `sm` y `md` llevan radio de control (`rounded-xl`): a 28 y 36 px un radio de 24 px sería un círculo.
const tileSizeClasses: Record<AvatarSize, string> = {
  sm: 'size-7 rounded-xl text-xs',
  md: 'size-9 rounded-xl text-sm',
  lg: 'size-12 rounded-2xl text-base',
  xl: 'size-12 rounded-2xl text-base',
};

const tileIconClasses: Record<AvatarSize, string> = {
  sm: 'size-3.5',
  md: 'size-4',
  lg: 'size-5',
  xl: 'size-5',
};

const tileColorClassName =
  'bg-iwana-primary-100 text-iwana-primary dark:bg-dark-surface-4 dark:text-white';

const variantClasses: Record<AvatarVariant, string> = {
  default: 'bg-iwana-primary text-white',
  soft: 'bg-iwana-primary-100 text-iwana-primary-700',
};

/**
 * Avatar de persona: imagen válida > iniciales (1–2 grafemas) > icono `User`.
 * Contrato: docs/specs/2026-09-04-contrato-avatar.md v1.0.
 *
 * Client Component: el fallback de imagen rota usa `useState`, y el barrel
 * `@iwana/ui` se importa desde layouts RSC (portal y web); sin `'use client'`
 * Next.js trata este módulo como Server Component y el compile falla.
 *
 * Circular por defecto (`rounded-full`; `shape="tile"` es la baldosa de entidad), sin punto de presencia ni badge acoplado.
 * El foco visible lo aporta el trigger padre, nunca un anillo propio.
 */
export function Avatar({
  name,
  avatarUrl,
  size = 'md',
  variant = 'default',
  shape = 'circle',
  labelledById,
}: AvatarProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const cleanUrl = avatarUrl?.trim() ? avatarUrl.trim() : null;
  const showImage = cleanUrl !== null && !imgFailed;
  const initials = getInitials(name);
  const decorative = labelledById !== undefined;
  const tile = shape === 'tile';
  const accessibleName = name.trim() ? `Avatar de ${name.trim()}` : 'Avatar de usuario sin nombre';

  return (
    <div
      {...(decorative
        ? { 'aria-hidden': true as const }
        : { role: 'img' as const, 'aria-label': accessibleName })}
      className={cn(
        'flex shrink-0 items-center justify-center overflow-hidden',
        tile
          ? cn(tileSizeClasses[size], tileColorClassName)
          : cn('rounded-full', sizeClasses[size], variantClasses[variant]),
      )}
    >
      {showImage ? (
        <img
          src={cleanUrl}
          alt={decorative ? '' : name.trim()}
          onError={() => setImgFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : initials ? (
        <span aria-hidden="true" className="font-semibold leading-none select-none">
          {initials}
        </span>
      ) : (
        <User aria-hidden="true" className={tile ? tileIconClasses[size] : iconClasses[size]} />
      )}
    </div>
  );
}
