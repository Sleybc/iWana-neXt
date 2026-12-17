import { Pause, Play } from 'lucide-react';
import { Button } from '@iwana/ui';

interface OfferStateButtonProps {
  id: string;
  /** «combo» o «promoción»: completa el nombre accesible. */
  noun: string;
  name: string;
  isActive: boolean;
  loading: boolean;
  onDeactivate: () => void;
  onActivate: () => void;
}

/** «Desactivar» (pide confirmar) o «Activar» (inmediato) de una oferta; el foco vuelve a él al terminar. */
export function OfferStateButton({
  id,
  noun,
  name,
  isActive,
  loading,
  onDeactivate,
  onActivate,
}: OfferStateButtonProps) {
  return (
    <Button
      type="button"
      size="sm"
      variant={isActive ? 'softDestructive' : 'secondary'}
      data-offer-toggle={id}
      aria-label={`${isActive ? 'Desactivar' : 'Activar'} ${noun} ${name}`}
      disabled={loading}
      loading={loading}
      onClick={isActive ? onDeactivate : onActivate}
    >
      {isActive ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
      {isActive ? 'Desactivar' : 'Activar'}
    </Button>
  );
}
