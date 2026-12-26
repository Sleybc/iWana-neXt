'use client';

import { useState } from 'react';
import { CheckCircle2, CircleAlert, MapPinned } from 'lucide-react';
import { Alert, Button, Card, CardContent, FormSectionTitle, Input } from '@iwana/ui';
import type { CoverageCheckResponse } from '@/lib/api-client';

interface CoverageCheckSectionProps {
  canEdit: boolean;
  onCheck: (params: {
    address: string;
    latitude?: number;
    longitude?: number;
  }) => Promise<CoverageCheckResponse>;
}

export function CoverageCheckSection({ canEdit, onCheck }: CoverageCheckSectionProps) {
  const [address, setAddress] = useState('');
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CoverageCheckResponse | null>(null);

  const handleCheck = async () => {
    if (!address.trim()) {
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      const parsedLat = latitude.trim() ? Number(latitude) : undefined;
      const parsedLng = longitude.trim() ? Number(longitude) : undefined;
      const payload: { address: string; latitude?: number; longitude?: number } = {
        address: address.trim(),
      };

      if (typeof parsedLat === 'number' && Number.isFinite(parsedLat)) {
        payload.latitude = parsedLat;
      }

      if (typeof parsedLng === 'number' && Number.isFinite(parsedLng)) {
        payload.longitude = parsedLng;
      }

      const nextResult = await onCheck(payload);

      setResult(nextResult);
    } catch {
      setError('No fue posible validar cobertura para la ubicacion ingresada.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <section className="space-y-4" data-testid="coverage-check-section">
      <Card variant="soft" density="compact">
        <CardContent>
          <div className="flex items-start gap-3">
            <MapPinned
              className="size-5 shrink-0 text-iwana-primary dark:text-iwana-primary-300"
              aria-hidden="true"
            />
            <div>
              <FormSectionTitle>Factibilidad inicial</FormSectionTitle>
              <p className="mt-1 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                Usa dirección y coordenadas opcionales para una validación comercial rápida antes
                del flujo técnico detallado.
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[1fr_180px_180px_auto]">
        <Input
          id="coverage-address"
          label="Direccion a validar"
          placeholder="Calle 123 #45-67, Bogota"
          value={address}
          onChange={(event) => setAddress(event.target.value)}
        />
        <Input
          id="coverage-latitude"
          label="Latitud"
          type="number"
          step="0.000001"
          placeholder="4.6097"
          value={latitude}
          onChange={(event) => setLatitude(event.target.value)}
        />
        <Input
          id="coverage-longitude"
          label="Longitud"
          type="number"
          step="0.000001"
          placeholder="-74.0817"
          value={longitude}
          onChange={(event) => setLongitude(event.target.value)}
        />
        <div className="flex items-end">
          <Button
            type="button"
            disabled={!canEdit || isLoading}
            loading={isLoading}
            onClick={() => void handleCheck()}
          >
            Validar
          </Button>
        </div>
      </div>

      {error && (
        <Alert variant="error" icon={<CircleAlert />}>
          {error}
        </Alert>
      )}

      {result && (
        <Card variant="soft" density="compact">
          <CardContent>
            <div className="flex items-start gap-3">
              <CheckCircle2
                className="size-5 shrink-0 text-success-700 dark:text-success-400"
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1 text-sm">
                <p className="font-semibold text-iwana-primary dark:text-white/90">
                  {result.available ? 'Cobertura disponible' : 'Cobertura no disponible'}
                </p>
                <p className="mt-1 text-iwana-neutral-800 dark:text-iwana-neutral-300">
                  {result.reason}
                </p>

                {result.matches.length > 0 && (
                  <ul className="mt-3 space-y-1 text-xs text-iwana-neutral-800 dark:text-iwana-neutral-300">
                    {result.matches.map((match) => (
                      <li key={match.id}>
                        {match.type}: {match.name}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </CardContent>
        </Card>
      )}
    </section>
  );
}
