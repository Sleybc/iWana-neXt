'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Checkbox,
  Input,
  Select,
  SkeletonBlock,
  Textarea,
  cn,
} from '@iwana/ui';
import { CircleAlert, MapPin, Star } from 'lucide-react';
import {
  EMPTY_VALUE,
  EVALUATION_SOURCE_OPTIONS,
  FIELD_LABELS,
  FIELD_PLACEHOLDERS,
  TECHNICAL_CONFIDENCE_OPTIONS,
  TECHNICAL_VIABILITY_RESULT_OPTIONS,
  TECHNOLOGY_OPTION_OPTIONS,
  getCandidateTechnologiesFromDraft,
  getTechnicalFeasibilityMissingFields,
} from './constants';
import type { DraftValues } from './types';
import 'leaflet/dist/leaflet.css';

type LeafletModule = typeof import('leaflet');
type MapState = 'idle' | 'loading' | 'ready' | 'error';

interface TechnicalFeasibilitySectionProps {
  latitude?: string;
  longitude?: string;
  draftValues: DraftValues;
  onChange: (field: string, value: string) => void;
  onCandidateTechnologyToggle: (technology: string, checked: boolean) => void;
  saving: boolean;
  onSave: () => void;
  /** Campos que el último intento de guardar halló vacíos; la marca se quita al corregirlos. */
  invalidFields?: readonly string[];
}

