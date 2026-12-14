// apps/web/src/components/layout/PlatformBrandMark.tsx
import { cn } from '@iwana/ui';

interface PlatformBrandMarkProps {
  logoUrl: string;
  density?: 'default' | 'compact';
  className?: string;
  alt?: string;
}

/**
 * Squircle canónico del isotipo (adenda deuda v1.1, contrato §4). Presentación sin estado.
 * // atajo: `Avatar shape="tile"` recorta con `object-cover` y cae a iniciales; el isotipo
 * necesita `object-contain`. Subir a `@iwana/ui` como pieza de marca.
 */
export const PlatformBrandMark = ({
  logoUrl,
  density = 'default',
  className,
  alt = '',
}: PlatformBrandMarkProps) => (
  <div
    className={cn(
      'flex shrink-0 items-center justify-center overflow-hidden rounded-xl bg-iwana-surface-soft dark:bg-dark-surface-3',
      density === 'compact' ? 'h-8 w-8' : 'h-10 w-11',
      className,
    )}
  >
    <img
      src={logoUrl}
      alt={alt}
      aria-hidden={!alt}
      className={cn('object-contain', density === 'compact' ? 'h-6 w-6' : 'h-7 w-7')}
    />
  </div>
);
