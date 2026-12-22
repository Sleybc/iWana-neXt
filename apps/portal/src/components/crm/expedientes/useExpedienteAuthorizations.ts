'use client';

import { useCallback, useEffect, useState } from 'react';
import type { DataAuthorizationView } from '@iwana/shared';
import { ApiError, crmApi, subscribersApi, type ConsentRecordItem } from '@/lib/api-client';

export type AuthorizationPurpose =
  | 'DATA_TREATMENT'
  | 'COMMERCIAL_CONTACT'
  | 'OPERATIONAL_CONTACT'
  | 'CONTRACTUAL';

export interface AuthorizationItem {
  purpose: AuthorizationPurpose;
  label: string;
  status: 'valid' | 'revoked' | 'missing';
  statusLabel: string;
}

export interface Authorizations {
  state: 'loading' | 'error' | 'restricted' | 'ready';
  items: AuthorizationItem[];
  /** Registros de la oportunidad (sin suscriptor) o del suscriptor, para el panel. */
  consents: ConsentRecordItem[];
  subscriberAuthorizations: DataAuthorizationView[];
  reload: () => Promise<void>;
}

const EXPEDIENTE_PURPOSES = [
  { purpose: 'DATA_TREATMENT', legacy: 'TRATAMIENTO_DATOS', label: 'Tratamiento de datos' },
  { purpose: 'COMMERCIAL_CONTACT', legacy: 'CONTACTO_COMERCIAL', label: 'Contacto comercial' },
  { purpose: 'OPERATIONAL_CONTACT', legacy: 'CONTACTO_OPERATIVO', label: 'Contacto operativo' },
] as const;

export const SUBSCRIBER_CONSENT_PURPOSES = [
  { key: 'TRATAMIENTO_CONTRACTUAL', purpose: 'CONTRACTUAL', label: 'Tratamiento contractual' },
  { key: 'CONTACTO_COMERCIAL', purpose: 'COMMERCIAL_CONTACT', label: 'Contacto comercial' },
] as const;

/** La API devuelve primero el registro más reciente de cada finalidad. */
export function findExpedienteConsent(
  consents: ConsentRecordItem[],
  purpose: string,
): ConsentRecordItem | undefined {
  const legacy = EXPEDIENTE_PURPOSES.find((item) => item.purpose === purpose)?.legacy;
  return consents.find((item) => item.consentType === purpose || item.consentType === legacy);
}

function expedienteItems(consents: ConsentRecordItem[]): AuthorizationItem[] {
  return EXPEDIENTE_PURPOSES.map(({ purpose, label }) => {
    const current = findExpedienteConsent(consents, purpose)?.status;
    const base = { purpose, label };
    if (current === 'ACCEPTED' || current === 'ACEPTADO') {
      return { ...base, status: 'valid', statusLabel: 'Vigente' };
    }
    if (current === 'REVOKED' || current === 'REVOCADO') {
      return { ...base, status: 'revoked', statusLabel: 'Revocada' };
    }
    if (current === 'REJECTED' || current === 'RECHAZADO') {
      return { ...base, status: 'missing', statusLabel: 'Rechazada' };
    }
    return { ...base, status: 'missing', statusLabel: current ? 'Pendiente' : 'Sin registrar' };
  });
}

function subscriberItems(authorizations: DataAuthorizationView[]): AuthorizationItem[] {
  return SUBSCRIBER_CONSENT_PURPOSES.map(({ key, purpose, label }) => {
    const current = authorizations.find((item) => item.purpose === key);
    const base = { purpose, label };
    if (current?.kind === 'REVOCATION') {
      return { ...base, status: 'revoked', statusLabel: 'Retirada' };
    }
    if (current?.granted) {
      const statusLabel =
        current.kind === 'LEGACY_IMPORT' ? 'Autorización importada' : 'Autorización vigente';
      return { ...base, status: 'valid', statusLabel };
    }
    return {
      ...base,
      status: 'missing',
      statusLabel: current ? 'No autorizada' : 'Sin registro',
    };
  });
}

type Loaded =
  | { key: string; state: 'error' | 'restricted' }
  | { key: string; state: 'ready'; consents: ConsentRecordItem[]; views: DataAuthorizationView[] };

/**
 * Las consultas de autorizaciones de la ficha, una sola vez: las comparten «Datos del caso»,
 * «Pendientes» y el panel lateral.
 */
export function useExpedienteAuthorizations({
  expedienteId,
  subscriberId,
  canReadSubscriberAuthorizations,
  enabled = true,
}: {
  expedienteId: string;
  subscriberId?: string | null | undefined;
  canReadSubscriberAuthorizations: boolean;
  enabled?: boolean;
}): Authorizations {
  const restricted = Boolean(subscriberId) && !canReadSubscriberAuthorizations;
  const key = subscriberId ? `subscriber:${subscriberId}` : `expediente:${expedienteId}`;
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  const reload = useCallback(async () => {
    if (!enabled || restricted) return;
    try {
      if (subscriberId) {
        const data = await subscribersApi.get360(subscriberId);
        const hidden =
          data.privacyDetailsRestricted ||
          data.subscriber.privacyRestricted ||
          data.subscriber.anonymizedAt;
        setLoaded(
          hidden
            ? { key, state: 'restricted' }
            : { key, state: 'ready', consents: [], views: data.habeasData },
        );
        return;
      }
      const response = await crmApi.listConsents(expedienteId);
      setLoaded({ key, state: 'ready', consents: response.data, views: [] });
    } catch (failure) {
      setLoaded({
        key,
        state: failure instanceof ApiError && failure.status === 403 ? 'restricted' : 'error',
      });
    }
  }, [enabled, expedienteId, key, restricted, subscriberId]);

  useEffect(() => {
    setLoaded(null);
    void reload();
  }, [reload]);

  const current = loaded?.key === key ? loaded : null;
  const ready = current?.state === 'ready' ? current : null;
  const state = restricted ? 'restricted' : (current?.state ?? 'loading');

  return {
    state,
    items: ready
      ? subscriberId
        ? subscriberItems(ready.views)
        : expedienteItems(ready.consents)
      : [],
    consents: ready?.consents ?? [],
    subscriberAuthorizations: ready?.views ?? [],
    reload,
  };
}
