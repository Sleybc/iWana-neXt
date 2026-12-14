// apps/portal/src/components/layout/nav-counters.tsx
'use client';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/components/auth/AuthProvider';
import {
  attentionCounts,
  describeAttention,
  type AttentionCountSources,
} from '@/components/dashboard/dashboard-attention-queue';
import {
  DASHBOARD_ATTENTION_SOURCES,
  composeDashboard,
  type DashboardAttentionId,
} from '@/components/dashboard/dashboard-composition';
import { usePermissions } from '@/components/access-control/permissions-context';
import { assuranceApi, commercialApi, networkApi, wfmApi } from '@/lib/api-client';
import {
  readDashboardSessionCache,
  subscribeDashboardSessionCache,
} from '@/lib/dashboard-session-cache';
import { resolveTenantSlug } from '@/lib/tenant-resolution';
import { navGroups, useNavVisibility } from './portal-nav';

/** Ítem del menú → fila «En riesgo» de la cola del inicio cuyo número muestra (spec 2026-11-30 §2). */
const NAV_ITEMS = navGroups.flatMap((navGroup) => navGroup.items);
const NAV_COUNTERS = (
  [
    ['/dashboard/assurance', 'cases-breached'],
    ['/dashboard/scheduling', 'visits-overdue'],
    ['/dashboard/network/provisioning', 'provisioning-failed'],
    ['/dashboard/commercial', 'offers-at-risk'],
  ] as const
).flatMap(([href, row]) => {
  const item = NAV_ITEMS.find((candidate) => candidate.href === href);
  return item ? [{ item, row }] : [];
});

/** Los mismos resúmenes que lee el inicio; el de aprovisionamiento pide solo la cola de fallidos. */
const LOADERS = {
  assurance: async (slug: string): Promise<AttentionCountSources> => ({
    assurance: { data: await assuranceApi.dashboard.getSummary(slug) },
  }),
  wfm: async (slug: string): Promise<AttentionCountSources> => ({
    wfm: { data: await wfmApi.dashboard.getSummary(slug) },
  }),
  commercial: async (slug: string): Promise<AttentionCountSources> => ({
    commercial: { data: await commercialApi.getDashboardSummary(slug) },
  }),
  provisioning: async (slug: string): Promise<AttentionCountSources> => ({
    provisioning: {
      data: {
        failed: (await networkApi.listProvisioningInbox({ queue: 'FAILED', limit: 1 }, slug)).meta
          .total,
      },
    },
  }),
};
type CounterSource = keyof typeof LOADERS;

const isCounterSource = (id: string): id is CounterSource => id in LOADERS;

/** Igual que `permissions-context` y el TTL del caché del backend. */
const REVALIDATE_MS = 60_000;
const HOME_PATH = '/dashboard';

export interface NavCounter {
  count: number;
  /** El conteo con su significado («3 casos superaron su tiempo de atención»): entra al nombre del ítem. */
  description: string;
}

const NavCountersContext = createContext<Readonly<Record<string, NavCounter>>>({});

/** Contador de cada ítem del menú que tiene pendientes; fuera del proveedor, ninguno. */
export const useNavCounters = () => useContext(NavCountersContext);

/** Forma del snapshot del inicio que el menú adopta: solo estado y dato de cada fuente. */
type DashboardSnapshot = {
  sources: {
    [K in keyof AttentionCountSources]?: NonNullable<AttentionCountSources[K]> & {
      status: string;
      lastSuccessAt: string | null;
    };
  };
};

/**
 * Cifras de pendientes del menú. Pide solo los resúmenes de las filas que el rol tiene en su
 * composición del inicio y cuyo ítem es visible; con error, 403 o carga no hay cifra. En el
 * inicio no pide nada: adopta lo que el inicio ya leyó.
 */
export function NavCountersProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { user } = useAuth();
  const resolveVisibility = useNavVisibility();
  const { hasPermission } = usePermissions();
  const [sources, setSources] = useState<AttentionCountSources>({});
  const loadedAt = useRef<Partial<Record<CounterSource, number>>>({});
  // Las cifras son de una persona en una empresa: con otra sesión no se muestran ni se reutilizan.
  const identity = user ? `${user.tenantId ?? ''}:${user.id}` : '';
  const [sourcesFor, setSourcesFor] = useState(identity);
  if (sourcesFor !== identity) {
    setSourcesFor(identity);
    setSources({});
  }
  const loadedFor = useRef(identity);

  const role = user?.role ?? '';
  const userId = user?.id ?? '';
  // Las filas salen de las claves efectivas, igual que la cola del inicio.
  const rowsAllowed = composeDashboard(hasPermission).attentionIds;
  const eligible = NAV_COUNTERS.filter(
    ({ item, row }) => rowsAllowed.includes(row) && resolveVisibility(item) === 'visible',
  );
  const wantedKey = Array.from(new Set(eligible.map(({ row }) => DASHBOARD_ATTENTION_SOURCES[row])))
    .sort()
    .join(',');
  const onHome = pathname === HOME_PATH;

  useEffect(() => {
    const wanted = wantedKey.split(',').filter(isCounterSource);
    const slug = resolveTenantSlug().slug;
    if (loadedFor.current !== identity) {
      loadedFor.current = identity;
      loadedAt.current = {};
    }
    if (wanted.length === 0 || !slug) return;
    let cancelled = false;

    const adoptDashboardSnapshot = () => {
      const snapshot = readDashboardSessionCache<DashboardSnapshot>({ userId, role, slug });
      if (!snapshot) return;
      for (const source of wanted) {
        const slot = snapshot.sources[source];
        if (!slot || (slot.status !== 'success' && slot.status !== 'updating')) continue;
        const readAt = slot.lastSuccessAt ? Date.parse(slot.lastSuccessAt) : 0;
        if (readAt <= (loadedAt.current[source] ?? 0)) continue;
        loadedAt.current[source] = readAt;
        setSources((previous) => ({ ...previous, [source]: { data: slot.data } }));
      }
    };

    const revalidate = () => {
      for (const source of wanted) {
        if (Date.now() - (loadedAt.current[source] ?? 0) < REVALIDATE_MS) continue;
        loadedAt.current[source] = Date.now();
        LOADERS[source](slug).then(
          (loaded) => {
            if (!cancelled) setSources((previous) => ({ ...previous, ...loaded }));
          },
          () => {
            if (!cancelled) setSources((previous) => ({ ...previous, [source]: { data: null } }));
          },
        );
      }
    };

    adoptDashboardSnapshot();
    const unsubscribe = subscribeDashboardSessionCache(adoptDashboardSnapshot);
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && !onHome) revalidate();
    };
    document.addEventListener('visibilitychange', onVisibility);
    if (!onHome) revalidate();

    return () => {
      cancelled = true;
      unsubscribe();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [wantedKey, onHome, role, userId, identity]);

  const counts = attentionCounts(sources, '');
  const counters: Record<string, NavCounter> = {};
  for (const { item, row } of eligible) {
    const count = counts[row];
    if (count && count > 0) {
      counters[item.href] = {
        count,
        description: describeAttention(row, count),
      };
    }
  }

  return <NavCountersContext.Provider value={counters}>{children}</NavCountersContext.Provider>;
}
