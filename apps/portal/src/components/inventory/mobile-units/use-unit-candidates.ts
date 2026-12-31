import { useEffect, useState } from 'react';
import type { MobileUnitCandidatesResponse } from '@iwana/shared';
import { useOptionalAuth } from '@/components/auth/AuthProvider';
import { useSessionUser } from '@/components/auth/use-session-user';
import { inventoryApi } from '@/lib/api-client';
import { useStockQuery } from '../use-stock-query';

/** Personas que pueden integrar o apoyar una unidad. */
export function useUnitCandidates() {
  const auth = useOptionalAuth();
  const [readFailed, setReadFailed] = useState(false);
  const sessionUser = useSessionUser(auth?.user ?? null, readFailed);
  const query = useStockQuery<MobileUnitCandidatesResponse>(
    async () => inventoryApi.mobileUnits.people(),
    sessionUser?.id ?? '',
  );
  useEffect(() => setReadFailed(query.failed), [query.failed]);
  return query;
}
