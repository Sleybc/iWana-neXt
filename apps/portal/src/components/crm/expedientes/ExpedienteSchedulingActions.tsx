'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  CardContent,
  Textarea,
} from '@iwana/ui';
import type {
  CrmInstallationFieldWork,
  VisitRequestNextAction,
} from '@/components/scheduling/visit-request-origin-orchestration';
import { useCrmInstallationFieldWork } from './useCrmInstallationFieldWork';
import { useCrmVisitRequestAction } from './useCrmVisitRequestAction';

function formatFieldWorkDateTime(value: string | null): { date: string; time: string } | null {
  if (!value) {
    return null;
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  return {
    date: parsed.toLocaleDateString('es-CO', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }),
    time: parsed.toLocaleTimeString('es-CO', {
      hour: '2-digit',
      minute: '2-digit',
    }),
  };
}

function buildFieldWorkCopy(fieldWork: CrmInstallationFieldWork): {
  title: string;
  body: string;
  primaryLabel: string;
} | null {
  if (fieldWork.kind === 'none') {
    return null;
  }

  const formatted = formatFieldWorkDateTime(fieldWork.scheduledStartAt);

  if (fieldWork.kind === 'scheduled') {
    return {
      title: 'Visita ya coordinada',
      body: formatted
        ? `La instalación quedó agendada para el ${formatted.date} a las ${formatted.time}.`
        : 'La instalación ya tiene una visita coordinada en la agenda.',
      primaryLabel: 'Ver la visita agendada',
    };
  }

  if (fieldWork.kind === 'in_progress') {
    return {
      title: 'Visita en curso',
      body: formatted
        ? `La instalación está en ejecución desde el ${formatted.date}.`
        : 'La instalación ya está en ejecución en campo.',
      primaryLabel: 'Ver la visita en curso',
    };
  }

  return {
    title: 'Solicitud en bandeja',
    body: 'Ya hay una solicitud de instalación en la bandeja de pendientes.',
    primaryLabel: 'Abrir en pendientes',
  };
}

export function ExpedienteSchedulingActions(props: {
  expedienteId: string;
  tenantScope?: string;
  customerLabel: string;
  municipality?: string | null;
  address?: string | null;
  sector?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}) {
  const router = useRouter();
  const {
    fieldWork,
    isLoading: isFieldWorkLoading,
    error: fieldWorkError,
    load: loadFieldWork,
  } = useCrmInstallationFieldWork(props.expedienteId, false, props.tenantScope);
  const { error, isSubmitting, submit: submitVisitRequest } = useCrmVisitRequestAction();
  const [additionalMode, setAdditionalMode] = useState(false);
  const [additionalReason, setAdditionalReason] = useState('');
  const [additionalValidationError, setAdditionalValidationError] = useState<string | null>(null);
  const [isPreparingFieldWork, setIsPreparingFieldWork] = useState(false);

  const submit = async (
    nextAction: VisitRequestNextAction,
    options?: { isAdditional?: boolean; additionalReason?: string | null },
  ) => {
    if (isPreparingFieldWork || isSubmitting) {
      return;
    }

    setIsPreparingFieldWork(true);
    try {
      if (fieldWork.kind === 'none') {
        try {
          const resolvedFieldWork = await loadFieldWork();
          if (resolvedFieldWork.kind !== 'none') {
            return;
          }
        } catch {
          return;
        }
      }

      await submitVisitRequest(props, nextAction, options);
    } finally {
      setIsPreparingFieldWork(false);
    }
  };

  const copy = buildFieldWorkCopy(fieldWork);
  const combinedError = error ?? fieldWorkError ?? additionalValidationError;
  const errorAlert = combinedError ? (
    <Alert variant="error">
      <AlertTitle>No fue posible coordinar la visita</AlertTitle>
      <AlertDescription>{combinedError}</AlertDescription>
    </Alert>
  ) : null;

  if (isFieldWorkLoading) {
    return (
      <div className="space-y-3" aria-busy="true">
        <p role="status" className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
          Consultando visitas de instalación…
        </p>
      </div>
    );
  }

  if (copy && !additionalMode) {
    return (
      <div className="space-y-3">
        {errorAlert}
        <Card variant="soft" density="compact">
          <CardContent>
            <p className="text-sm font-semibold text-iwana-primary dark:text-white/90">
              {copy.title}
            </p>
            <p className="mt-1 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
              {copy.body}
            </p>
            <div className="mt-3 flex flex-wrap gap-3">
              <Button
                type="button"
                disabled={!fieldWork.href}
                onClick={() => {
                  if (fieldWork.href) {
                    router.push(fieldWork.href);
                  }
                }}
              >
                {copy.primaryLabel}
              </Button>
              <Button type="button" variant="secondary" onClick={() => setAdditionalMode(true)}>
                Coordinar otra visita
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (copy && additionalMode) {
    return (
      <div className="space-y-3">
        {errorAlert}
        <Card variant="soft" density="compact">
          <CardContent>
            <p className="text-sm font-semibold text-iwana-primary dark:text-white/90">
              Coordinar otra visita
            </p>
            <p className="mt-1 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
              Indica el motivo de esta visita adicional. Se creará una solicitud nueva sobre el
              trabajo ya existente.
            </p>
            <Textarea
              id="crm-additional-visit-reason"
              containerClassName="mt-3"
              label="Motivo de la segunda visita"
              value={additionalReason}
              maxLength={200}
              rows={3}
              onChange={(event) => {
                setAdditionalReason(event.target.value);
                setAdditionalValidationError(null);
              }}
              placeholder="Describe por qué se necesita otra visita"
            />
            <div className="mt-3 flex flex-wrap gap-3">
              <Button
                type="button"
                loading={isSubmitting || isPreparingFieldWork}
                onClick={() => {
                  const trimmed = additionalReason.trim();
                  if (!trimmed) {
                    setAdditionalValidationError('Indica el motivo de la visita adicional.');
                    return;
                  }
                  void submit('schedule-now', {
                    isAdditional: true,
                    additionalReason: trimmed,
                  });
                }}
              >
                Agendar de todas formas
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={isSubmitting}
                onClick={() => {
                  setAdditionalMode(false);
                  setAdditionalReason('');
                  setAdditionalValidationError(null);
                }}
              >
                Cancelar
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {errorAlert}
      <div className="flex flex-wrap gap-3">
        <Button type="button" loading={isSubmitting} onClick={() => void submit('schedule-now')}>
          Agendar ahora
        </Button>
        <Button
          type="button"
          variant="secondary"
          loading={isSubmitting || isPreparingFieldWork}
          onClick={() => void submit('send-to-pending')}
        >
          Enviar a pendientes
        </Button>
      </div>
    </div>
  );
}
