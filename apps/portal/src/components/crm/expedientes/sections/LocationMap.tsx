'use client';

import { useEffect, useRef, useState } from 'react';
import { Alert, AlertDescription, AlertTitle, Button, SkeletonBlock, cn } from '@iwana/ui';
import { MapPin } from 'lucide-react';
import 'leaflet/dist/leaflet.css';

type LeafletModule = typeof import('leaflet');
type MapState = 'loading' | 'ready' | 'error';

/** Mapa de un punto válido; quien lo usa no lo monta sin coordenadas. */
export function LocationMap({
  latitude,
  longitude,
  className,
}: {
  latitude: number;
  longitude: number;
  className?: string;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<ReturnType<LeafletModule['map']> | null>(null);
  const markerRef = useRef<ReturnType<LeafletModule['circleMarker']> | null>(null);
  const [state, setState] = useState<MapState>('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let disposed = false;

    const mountMap = async () => {
      try {
        const L = await import('leaflet');
        if (disposed || !containerRef.current) return;

        if (!mapRef.current) {
          const map = L.map(containerRef.current, {
            zoomControl: true,
            attributionControl: false,
          });
          const tileLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 19,
          });
          tileLayer.on('tileloadstart', () => setState('loading'));
          tileLayer.on('load', () => setState('ready'));
          tileLayer.on('tileerror', () => setState('error'));
          tileLayer.addTo(map);
          mapRef.current = map;
        }

        mapRef.current.setView([latitude, longitude], 16);
        mapRef.current.invalidateSize();
        markerRef.current?.remove();
        markerRef.current = L.circleMarker([latitude, longitude], {
          radius: 6,
          color: 'var(--color-iwana-secondary-700)',
          fillColor: 'var(--color-iwana-secondary-700)',
          fillOpacity: 0.9,
          weight: 2,
        }).addTo(mapRef.current);
      } catch {
        if (!disposed) setState('error');
      }
    };

    void mountMap();
    return () => {
      disposed = true;
    };
  }, [latitude, longitude, attempt]);

  // El alto cambia al igualar columnas: Leaflet necesita saberlo.
  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => mapRef.current?.invalidateSize());
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  const removeMap = () => {
    markerRef.current?.remove();
    mapRef.current?.remove();
    markerRef.current = null;
    mapRef.current = null;
  };
  useEffect(() => removeMap, []);

  return (
    <div
      className={cn(
        'isolate flex min-h-40 flex-col overflow-hidden rounded-xl border border-line',
        className,
      )}
    >
      <div
        className="relative min-h-0 flex-1"
        role="region"
        aria-label="Mapa de la ubicación"
        aria-busy={state === 'loading'}
      >
        <div ref={containerRef} className="absolute inset-0 isolate" />
        {state === 'loading' ? (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-white/85 p-4 dark:bg-dark-surface-2/90">
            <SkeletonBlock className="absolute inset-4" />
            <p
              className="relative text-sm font-medium text-iwana-primary dark:text-white"
              role="status"
            >
              Cargando el mapa…
            </p>
          </div>
        ) : null}
        {state === 'error' ? (
          <div className="absolute inset-0 z-10 overflow-y-auto bg-white/90 p-2 dark:bg-dark-surface-2/95">
            <Alert
              variant="error"
              density="compact"
              icon={<MapPin />}
              action={
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    removeMap();
                    setState('loading');
                    setAttempt((value) => value + 1);
                  }}
                >
                  Reintentar
                </Button>
              }
            >
              <AlertTitle>No pudimos cargar el mapa</AlertTitle>
              <AlertDescription>Intenta nuevamente para consultar la ubicación.</AlertDescription>
            </Alert>
          </div>
        ) : null}
      </div>
      <p className="border-t border-line px-2 py-1 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
        <a
          href="https://www.openstreetmap.org/copyright"
          target="_blank"
          rel="noopener noreferrer"
          className="hover:underline"
        >
          © OpenStreetMap contributors
        </a>
      </p>
    </div>
  );
}
