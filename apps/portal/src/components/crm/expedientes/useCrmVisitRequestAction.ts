'use client';

import { guardLeave } from '@iwana/ui';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { createCrmVisitRequestAndRoute } from '@/components/scheduling/visit-request-origin-orchestration';
import type {
  CrmInstallationFieldWorkAccess,
  VisitRequestNextAction,
} from '@/components/scheduling/visit-request-origin-orchestration';
import { getSafeCrmErrorMessage } from './crm-error-message';
import {
  invalidateExpedienteFieldWorkCache,
  resolveExpedienteCacheScope,
} from './expediente-detail-cache';

export interface CrmVisitRequestContext {
  expedienteId: string;
  tenantScope?: string;
  customerLabel: string;
  municipality?: string | null;
  address?: string | null;
  sector?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  access?: CrmInstallationFieldWorkAccess;
}

export interface CrmVisitRequestSubmitOptions {
  isAdditional?: boolean;
  additionalReason?: string | null;
}

export function useCrmVisitRequestAction() {
  const router = useRouter();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Devuelve el mensaje del fallo, para quien deba decirlo en otro sitio; `null` si no lo hubo. */
  const submit = async (
    context: CrmVisitRequestContext,
    nextAction: VisitRequestNextAction,
    options?: CrmVisitRequestSubmitOptions,
  ): Promise<string | null> => {
    if (isSubmitting) {
      return null;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      const input = {
        expedienteId: context.expedienteId,
        customerLabel: context.customerLabel,
        nextAction,
      } as Parameters<typeof createCrmVisitRequestAndRoute>[0];

      if (context.municipality) {
        input.municipality = context.municipality;
      }
      if (context.address) {
        input.address = context.address;
      }
      if (context.sector) {
        input.sector = context.sector;
      }
      if (context.latitude != null && context.longitude != null) {
        input.latitude = context.latitude;
        input.longitude = context.longitude;
      }
      if (context.access) {
        input.access = context.access;
      }
      if (options?.isAdditional) {
        input.isAdditional = true;
        input.additionalReason = options.additionalReason ?? null;
      }

      const result = await createCrmVisitRequestAndRoute(input);
      invalidateExpedienteFieldWorkCache(
        context.tenantScope ?? resolveExpedienteCacheScope(),
        context.expedienteId,
      );
      guardLeave(() => router.push(result.href));
      return null;
    } catch (submitError) {
      const message = getSafeCrmErrorMessage(
        submitError,
        'No fue posible coordinar la visita de instalación. Intenta de nuevo.',
      );
      setError(message);
      return message;
    } finally {
      setIsSubmitting(false);
    }
  };

  return { error, setError, isSubmitting, submit };
}
