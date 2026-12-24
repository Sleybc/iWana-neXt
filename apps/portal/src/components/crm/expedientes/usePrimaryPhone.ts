'use client';

import { useCallback, useEffect, useState } from 'react';
import { getCountryPhonePrefix, toDialablePhone } from '@iwana/shared';
import { useExpedienteFieldAccess } from '@/components/crm/subscribers/subscriber-field-access';
import type { ExpedienteRecord } from '@/lib/api-client';

export type PrimaryPhone =
  | { status: 'loading' }
  | { status: 'restricted' }
  | { status: 'empty' }
  | { status: 'error'; retry: () => void }
  /** `dialable` es `null` si lo guardado no son dígitos marcables: se muestra sin enlaces. */
  | { status: 'ready'; value: string; dialable: string | null };

/** Teléfono principal del detalle que ya usa «Gestión», con sus mismos permisos (spec §3). */
export function usePrimaryPhone(loadDetail: () => Promise<ExpedienteRecord>): PrimaryPhone {
  const { contact: allowed } = useExpedienteFieldAccess();
  const [state, setState] = useState<PrimaryPhone>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((current) => current + 1), []);

  useEffect(() => {
    if (!allowed) return undefined;
    let cancelled = false;
    setState({ status: 'loading' });
    loadDetail()
      .then((detail) => {
        if (cancelled) return;
        const value = detail.phonePrimary?.trim();
        setState(
          value
            ? {
                status: 'ready',
                value,
                dialable: toDialablePhone(value, getCountryPhonePrefix()),
              }
            : { status: 'empty' },
        );
      })
      .catch(() => {
        if (!cancelled) setState({ status: 'error', retry });
      });
    return () => {
      cancelled = true;
    };
  }, [allowed, attempt, loadDetail, retry]);

  return allowed ? state : { status: 'restricted' };
}