export function TechnicalFeasibilitySection({
  latitude: latitudeProp,
  longitude: longitudeProp,
  draftValues,
  onChange,
  onCandidateTechnologyToggle,
  invalidFields = [],
}: TechnicalFeasibilitySectionProps) {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<ReturnType<LeafletModule['map']> | null>(null);
  const tileLayerRef = useRef<ReturnType<LeafletModule['tileLayer']> | null>(null);
  const markerRef = useRef<ReturnType<LeafletModule['circleMarker']> | null>(null);
  const mapReadyRef = useRef(false);
  const [mapState, setMapState] = useState<MapState>('idle');
  const [mapAttempt, setMapAttempt] = useState(0);

  const stillMissing = new Set(getTechnicalFeasibilityMissingFields(draftValues));
  const isInvalid = (field: string) => invalidFields.includes(field) && stillMissing.has(field);
  // Un borrador solo con el resultado elegido devuelve todos los campos que ese resultado exige.
  const isRequired = (field: string) =>
    getTechnicalFeasibilityMissingFields({ feasibility: draftValues.feasibility ?? '' }).includes(
      field,
    );
  const fieldState = (field: string, message: string) => ({
    requiredIndicator: isRequired(field),
    'aria-required': isRequired(field) || undefined,
    ...(isInvalid(field) ? { error: message } : {}),
  });
  const candidatesInvalid = isInvalid('candidateTechnologies') || isInvalid('availableTechnology');
  const candidatesError = isInvalid('candidateTechnologies')
    ? 'Selecciona al menos una opción viable.'
    : 'Marca la opción principal recomendada con la estrella.';

  const selectedTechnologies = getCandidateTechnologiesFromDraft(draftValues);
  const selectedTechnologySet = new Set(selectedTechnologies);
  const recommendedTechnology = draftValues.availableTechnology?.trim() ?? EMPTY_VALUE;

  const hasCoverageContext = Boolean(draftValues.coverageResult?.trim());
  const shouldShowCoverageContext =
    draftValues.feasibility === 'VALIDATION_REQUIRED' ||
    draftValues.feasibility === 'NOT_VIABLE' ||
    hasCoverageContext;

  // Coordenadas: primero prop explícita, luego draftValues
  const lat = latitudeProp ?? draftValues.latitude ?? '';
  const lng = longitudeProp ?? draftValues.longitude ?? '';

  // Validación de rango real — lat [-90,90], lng [-180,180]
  const latNum = parseFloat(lat);
  const lngNum = parseFloat(lng);
  const hasCoords =
    lat !== '' &&
    lng !== '' &&
    !isNaN(latNum) &&
    !isNaN(lngNum) &&
    latNum >= -90 &&
    latNum <= 90 &&
    lngNum >= -180 &&
    lngNum <= 180;

  const coordinatesValue =
    lat !== '' || lng !== '' ? `${lat}${lat !== '' ? ', ' : ''}${lng}` : EMPTY_VALUE;

  useEffect(() => {
    let disposed = false;

    const removeMap = () => {
      tileLayerRef.current?.off();
      markerRef.current?.remove();
      mapInstanceRef.current?.remove();
      tileLayerRef.current = null;
      markerRef.current = null;
      mapInstanceRef.current = null;
      mapReadyRef.current = false;
    };

    const mountMap = async () => {
      if (!hasCoords) {
        removeMap();
        setMapState('idle');
        return;
      }

      if (!mapContainerRef.current) {
        return;
      }

      if (!mapInstanceRef.current) {
        setMapState('loading');
      }

      try {
        const L = await import('leaflet');

        if (disposed || !mapContainerRef.current) {
          return;
        }

        // Si el contenedor cambia por re-render condicional, recreamos el mapa para evitar referencias colgantes.
        if (
          mapInstanceRef.current &&
          mapInstanceRef.current.getContainer() !== mapContainerRef.current
        ) {
          removeMap();
        }

        if (!mapInstanceRef.current) {
          const map = L.map(mapContainerRef.current, {
            zoomControl: true,
            attributionControl: false,
          });
          const tileLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 19,
          });

          tileLayer.on('tileloadstart', () => setMapState('loading'));
          tileLayer.on('load', () => setMapState('ready'));
          tileLayer.on('tileerror', () => setMapState('error'));
          tileLayer.addTo(map);
          mapInstanceRef.current = map;
          tileLayerRef.current = tileLayer;
        }

        const targetPosition: [number, number] = [latNum, lngNum];
        if (mapReadyRef.current) {
          mapInstanceRef.current.flyTo(targetPosition, 16, {
            animate: true,
            duration: 0.8,
          });
        } else {
          mapInstanceRef.current.setView(targetPosition, 16);
          mapReadyRef.current = true;
        }

        mapInstanceRef.current.invalidateSize();

        markerRef.current?.remove();
        markerRef.current = L.circleMarker([latNum, lngNum], {
          radius: 6,
          color: 'var(--color-iwana-secondary-700)',
          fillColor: 'var(--color-iwana-secondary-700)',
          fillOpacity: 0.9,
          weight: 2,
        }).addTo(mapInstanceRef.current);
      } catch {
        if (!disposed) {
          setMapState('error');
        }
      }
    };

    void mountMap();

    return () => {
      disposed = true;
    };
  }, [hasCoords, latNum, lngNum, mapAttempt]);

  useEffect(() => {
    if (!hasCoords) {
      return;
    }

    const notifyMapSize = () => {
      mapInstanceRef.current?.invalidateSize();
    };

    const resizeObserver =
      typeof ResizeObserver !== 'undefined' && mapContainerRef.current
        ? new ResizeObserver(() => {
            notifyMapSize();
          })
        : null;

    if (resizeObserver && mapContainerRef.current) {
      resizeObserver.observe(mapContainerRef.current);
    }

    window.addEventListener('resize', notifyMapSize);
    const frameId = window.requestAnimationFrame(() => {
      notifyMapSize();
    });

    return () => {
      window.removeEventListener('resize', notifyMapSize);
      if (resizeObserver) {
        resizeObserver.disconnect();
      }
      window.cancelAnimationFrame(frameId);
    };
  }, [hasCoords]);

  useEffect(() => {
    return () => {
      tileLayerRef.current?.off();
      markerRef.current?.remove();
      mapInstanceRef.current?.remove();
      tileLayerRef.current = null;
      markerRef.current = null;
      mapInstanceRef.current = null;
      mapReadyRef.current = false;
    };
  }, []);

  const retryMap = () => {
    tileLayerRef.current?.off();
    markerRef.current?.remove();
    mapInstanceRef.current?.remove();
    tileLayerRef.current = null;
    markerRef.current = null;
    mapInstanceRef.current = null;
    mapReadyRef.current = false;
    setMapState('loading');
    setMapAttempt((attempt) => attempt + 1);
  };

  const handleCoordinatesChange = (value: string) => {
    const raw = value.trim();

    if (!raw) {
      onChange('latitude', EMPTY_VALUE);
      onChange('longitude', EMPTY_VALUE);
      return;
    }

    const parts = raw.split(',');

    if (parts.length === 1) {
      onChange('latitude', parts[0]?.trim() ?? EMPTY_VALUE);
      onChange('longitude', EMPTY_VALUE);
      return;
    }

    onChange('latitude', parts[0]?.trim() ?? EMPTY_VALUE);
    onChange('longitude', parts.slice(1).join(',').trim());
  };

  return (
    <div className="space-y-6">
      {/* ── Fila 1: 3 selectores horizontales ──────────────────────────── */}
      <div className="grid gap-4 md:grid-cols-3">
        <Select
          id="technical-feasibility"
          label={FIELD_LABELS.feasibility!}
          value={draftValues.feasibility ?? EMPTY_VALUE}
          onChange={(event) => onChange('feasibility', event.target.value)}
          placeholder="Selecciona resultado"
          options={TECHNICAL_VIABILITY_RESULT_OPTIONS.map(({ value, label }) => ({ value, label }))}
        />
        <Select
          id="technical-technicalConfidence"
          label={FIELD_LABELS.technicalConfidence!}
          value={draftValues.technicalConfidence ?? EMPTY_VALUE}
          onChange={(event) => onChange('technicalConfidence', event.target.value)}
          placeholder="Selecciona nivel"
          options={TECHNICAL_CONFIDENCE_OPTIONS.map(({ value, label }) => ({ value, label }))}
          {...fieldState('technicalConfidence', 'Selecciona el nivel de certeza.')}
        />
        <Select
          id="technical-evaluationSource"
          label={FIELD_LABELS.evaluationSource!}
          value={draftValues.evaluationSource ?? EMPTY_VALUE}
          onChange={(event) => onChange('evaluationSource', event.target.value)}
          placeholder="Selecciona fuente"
          options={EVALUATION_SOURCE_OPTIONS.map(({ value, label }) => ({ value, label }))}
          {...fieldState('evaluationSource', 'Selecciona la fuente de evaluación.')}
        />
      </div>

      {/* ── Fila 2: Coordenadas (input único) ──────────────────────────── */}
      <div className="sm:max-w-md">
        <Input
          id="technical-coordinates"
          type="text"
          label="Ubicación técnica (latitud, longitud)"
          helperText="Usa grados decimales separados por coma. Ej.: 4.581430, -74.447581"
          placeholder="Latitud, longitud"
          value={coordinatesValue}
          onChange={(e) => handleCoordinatesChange(e.target.value)}
        />
      </div>

      {/* ── Mapa full-width ──────────────────────────────────────────────── */}
      <div className="flex h-60 flex-col overflow-hidden rounded-2xl border border-line">
        {hasCoords ? (
          <>
            <div
              className="relative min-h-0 flex-1"
              role="region"
              aria-label="Mapa de ubicación técnica"
              aria-busy={mapState === 'loading'}
            >
              <div ref={mapContainerRef} className="absolute inset-0" />
              {mapState === 'loading' && (
                <div className="absolute inset-0 z-10 flex items-center justify-center bg-white/85 p-4 dark:bg-dark-surface-2/90">
                  <SkeletonBlock className="absolute inset-4" />
                  <p
                    className="relative text-sm font-medium text-iwana-primary dark:text-white"
                    role="status"
                  >
                    Cargando el mapa…
                  </p>
                </div>
              )}
              {mapState === 'error' && (
                <div className="absolute inset-0 z-10 flex items-center justify-center bg-white/90 p-4 dark:bg-dark-surface-2/95">
                  <Alert
                    variant="error"
                    className="max-w-sm"
                    icon={<MapPin />}
                    action={
                      <Button type="button" variant="secondary" onClick={retryMap}>
                        Reintentar
                      </Button>
                    }
                  >
                    <AlertTitle>No pudimos cargar el mapa</AlertTitle>
                    <AlertDescription>
                      Intenta nuevamente para consultar la ubicación técnica.
                    </AlertDescription>
                  </Alert>
                </div>
              )}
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
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 bg-iwana-surface-soft dark:bg-dark-surface-2">
            <MapPin
              className="size-7 text-iwana-neutral-600 dark:text-iwana-neutral-400"
              aria-hidden="true"
            />
            <p className="px-4 text-center text-sm font-medium text-iwana-neutral-800 dark:text-iwana-neutral-300">
              {lat !== '' && lng !== '' && !hasCoords
                ? 'La latitud debe estar entre -90 y 90 y la longitud entre -180 y 180.'
                : 'Ingresa latitud y longitud para visualizar la ubicación.'}
            </p>
          </div>
        )}
      </div>

      {/* ── Tecnologías candidatas ───────────────────────────────────────── */}
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-iwana-neutral-800 dark:text-iwana-neutral-300">
              {FIELD_LABELS.candidateTechnologies}
              {isRequired('candidateTechnologies') ? (
                <span aria-hidden="true" className="ml-0.5 text-error-700 dark:text-error-400">
                  *
                </span>
              ) : null}
            </p>
            <p className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
              <span>Selecciona las alternativas viables y marca la opción recomendada con</span>
              <Star
                className="inline-block size-3.5 fill-iwana-secondary-700 text-iwana-secondary-700"
                aria-hidden="true"
              />
              <span className="sr-only">estrella</span>
              <span>.</span>
            </p>
          </div>
          <div className="shrink-0">
            <Badge variant={selectedTechnologies.length > 0 ? 'lime' : 'neutral'} size="md">
              {selectedTechnologies.length}{' '}
              {selectedTechnologies.length === 1 ? 'opción' : 'opciones'}
            </Badge>
          </div>
        </div>

        <fieldset
          className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3"
          aria-invalid={candidatesInvalid || undefined}
          aria-describedby={candidatesInvalid ? 'technical-candidates-error' : undefined}
        >
          <legend className="sr-only">Opciones de conexión técnica</legend>
          {TECHNOLOGY_OPTION_OPTIONS.map((option) => {
            const isChecked = selectedTechnologySet.has(option.value);
            const isRecommended = isChecked && recommendedTechnology === option.value;

            return (
              <div
                key={option.value}
                className={cn(
                  'flex min-h-11 items-center justify-between gap-2 rounded-2xl border bg-white pr-2 dark:bg-dark-surface-3',
                  isChecked ? 'border-iwana-primary dark:border-iwana-primary-300' : 'border-line',
                )}
              >
                <Checkbox
                  id={`technical-option-${option.value}`}
                  name="candidate-technologies"
                  value={option.value}
                  label={option.label}
                  className="min-w-0 flex-1"
                  checked={isChecked}
                  onChange={(event) =>
                    onCandidateTechnologyToggle(option.value, event.target.checked)
                  }
                />

                {isChecked ? (
                  <Button
                    type="button"
                    variant={isRecommended ? 'primary' : 'ghost'}
                    size="icon-sm"
                    aria-label={
                      isRecommended
                        ? `${option.label}: opción principal recomendada`
                        : `Marcar ${option.label} como opción principal recomendada`
                    }
                    aria-pressed={isRecommended}
                    onClick={() => onChange('availableTechnology', option.value)}
                  >
                    <Star className={cn(isRecommended && 'fill-current')} aria-hidden="true" />
                  </Button>
                ) : null}
              </div>
            );
          })}
        </fieldset>
        {candidatesInvalid ? (
          <p
            id="technical-candidates-error"
            className="flex items-center gap-1 text-xs text-error-700 dark:text-error-400"
          >
            <CircleAlert className="size-4 shrink-0" aria-hidden="true" />
            {candidatesError}
          </p>
        ) : null}
      </div>

      {/* ── Contexto de cobertura (condicional) ──────────────────────────── */}
      {shouldShowCoverageContext && (
        <Input
          id="technical-coverageResult"
          label={FIELD_LABELS.coverageResult!}
          value={draftValues.coverageResult ?? EMPTY_VALUE}
          onChange={(event) => onChange('coverageResult', event.target.value)}
          placeholder={FIELD_PLACEHOLDERS.coverageResult}
        />
      )}

      {/* ── Observaciones técnicas ────────────────────────────────────────── */}
      <Textarea
        id="technical-technicalObservations"
        label={FIELD_LABELS.technicalObservations}
        value={draftValues.technicalObservations ?? EMPTY_VALUE}
        onChange={(event) => onChange('technicalObservations', event.target.value)}
        rows={3}
        placeholder={FIELD_PLACEHOLDERS.technicalObservations}
        {...fieldState('technicalObservations', 'Describe la justificación técnica.')}
        {...(draftValues.feasibility === 'VALIDATION_REQUIRED' ||
        draftValues.feasibility === 'NOT_VIABLE'
          ? {
              helperText:
                'Describe brevemente el criterio técnico que justifica el estado seleccionado.',
            }
          : {})}
      />
    </div>
  );
}
