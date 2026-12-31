'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Alert,
  AlertDescription,
  Avatar,
  Badge,
  buttonVariants,
  Card,
  CardContent,
  EmptyState,
  ErrorState,
  SegmentedControl,
  SkeletonBlock,
} from '@iwana/ui';
import { AccessPermissionKey } from '@iwana/shared';
import type { MyUnit as MyUnitRecord, MyUnitConfirmation, MyUnitPlace } from '@iwana/shared';
import { usePermissions } from '@/components/access-control/permissions-context';
import { useOptionalAuth } from '@/components/auth/AuthProvider';
import { useSessionUser } from '@/components/auth/use-session-user';
import { usePortalConfirmation } from '@/components/shared/use-portal-confirmation';
import { inventoryApi } from '@/lib/api-client';
import { formatDateOnlyEsCo } from '@/lib/format-date';
import { useStockQuery } from '../use-stock-query';
import { MobileUnitContents } from './MobileUnitContents';
import { CONFIRM_LABEL, confirmationTitle, MyUnitConfirmationCard } from './MyUnitConfirmationCard';
import { MyUnitReportDialog } from './MyUnitReportDialog';
import {
  entryText,
  formatUnitDay,
  LIST,
  mobileUnitErrorMessage,
  MOBILE_UNITS_MANAGE,
  MUTED,
  ROLE_LABELS,
  TITLE,
} from './mobile-unit-utils';

const isOpen = ({ status }: MyUnitConfirmation) =>
  status === 'PENDING' || status === 'ON_RETURN' || status === 'DIFFERENCE';

function placeHeading(place: MyUnitPlace, places: MyUnitPlace[]): string {
  if (places.length === 1) return place.unit.name;
  return place.relation === 'SUPPORT'
    ? `Por la que apoyas · ${place.unit.name}`
    : `Tu cuadrilla · ${place.unit.name}`;
}

function PlaceSection({
  place,
  places,
  children,
}: {
  place: MyUnitPlace;
  places: MyUnitPlace[];
  children: React.ReactNode;
}) {
  return (
    <section aria-label={placeHeading(place, places)} className="space-y-3">
      <h2 className="text-base font-semibold text-iwana-primary dark:text-white">
        {placeHeading(place, places)}
      </h2>
      {place.away ? (
        <Alert variant="info" live="off">
          <AlertDescription>Estás fuera temporalmente de tu cuadrilla.</AlertDescription>
        </Alert>
      ) : null}
      {children}
    </section>
  );
}

