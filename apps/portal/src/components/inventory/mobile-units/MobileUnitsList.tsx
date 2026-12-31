'use client';

import { Suspense, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import {
  Avatar,
  Button,
  Card,
  CardContent,
  EmptyState,
  ErrorState,
  ListToolbar,
  MetricCard,
  MetricGrid,
  Panel,
  SkeletonBlock,
  TablePager,
  TablePageSizeSelect,
} from '@iwana/ui';
import {
  MOBILE_UNIT_LIST_STATUSES,
  type MobileUnitListResponse,
  type MobileUnitRecord,
} from '@iwana/shared';
import { useOptionalAuth } from '@/components/auth/AuthProvider';
import { useSessionUser } from '@/components/auth/use-session-user';
import { inventoryApi } from '@/lib/api-client';
import { listPageWindow } from '@/lib/list-meta';
import { PORTAL_PAGE_SIZE_OPTIONS } from '@/lib/portal-page-size';
import { useTableQueryState } from '@/lib/use-table-query-state';
import { useStockQuery } from '../use-stock-query';
import { MobileUnitBadges } from './MobileUnitBadges';
import { joinNames, mobileUnitHref, unitBadges } from './mobile-unit-utils';

const UNITS_RESOURCE = { singular: 'unidad', plural: 'unidades' } as const;
const FILTER_KEYS = ['search', 'status'] as const;
const INDICATORS = [
  { key: 'active', status: undefined, label: 'Unidades activas', line: 'Todas las unidades' },
  {
    key: 'withPendingDeliveries',
    status: 'PENDING_DELIVERIES',
    label: 'Por confirmar',
    line: 'Falta alguien',
  },
  {
    key: 'withDifference',
    status: 'WITH_DIFFERENCE',
    label: 'Con diferencia',
    line: 'Por resolver',
  },
  {
    key: 'withOpenHandover',
    status: 'OPEN_HANDOVER',
    label: 'Relevos en curso',
    line: 'Sin cerrar',
  },
] as const;

function Term({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">{label}</dt>
      <dd className="flex min-w-0 flex-wrap items-center gap-2">{children}</dd>
    </>
  );
}

function UnitCard({ unit }: { unit: MobileUnitRecord }) {
  const titleId = `mobile-unit-${unit.id}`;
  const assistants = unit.team?.members.filter(({ role }) => role === 'ASSISTANT') ?? [];
  const away = unit.team?.members.filter((member) => member.away) ?? [];
  const supporters = unit.team?.supporters ?? [];

  return (
    <article aria-labelledby={titleId}>
      <Card className="relative h-full">
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id={titleId} className="font-semibold text-iwana-primary dark:text-white">
              {/* El enlace cubre la tarjeta entera. */}
              <Button
                asChild
                variant="link"
                className="text-left text-base text-iwana-primary dark:text-white after:absolute after:inset-0 after:rounded-2xl"
              >
                <Link href={mobileUnitHref(unit.id)} scroll={false}>
                  {unit.name}
                </Link>
              </Button>
            </h3>
            <MobileUnitBadges badges={unitBadges(unit)} />
          </div>
          <dl className="grid grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-x-3 gap-y-2 text-sm">
            <Term label="Responsable">
              {unit.lead ? (
                <>
                  <Avatar size="sm" name={unit.lead.displayName} />
                  <span className="font-medium">{unit.lead.displayName}</span>
                  {unit.lead.active ? null : <span>(usuario inactivo)</span>}
                </>
              ) : (
                <span>Sin responsable</span>
              )}
            </Term>
            {unit.team ? (
              <Term label="Auxiliares">
                {assistants.length > 0
                  ? joinNames(assistants.map(({ displayName }) => displayName))
                  : 'Sin auxiliares'}
              </Term>
            ) : null}
            <Term label="Vehículo">
              {unit.vehicle ? (
                <>
                  {unit.vehicle.itemName}
                  <span className="font-mono">{unit.vehicle.serialNumber}</span>
                </>
              ) : (
                'Sin vehículo asignado'
              )}
            </Term>
            {supporters.length > 0 ? (
              <Term label="De apoyo">
                {joinNames(supporters.map(({ displayName }) => displayName))}
              </Term>
            ) : null}
            {away.length > 0 ? (
              <Term label="Fuera">{joinNames(away.map(({ displayName }) => displayName))}</Term>
            ) : null}
          </dl>
          <dl className="grid grid-cols-3 gap-2 rounded-xl bg-iwana-surface-soft px-3.5 py-2.5 dark:bg-dark-surface-3">
            {(
              [
                ['Equipos', unit.counts.equipment],
                ['Materiales', unit.counts.materials],
                ['Herramientas', unit.counts.tools],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="flex flex-col-reverse">
                <dt className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                  {label}
                </dt>
                <dd className="text-xl font-bold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>
    </article>
  );
}

export interface MobileUnitsListProps {
  canManage: boolean;
  onCreate: () => void;
}

function MobileUnitsListInner({ canManage, onCreate }: MobileUnitsListProps) {
  const { page, pageSize, filters, setPage, setPageSize, setFilters } = useTableQueryState({
    namespace: 'units',
    filterKeys: FILTER_KEYS,
  });
  const search = filters.search ?? '';
  // Un valor de la URL que no existe no filtra.
  const status = MOBILE_UNIT_LIST_STATUSES.find((value) => value === filters.status);
  const auth = useOptionalAuth();
  const [readFailed, setReadFailed] = useState(false);
  const sessionUser = useSessionUser(auth?.user ?? null, readFailed);
  const units = useStockQuery<MobileUnitListResponse>(
    async () =>
      inventoryApi.mobileUnits.list({
        page,
        limit: pageSize,
        ...(search ? { search } : {}),
        ...(status ? { status } : {}),
      }),
    `${page}|${pageSize}|${search}|${status ?? ''}|${canManage}|${sessionUser?.id ?? ''}`,
  );
  useEffect(() => setReadFailed(units.failed), [units.failed]);

  const data = units.data;
  const rows = data?.data ?? [];
  const total = data?.meta.total ?? 0;
  const { from, to } = listPageWindow({ page, limit: pageSize, total });

  return (
    <div className="space-y-4">
      <MetricGrid aria-label="Resumen de unidades móviles">
        {INDICATORS.map((indicator) => (
          <MetricCard
            key={indicator.key}
            size="kpi"
            state={units.loading && !data ? 'loading' : 'idle'}
            label={indicator.label}
            value={data ? data.indicators[indicator.key] : null}
            description={data ? indicator.line : 'No se pudo cargar'}
            interactive
            isActive={indicator.status !== undefined && status === indicator.status}
            onActivate={() =>
              setFilters({
                search,
                status:
                  indicator.status && status !== indicator.status ? indicator.status : undefined,
              })
            }
          />
        ))}
      </MetricGrid>

      <Panel
        title="Unidades móviles"
        description="Quién anda en cada vehículo y qué tiene a su cargo."
        actions={
          canManage ? (
            <Button type="button" onClick={onCreate}>
              Crear unidad
            </Button>
          ) : undefined
        }
      >
        <div className="space-y-4">
          <ListToolbar
            search={{
              value: search,
              onSearchChange: (value) => setFilters({ search: value, status }),
              label: 'Buscar unidad',
              placeholder: 'Unidad, persona o placa',
              maxLength: 160,
            }}
          />
          <p className="sr-only" aria-live="polite">
            {units.loading
              ? 'Cargando unidades…'
              : data
                ? `${total} ${total === 1 ? 'unidad' : 'unidades'}`
                : ''}
          </p>
          {units.failed ? (
            <ErrorState
              message="No pudimos cargar las unidades móviles."
              retryLabel="Reintentar"
              onRetry={units.reload}
            />
          ) : !data ? (
            <div className="grid gap-4 md:grid-cols-2" aria-busy="true">
              <SkeletonBlock className="h-64" />
              <SkeletonBlock className="h-64" />
            </div>
          ) : rows.length === 0 ? (
            search || status ? (
              <EmptyState
                variant="block"
                title={
                  status ? 'Ninguna unidad con este filtro' : 'Sin resultados con esta búsqueda'
                }
                message={
                  status
                    ? 'Quita el filtro para ver las demás unidades.'
                    : 'Cambia la búsqueda para ver más unidades.'
                }
                action={
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setFilters({ search: '', status: undefined })}
                  >
                    {status ? 'Limpiar filtros' : 'Limpiar búsqueda'}
                  </Button>
                }
              />
            ) : total > 0 ? (
              <EmptyState
                variant="block"
                title="Esa página ya no existe"
                message="Vuelve a la primera página para ver las unidades."
                action={
                  <Button type="button" variant="secondary" onClick={() => setPage(1)}>
                    Ir a la primera página
                  </Button>
                }
              />
            ) : (
              <EmptyState
                variant="block"
                title="Aún no hay unidades móviles"
                message={
                  canManage
                    ? 'Crea la primera para entregar material a quien anda en cada vehículo.'
                    : 'Aparecerán aquí cuando Compras y almacén las cree.'
                }
              />
            )
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {rows.map((unit) => (
                <UnitCard key={unit.id} unit={unit} />
              ))}
            </div>
          )}
          {data && total > Math.min(...PORTAL_PAGE_SIZE_OPTIONS) ? (
            <TablePager
              page={page}
              pageCount={Math.max(1, data.meta.totalPages ?? 1)}
              onPageChange={setPage}
              from={from}
              to={to}
              total={total}
              resource={UNITS_RESOURCE}
              loading={units.loading}
              pageSizeControl={<TablePageSizeSelect value={pageSize} onChange={setPageSize} />}
            />
          ) : null}
        </div>
      </Panel>
    </div>
  );
}

export function MobileUnitsList(props: MobileUnitsListProps) {
  return (
    <Suspense fallback={<SkeletonBlock className="h-64" />}>
      <MobileUnitsListInner {...props} />
    </Suspense>
  );
}
