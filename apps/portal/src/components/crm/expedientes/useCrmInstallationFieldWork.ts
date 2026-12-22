'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  resolveCrmInstallationFieldWork,
  type CrmInstallationFieldWork,
  type CrmInstallationFieldWorkAccess,
} from '@/components/scheduling/visit-request-origin-orchestration';
import {
  getCachedExpedienteResource,
  resolveExpedienteCacheScope,
} from './expediente-detail-cache';

const EMPTY_FIELD_WORK: CrmInstallationFieldWork = {
  kind: 'none',
  visitRequestId: null,
  scheduleEventId: null,
  activeEventStatus: null,
  scheduledStartAt: null,
  assignedUserId: null,
  href: null,
};

export function useCrmInstallationFieldWork(
  expedienteId: string | null | undefined,
  enabled = false,
  tenantScope?: string,
  access?: CrmInstallationFieldWorkAccess,
) {
  const [fieldWork, setFieldWork] = useState<CrmInstallationFieldWork>(EMPTY_FIELD_WORK);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Antes de la primera respuesta no se sabe si hay visita: la pantalla no puede decir «sin visita».
  const [isResolved, setIsResolved] = useState(false);
  const canReadEvents = access?.events ?? true;
  const canReadVisitRequests = access?.visitRequests ?? true;
  const mountedRef = useRef(true);
  const requestGenerationRef = useRef(0);
  const requestRef = useRef<Promise<CrmInstallationFieldWork> | null>(null);
  const resolvedTenantScope = tenantScope ?? resolveExpedienteCacheScope();

  useEffect(() => {
    requestGenerationRef.current += 1;
    requestRef.current = null;
    setFieldWork(EMPTY_FIELD_WORK);
    setIsLoading(false);
    setError(null);
    setIsResolved(false);
  }, [expedienteId, resolvedTenantScope]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(
    (force = false): Promise<CrmInstallationFieldWork> => {
      if (!expedienteId) {
        return Promise.resolve(EMPTY_FIELD_WORK);
      }

      if (!force && requestRef.current) {
        return requestRef.current;
      }

      const requestedId = expedienteId;
      const requestedScope = resolvedTenantScope;
      const requestedGeneration = ++requestGenerationRef.current;
      const isCurrentRequest = () =>
        mountedRef.current &&
        requestGenerationRef.current === requestedGeneration &&
        requestedId === expedienteId &&
        requestedScope === resolvedTenantScope;

      setIsLoading(true);
      setError(null);

      let request: Promise<CrmInstallationFieldWork>;
      request = getCachedExpedienteResource(
        requestedScope,
        `field-work:${requestedId}`,
        async () => {
          const result = await resolveCrmInstallationFieldWork(requestedId, {
            events: canReadEvents,
            visitRequests: canReadVisitRequests,
          });
          // Un fallo no se guarda en caché ni pasa por «sin visita».
          if (result.failed) throw new Error('No fue posible consultar la visita.');
          return result;
        },
        force,
      )
        .then((result) => {
          if (isCurrentRequest()) {
            setFieldWork(result);
            setIsResolved(true);
          }
          return result;
        })
        .catch((requestError: unknown) => {
          if (isCurrentRequest()) {
            setFieldWork(EMPTY_FIELD_WORK);
            // Lo ya resuelto deja de valer: durante el reintento no se sabe si hay visita.
            setIsResolved(false);
            setError('No pudimos consultar la visita.');
          }
          throw requestError;
        })
        .finally(() => {
          if (isCurrentRequest()) {
            setIsLoading(false);
          }
        });
      requestRef.current = request;
      void request.then(
        () => {
          if (requestRef.current === request) {
            requestRef.current = null;
          }
        },
        () => {
          if (requestRef.current === request) {
            requestRef.current = null;
          }
        },
      );
      return request;
    },
    [canReadEvents, canReadVisitRequests, expedienteId, resolvedTenantScope],
  );

  useEffect(() => {
    if (!enabled) {
      return;
    }

    // Al entrar en la etapa se consulta de nuevo: la caché puede ser anterior a la visita.
    void load(true).catch(() => undefined);
  }, [enabled, load]);

  return { fieldWork, isLoading, isResolved, error, load };
}