function Stock({ place }: { place: MyUnitPlace }) {
  const vehicle = place.contents.find((line) => line.isVehicle);
  return (
    <Card>
      <CardContent className="space-y-4">
        {vehicle ? (
          <p className="text-base">
            <span className="font-medium">{vehicle.itemName}</span> · placa{' '}
            <span className="font-mono">{vehicle.serialNumber}</span>
          </p>
        ) : null}
        <MobileUnitContents lines={place.contents} />
        {place.entriesWithoutDelivery.length > 0 ? (
          <section aria-label="Sin entrega confirmada">
            <h3 className="portal-eyebrow">Sin entrega confirmada</h3>
            <p className={`text-sm ${MUTED}`}>Llegó a la unidad sin pedir confirmación.</p>
            <ul className={LIST}>
              {place.entriesWithoutDelivery.map((entry) => (
                <li key={entry.movementId} className="py-2 text-sm">
                  {formatUnitDay(entry.enteredAt)}: {entry.lines.map(entryText).join(' · ')}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </CardContent>
    </Card>
  );
}

function Team({ place }: { place: MyUnitPlace }) {
  const rows = [
    ...place.team.members.map((member) => ({
      id: member.userId,
      name: member.displayName,
      detail: ROLE_LABELS[member.role],
      away: member.away?.expectedReturnOn,
      support: false,
    })),
    ...place.team.supporters.map((supporter) => ({
      id: supporter.userId,
      name: supporter.displayName,
      detail: `Apoya hasta el ${formatDateOnlyEsCo(supporter.expectedReturnOn)}`,
      away: undefined,
      support: true,
    })),
  ];
  return (
    <Card>
      <CardContent>
        <ul className={LIST}>
          {rows.map((row) => (
            <li key={row.id} className="flex items-center gap-3 py-3">
              <Avatar size="sm" name={row.name} />
              <span className="min-w-0 flex-1">
                <span className="block text-base font-medium">{row.name}</span>
                <span className={`block text-sm ${MUTED}`}>
                  {row.detail}
                  {row.away
                    ? ` · fuera temporalmente hasta el ${formatDateOnlyEsCo(row.away)}`
                    : ''}
                </span>
              </span>
              {row.support ? <Badge variant="lime">Apoyo</Badge> : null}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

export function MyUnit() {
  const auth = useOptionalAuth();
  const { hasPermission } = usePermissions();
  // Sin lectura de inventario, el enlace a la gestión llevaría a una sección restringida.
  const canManageUnits =
    hasPermission(MOBILE_UNITS_MANAGE) && hasPermission(AccessPermissionKey.INVENTORY_STOCK_READ);
  const [readFailed, setReadFailed] = useState(false);
  const sessionUser = useSessionUser(auth?.user ?? null, readFailed);
  const userId = sessionUser?.id ?? '';
  const query = useStockQuery<MyUnitRecord>(async () => inventoryApi.myUnit.get(), userId);
  useEffect(() => setReadFailed(query.failed), [query.failed]);

  const [tab, setTab] = useState<'pending' | 'stock' | 'team'>('pending');
  const [reporting, setReporting] = useState<MyUnitConfirmation | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { confirm, confirmation: dialog } = usePortalConfirmation();
  const feedbackRef = useRef<HTMLDivElement>(null);
  // La tarjeta pierde sus botones al confirmar o reportar: el foco va al resultado. Se difiere para
  // quedar después de la devolución de foco del diálogo.
  useEffect(() => {
    if (!notice && !error) return;
    const timer = setTimeout(() => feedbackRef.current?.focus());
    return () => clearTimeout(timer);
  }, [notice, error]);

  const header = (subtitle?: string) => (
    <div>
      <h1 className={TITLE}>Mi unidad</h1>
      {subtitle ? <p className={`text-base ${MUTED}`}>{subtitle}</p> : null}
    </div>
  );

  if (!query.data) {
    return (
      <div className="mx-auto max-w-xl space-y-4">
        {header()}
        {query.failed ? (
          <ErrorState
            message="No pudimos cargar tu unidad."
            retryLabel="Reintentar"
            onRetry={query.reload}
          />
        ) : (
          <div className="space-y-4" aria-busy="true">
            <p role="status" className="sr-only">
              Cargando tu unidad
            </p>
            <SkeletonBlock className="h-16" />
            <SkeletonBlock className="h-64" />
          </div>
        )}
      </div>
    );
  }

  const { places, confirmations } = query.data;
  const pending = confirmations.filter(isOpen);
  const recent = confirmations.filter((item) => !isOpen(item));
  const relationOf = (unitId: string) => places.find((place) => place.unit.id === unitId)?.relation;
  const alone = places.every(
    (place) => place.team.members.length + place.team.supporters.length <= 1,
  );

  async function handleConfirm(item: MyUnitConfirmation) {
    setNotice(null);
    setError(null);
    const list = item.lines.map(entryText).join(', ');
    const accepted = await confirm({
      title: `¿${CONFIRM_LABEL[item.subject]}?`,
      description: `${confirmationTitle(item, userId)}: ${list || 'sin elementos'}. Desde ahora respondes por esto${alone ? '' : ' junto con tu equipo'}.`,
      confirmLabel: item.subject === 'DELIVERY' ? 'Sí, la recibimos' : 'Sí, confirmar',
      confirmVariant: 'primary',
    });
    if (!accepted) return;
    setBusyId(item.id);
    try {
      await inventoryApi.myUnit.confirm(item.id, item.version ?? undefined);
      setNotice('Confirmación registrada.');
      query.reload();
    } catch (confirmError) {
      setError(mobileUnitErrorMessage(confirmError, 'No fue posible confirmar.'));
      query.reload();
    } finally {
      setBusyId(null);
    }
  }

  const empty = places.length === 0 && pending.length === 0;

  return (
    <div className="mx-auto max-w-xl space-y-4">
      {dialog}
      {header(
        places.length > 0
          ? places
              .map(
                (place) => `${place.relation === 'SUPPORT' ? 'Apoyas a ' : ''}${place.unit.name}`,
              )
              .join(' · ')
          : undefined,
      )}
      <div ref={feedbackRef} tabIndex={-1} className={notice || error ? 'space-y-4' : 'sr-only'}>
        {/* La región del aviso existe antes que su texto para que se anuncie. */}
        <div role="status">
          {notice ? (
            <Alert variant="success" live="off">
              <AlertDescription>{notice}</AlertDescription>
            </Alert>
          ) : null}
        </div>
        {error ? (
          <Alert variant="error">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
      </div>

      {empty ? (
        <EmptyState
          variant="block"
          title="Aún no estás en una unidad"
          message={
            canManageUnits
              ? 'Esta pantalla es para quienes integran una unidad. Para crearlas o administrarlas, ve a Unidades móviles.'
              : 'Cuando Compras y almacén te agregue, aquí verás lo que tienes a cargo.'
          }
          action={
            canManageUnits ? (
              <Link
                href="/dashboard/inventory?tab=mobile-units"
                className={buttonVariants({ variant: 'primary' })}
              >
                Ir a Unidades móviles
              </Link>
            ) : undefined
          }
        />
      ) : (
        <>
          {places.length > 0 ? (
            <Alert variant="info" live="off">
              <AlertDescription>
                {alone
                  ? 'Tú respondes por lo que la unidad recibe.'
                  : 'Todos en la unidad responden por lo que la unidad recibe.'}
              </AlertDescription>
            </Alert>
          ) : null}
          <SegmentedControl
            aria-label="Secciones de Mi unidad"
            className="w-full [&>button]:min-h-11 [&>button]:flex-1 [&>button]:justify-center"
            wrap="scroll"
            value={tab}
            onValueChange={(next) => setTab(next as typeof tab)}
            options={[
              { value: 'pending', label: `Pendientes (${pending.length})` },
              { value: 'stock', label: 'Lo que hay' },
              { value: 'team', label: 'Equipo' },
            ]}
          />

          {tab === 'pending' ? (
            <div className="space-y-3">
              <h2 className="sr-only">Por confirmar</h2>
              {pending.length === 0 ? (
                <EmptyState
                  variant="block"
                  title="No tienes nada por confirmar"
                  message={
                    places[0]
                      ? `Cuando llegue algo a ${places[0].unit.name} aparecerá aquí.`
                      : 'Cuando llegue algo aparecerá aquí.'
                  }
                />
              ) : null}
              {pending.map((item) => (
                <MyUnitConfirmationCard
                  key={item.id}
                  confirmation={item}
                  userId={userId}
                  relation={relationOf(item.unit.id)}
                  busy={busyId === item.id}
                  onConfirm={() => void handleConfirm(item)}
                  onReport={() => {
                    setNotice(null);
                    setError(null);
                    setReporting(item);
                  }}
                />
              ))}
              {recent.length > 0 ? (
                <section aria-label="Anteriores" className="space-y-3">
                  <h2 className="portal-eyebrow">Anteriores</h2>
                  {recent.map((item) => (
                    <MyUnitConfirmationCard
                      key={item.id}
                      confirmation={item}
                      userId={userId}
                      relation={relationOf(item.unit.id)}
                      busy={false}
                      onConfirm={() => undefined}
                      onReport={() => undefined}
                    />
                  ))}
                </section>
              ) : null}
            </div>
          ) : (
            places.map((place) => (
              <PlaceSection key={place.unit.id} place={place} places={places}>
                {tab === 'stock' ? <Stock place={place} /> : <Team place={place} />}
              </PlaceSection>
            ))
          )}
        </>
      )}

      {reporting ? (
        <MyUnitReportDialog
          confirmation={reporting}
          onClose={() => setReporting(null)}
          onSent={() => {
            setReporting(null);
            setNotice('Reporte enviado.');
            query.reload();
          }}
          onStale={(message) => {
            setReporting(null);
            setError(message);
            query.reload();
          }}
        />
      ) : null}
    </div>
  );
}
