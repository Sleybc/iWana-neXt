'use client';

import { useEffect, useState } from 'react';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  FormStatus,
  Input,
  Select,
  Timeline,
  type TimelineItem,
} from '@iwana/ui';
import { MapPin } from 'lucide-react';
import { crmApi, type CoverageCheckRecord, type CreateCoverageCheckDto } from '@/lib/api-client';
import { getSafeCrmErrorMessage } from './crm-error-message';

const RESULT_OPTIONS = [
  { value: 'VIABLE', label: 'Viable' },
  { value: 'CONDITIONAL', label: 'Condicional' },
  { value: 'NOT_VISIBLE', label: 'Sin cobertura' },
];

function getResultLabel(result: string) {
  switch (result) {
    case 'VIABLE':
    case 'VIABLE_COMERCIALMENTE':
      return 'Viable';
    case 'CONDITIONAL':
    case 'CONDICIONAL':
      return 'Condicional';
    case 'NOT_VISIBLE':
    case 'NOT_VIABLE':
    case 'SIN_COBERTURA':
      return 'Sin cobertura';
    default:
      return result;
  }
}

interface CoverageChecksPanelProps {
  expedienteId: string;
}

export function CoverageChecksPanel({ expedienteId }: CoverageChecksPanelProps) {
  const [checks, setChecks] = useState<CoverageCheckRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [formData, setFormData] = useState<CreateCoverageCheckDto>({
    latitude: undefined,
    longitude: undefined,
    addressUsed: '',
    result: 'VIABLE',
    technologyAvailable: undefined,
    distanceM: undefined,
  });

  useEffect(() => {
    void loadChecks();
  }, [expedienteId]);

  const loadChecks = async () => {
    try {
      setLoading(true);
      setError(null);
      const response = await crmApi.listCoverageChecks(expedienteId);
      setChecks(response.data);
    } catch {
      setError('No fue posible cargar las verificaciones de cobertura.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async () => {
    try {
      setSubmitting(true);
      setError(null);
      await crmApi.createCoverageCheck(expedienteId, formData);
      await loadChecks();
      setShowForm(false);
      setFormData({
        latitude: undefined,
        longitude: undefined,
        addressUsed: '',
        result: 'VIABLE',
        technologyAvailable: undefined,
        distanceM: undefined,
      });
    } catch (err) {
      setError(getSafeCrmErrorMessage(err, 'No fue posible registrar la verificación.'));
    } finally {
      setSubmitting(false);
    }
  };

  const items: TimelineItem[] = checks.map((check) => ({
    id: check.id,
    title: getResultLabel(check.result),
    at: check.checkedAt,
    detail: (
      <div className="space-y-1">
        {check.technologyAvailable && <p>{check.technologyAvailable}</p>}
        {check.addressUsed && <p>{check.addressUsed}</p>}
        <p className="flex flex-wrap gap-x-4 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
          {check.latitude && check.longitude && (
            <span>
              Coordenadas: {check.latitude.toFixed(5)}, {check.longitude.toFixed(5)}
            </span>
          )}
          {check.distanceM && <span>Distancia: {check.distanceM}m</span>}
        </p>
      </div>
    ),
  }));

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-lg font-semibold text-iwana-primary dark:text-white/90">
            Verificaciones de cobertura
          </h3>
          <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
            Historial de validaciones técnicas de viabilidad
          </p>
        </div>
        <Button type="button" size="sm" onClick={() => setShowForm(!showForm)}>
          <MapPin aria-hidden="true" />
          {showForm ? 'Cancelar' : 'Nueva verificación'}
        </Button>
      </div>

      {showForm && (
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Nueva verificación de cobertura</CardTitle>
              <CardDescription>Factibilidad técnica</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 md:grid-cols-2">
              <Input
                id="addressUsed"
                label="Dirección verificada"
                value={formData.addressUsed}
                onChange={(e) => setFormData({ ...formData, addressUsed: e.target.value })}
                placeholder="Dirección utilizada para la consulta"
                required
              />
              <Select
                id="result"
                label="Resultado"
                value={formData.result}
                onChange={(e) => setFormData({ ...formData, result: e.target.value })}
                options={RESULT_OPTIONS}
              />
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <Input
                id="latitude"
                type="number"
                label="Latitud"
                value={formData.latitude ?? ''}
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    latitude: e.target.value ? Number(e.target.value) : undefined,
                  })
                }
                placeholder="4.7110"
                step="0.0000001"
              />
              <Input
                id="longitude"
                type="number"
                label="Longitud"
                value={formData.longitude ?? ''}
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    longitude: e.target.value ? Number(e.target.value) : undefined,
                  })
                }
                placeholder="-74.0721"
                step="0.0000001"
              />
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <Input
                id="technologyAvailable"
                label="Tecnología disponible"
                value={formData.technologyAvailable ?? ''}
                onChange={(e) =>
                  setFormData({ ...formData, technologyAvailable: e.target.value || undefined })
                }
                placeholder="Fibra, cable, inalámbrica"
              />
              <Input
                id="distanceM"
                type="number"
                label="Distancia (metros)"
                value={formData.distanceM ?? ''}
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    distanceM: e.target.value ? Number(e.target.value) : undefined,
                  })
                }
                placeholder="Distancia desde el nodo"
              />
            </div>
            <FormStatus status={error ? 'error' : 'idle'} message={error ?? undefined} />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setShowForm(false)}>
                Cancelar
              </Button>
              <Button
                type="button"
                onClick={handleSubmit}
                loading={submitting}
                disabled={!formData.addressUsed || !formData.result}
              >
                Registrar
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Timeline
        label="Verificaciones de cobertura"
        items={items}
        busy={loading}
        empty={
          <EmptyState
            variant="embedded"
            icon={<MapPin />}
            message="No hay verificaciones de cobertura registradas."
          />
        }
      />
    </div>
  );
}
