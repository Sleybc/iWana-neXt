'use client';

import { useEffect, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  FormStatus,
  Input,
  Select,
  Textarea,
  Timeline,
  type TimelineItem,
} from '@iwana/ui';
import { Phone, PhoneOutgoing } from 'lucide-react';
import { crmApi, type ContactAttemptRecord, type CreateContactAttemptDto } from '@/lib/api-client';
import { getContactResultBadgeVariant, getContactChannelBadgeVariant } from './expediente-ui';
import { getSafeCrmErrorMessage } from './crm-error-message';

const CHANNEL_OPTIONS = [
  { value: 'TELEFONO', label: 'Teléfono' },
  { value: 'WHATSAPP', label: 'WhatsApp' },
  { value: 'EMAIL', label: 'Email' },
  { value: 'PRESENCIAL', label: 'Presencial' },
  { value: 'SMS', label: 'SMS' },
  { value: 'OTRO', label: 'Otro' },
];

const RESULT_OPTIONS = [
  { value: 'EXITOSO', label: 'Exitoso' },
  { value: 'NO_CONTESTA', label: 'No contesta' },
  { value: 'BUZON', label: 'Buzón de voz' },
  { value: 'OCUPADO', label: 'Ocupado' },
  { value: 'NUMERO_INVALIDO', label: 'Número inválido' },
  { value: 'RECHAZADO', label: 'Rechazado' },
  { value: 'REPROGRAMADO', label: 'Reprogramado' },
];

const optionLabel = (options: { value: string; label: string }[], value: string) =>
  options.find((option) => option.value === value)?.label ?? value;

interface ContactAttemptsPanelProps {
  expedienteId: string;
}

export function ContactAttemptsPanel({ expedienteId }: ContactAttemptsPanelProps) {
  const [attempts, setAttempts] = useState<ContactAttemptRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const [formData, setFormData] = useState<CreateContactAttemptDto>({
    channel: 'TELEFONO',
    result: 'EXITOSO',
    durationMinutes: undefined,
    notes: undefined,
  });

  useEffect(() => {
    void loadAttempts();
  }, [expedienteId]);

  const loadAttempts = async () => {
    try {
      setLoading(true);
      setError(null);
      setSuccessMessage(null);
      const response = await crmApi.listContactAttempts(expedienteId);
      setAttempts(response.data);
    } catch {
      setError('No fue posible cargar los intentos de contacto.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async () => {
    try {
      setSubmitting(true);
      setError(null);
      setSuccessMessage(null);
      await crmApi.createContactAttempt(expedienteId, formData);
      await loadAttempts();
      setShowForm(false);
      setSuccessMessage('Intento de contacto registrado correctamente.');
      setFormData({
        channel: 'TELEFONO',
        result: 'EXITOSO',
        durationMinutes: undefined,
        notes: undefined,
      });
      setTimeout(() => setSuccessMessage(null), 4000);
    } catch (err) {
      setError(getSafeCrmErrorMessage(err, 'No fue posible registrar el intento.'));
      setSubmitting(false);
    }
  };

  const items: TimelineItem[] = attempts.map((attempt) => ({
    id: attempt.id,
    title: optionLabel(CHANNEL_OPTIONS, attempt.channel),
    at: attempt.attemptedAt,
    detail: (
      <div className="space-y-1">
        <Badge variant={getContactResultBadgeVariant(attempt.result)}>
          {optionLabel(RESULT_OPTIONS, attempt.result)}
        </Badge>
        {attempt.durationMinutes && (
          <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
            Duración: {attempt.durationMinutes} min
          </p>
        )}
        {attempt.notes && <p>{attempt.notes}</p>}
      </div>
    ),
  }));

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-lg font-semibold text-iwana-primary dark:text-white/90">
            Intentos de contacto
          </h3>
          <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
            Registro de comunicaciones con el prospecto
          </p>
        </div>
        <Button type="button" size="sm" onClick={() => setShowForm(!showForm)}>
          <PhoneOutgoing aria-hidden="true" />
          {showForm ? 'Cancelar' : 'Registrar intento'}
        </Button>
      </div>

      <FormStatus
        status={error ? 'error' : successMessage ? 'success' : 'idle'}
        message={error ?? successMessage ?? undefined}
      />

      {showForm && (
        <Card>
          <CardHeader>
            <CardTitle>Nuevo intento de contacto</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 md:grid-cols-2">
              <Select
                id="channel"
                label="Canal"
                value={formData.channel}
                onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                  setFormData({ ...formData, channel: e.target.value })
                }
                options={CHANNEL_OPTIONS}
              />
              <Select
                id="result"
                label="Resultado"
                value={formData.result}
                onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                  setFormData({ ...formData, result: e.target.value })
                }
                options={RESULT_OPTIONS}
              />
            </div>
            <Input
              id="duration"
              type="number"
              label="Duración (minutos)"
              value={formData.durationMinutes ?? ''}
              onChange={(e) =>
                setFormData({
                  ...formData,
                  durationMinutes: e.target.value ? Number(e.target.value) : undefined,
                })
              }
              placeholder="Duración de la llamada"
            />
            <Textarea
              id="notes"
              label="Notas"
              value={formData.notes ?? ''}
              onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) =>
                setFormData({ ...formData, notes: e.target.value || undefined })
              }
              placeholder="Observaciones del contacto..."
              rows={3}
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setShowForm(false)}>
                Cancelar
              </Button>
              <Button
                type="button"
                onClick={handleSubmit}
                loading={submitting}
                disabled={!formData.channel || !formData.result}
              >
                Registrar contacto
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Timeline
        label="Intentos de contacto"
        items={items}
        busy={loading}
        empty={
          <EmptyState
            variant="embedded"
            icon={<Phone />}
            message="No hay intentos de contacto registrados."
          />
        }
      />
    </div>
  );
}
