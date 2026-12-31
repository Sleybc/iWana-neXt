'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Alert, AlertDescription, Button, ErrorState, Panel, SkeletonBlock } from '@iwana/ui';
import {
  StockLocationStatus,
  type MobileUnitAbsenceRecord,
  type MobileUnitDetail as MobileUnitDetailRecord,
} from '@iwana/shared';
import { useOptionalAuth } from '@/components/auth/AuthProvider';
import { useSessionUser } from '@/components/auth/use-session-user';
import { usePortalConfirmation } from '@/components/shared/use-portal-confirmation';
import { ApiError, inventoryApi } from '@/lib/api-client';
import { useStockQuery } from '../use-stock-query';
import { MobileUnitActionDialog, type UnitAction } from './MobileUnitActionDialog';
import { MobileUnitBadges } from './MobileUnitBadges';
import { MobileUnitCases } from './MobileUnitCases';
import { MobileUnitContents } from './MobileUnitContents';
import { MobileUnitDeliveryRow } from './MobileUnitDeliveries';
import { MobileUnitEditDialog } from './MobileUnitEditDialog';
import { MobileUnitHandoverForm } from './MobileUnitHandoverForm';
import { MobileUnitHandoverStatus } from './MobileUnitHandoverStatus';
import { MobileUnitHistory } from './MobileUnitHistory';
import { MobileUnitNotices } from './MobileUnitNotices';
import { MobileUnitSupportForm } from './MobileUnitSupportForm';
import { MobileUnitTeamPanel } from './MobileUnitTeamPanel';
import { LIST, mobileUnitErrorMessage, MUTED, TITLE, unitBadges } from './mobile-unit-utils';

export interface MobileUnitDetailProps {
  unitId: string;
  canManage: boolean;
  /** `inventory.stock.manage`. */
  canDeliver: boolean;
  onBack: () => void;
  onDeliver: (unitId: string) => void;
  /** Abre el traslado con la unidad como origen. */
  onReceive: (unitId: string) => void;
  refreshKey?: number | undefined;
}

export function MobileUnitDetail({
  unitId,
  canManage,
  canDeliver,
  onBack,
  onDeliver,
  onReceive,
  refreshKey = 0,
}: MobileUnitDetailProps) {
  const auth = useOptionalAuth();
  const [readFailed, setReadFailed] = useState(false);
  const sessionUser = useSessionUser(auth?.user ?? null, readFailed);
  const [missing, setMissing] = useState<string | null>(null);
  const unitQuery = useStockQuery<MobileUnitDetailRecord>(
    async () => {
      setMissing(null);
      try {
        return await inventoryApi.mobileUnits.get(unitId);
      } catch (error) {
        if (error instanceof ApiError && [403, 404].includes(error.status)) {
          setMissing(error.message);
        }
        throw error;
      }
    },
    `${unitId}|${canManage}|${sessionUser?.id ?? ''}|${refreshKey}`,
  );
  useEffect(() => setReadFailed(unitQuery.failed), [unitQuery.failed]);

  const { confirm, confirmation } = usePortalConfirmation();
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const [view, setView] = useState<'detail' | 'handover' | 'status' | 'support'>('detail');
  const [action, setAction] = useState<UnitAction | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const unit = unitQuery.data?.id === unitId ? unitQuery.data : null;
  const loadedId = unit?.id;

  const feedbackRef = useRef<HTMLDivElement>(null);
  const focusFeedback = useRef(false);
  // Tras un diálogo, el botón que lo abrió desaparece al releer: el foco va al resultado.
  useEffect(() => {
    if (!focusFeedback.current) return;
    focusFeedback.current = false;
    const timer = setTimeout(() => feedbackRef.current?.focus());
    return () => clearTimeout(timer);
  }, [unitQuery.data]);

  // Al llegar desde la lista, o al volver de un formulario, el foco pasa al nombre de la unidad.
  useEffect(() => {
    if (loadedId && view === 'detail') headingRef.current?.focus();
  }, [loadedId, view]);

  function changed(message: string) {
    setAction(null);
    setActionError(null);
    setNotice(message);
    unitQuery.reload();
  }

  async function handleEnd(absence: MobileUnitAbsenceRecord) {
    const name = absence.person.displayName;
    const support = absence.kind === 'SUPPORT';
    setActionError(null);
    setNotice(null);
    const accepted = await confirm({
      title: support ? `¿Cerrar el apoyo de ${name}?` : `¿Marcar que volvió ${name}?`,
      description: support
        ? `Se pide a ${name} y a quien es responsable de ${absence.host?.name} confirmar lo que hay. El apoyo sigue abierto hasta que confirmen.`
        : 'Termina «Fuera temporalmente» y lo que llegó a la unidad le queda por confirmar.',
      confirmLabel: support ? 'Pedir confirmaciones' : 'Marcar que volvió',
      confirmVariant: 'primary',
    });
    if (!accepted) return;
    try {
      await inventoryApi.mobileUnits.endAbsence(absence.id);
      changed(support ? 'Se pidieron las confirmaciones.' : `${name} volvió.`);
    } catch (error) {
      setActionError(mobileUnitErrorMessage(error, 'No fue posible cerrar el registro.'));
    }
  }

  async function handleClose(current: MobileUnitDetailRecord) {
    setActionError(null);
    setNotice(null);
    const accepted = await confirm({
      title: `Cerrar ${current.name}`,
      description:
        'La unidad deja de estar activa y sus integrantes quedan libres. Solo se puede cerrar si no tiene nada a cargo.',
      confirmLabel: 'Cerrar unidad',
    });
    if (!accepted) return;
    setClosing(true);
    try {
      await inventoryApi.mobileUnits.close(current.id);
      setNotice('Unidad cerrada.');
      unitQuery.reload();
    } catch (error) {
      setActionError(mobileUnitErrorMessage(error, 'No fue posible cerrar la unidad.'));
    } finally {
      setClosing(false);
    }
  }

  const back = (
    <Button type="button" variant="ghost" size="sm" onClick={onBack}>
      Volver a Unidades móviles
    </Button>
  );

  if (!unit) {
    return (
      <div className="space-y-4">
        {back}
        {unitQuery.failed ? (
          <ErrorState
            message={missing ?? 'No pudimos cargar la unidad.'}
            retryLabel="Reintentar"
            onRetry={unitQuery.reload}
          />
        ) : (
          <div className="space-y-4" aria-busy="true">
            <SkeletonBlock className="h-16" />
            <SkeletonBlock className="h-64" />
          </div>
        )}
      </div>
    );
  }

  const active = unit.status === StockLocationStatus.ACTIVE;
  const manage = canManage && active;
  const handover = unit.handovers?.find(({ status }) => status === 'OPEN');
  const dialog = action ? (
    <MobileUnitActionDialog
      unit={unit}
      action={action}
      onClose={() => setAction(null)}
      onDone={(message) => {
        focusFeedback.current = true;
        changed(message);
      }}
    />
  ) : null;

  if (manage && view === 'support') {
    return (
      <MobileUnitSupportForm
        unit={unit}
        onBack={() => setView('detail')}
        onCreated={() => {
          setView('detail');
          changed('Apoyo registrado. Falta que confirmen.');
        }}
      />
    );
  }

  // Si el relevo se cierra o se descarta mientras se mira, se vuelve al detalle.
  if (manage && view === 'status' && handover) {
    return (
      <>
        {notice ? (
          <div ref={feedbackRef} tabIndex={-1} className="mb-4">
            <Alert variant="success" live="polite">
              <AlertDescription>{notice}</AlertDescription>
            </Alert>
          </div>
        ) : null}
        <MobileUnitHandoverStatus
          unit={unit}
          handover={handover}
          onBack={() => setView('detail')}
          onAction={setAction}
        />
        {dialog}
      </>
    );
  }

  if (manage && view === 'handover') {
    return (
      <MobileUnitHandoverForm
        unit={unit}
        refreshing={unitQuery.loading}
        onBack={() => setView('detail')}
        onStale={unitQuery.reload}
        onRequested={(closedAtOnce, message) => {
          setView(closedAtOnce ? 'detail' : 'status');
          changed(message);
        }}
      />
    );
  }

  return (
    <div className="space-y-4">
      {confirmation}
      {dialog}
      {back}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-2">
          <h2 ref={headingRef} tabIndex={-1} className={TITLE}>
            {unit.name}
          </h2>
          {unit.lead ? (
            <p className={`text-sm ${MUTED}`}>
              A cargo de {unit.lead.displayName}
              {unit.lead.active ? '' : ' (usuario inactivo)'}. Las órdenes de trabajo de la unidad
              quedan a su nombre.
            </p>
          ) : null}
          <MobileUnitBadges badges={unitBadges(unit)} />
        </div>
        {active && (canDeliver || canManage) ? (
          <div className="flex flex-wrap gap-2">
            {canDeliver ? (
              <Button type="button" onClick={() => onDeliver(unit.id)}>
                Entregar material
              </Button>
            ) : null}
            {canManage ? (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    setNotice(null);
                    setView(handover ? 'status' : 'handover');
                  }}
                >
                  Cambiar integrantes
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    setNotice(null);
                    setView('support');
                  }}
                >
                  Pedir apoyo
                </Button>
              </>
            ) : null}
            {canDeliver ? (
              <Button
                type="button"
                variant="secondary"
                disabled={unit.contents.length === 0}
                onClick={() => onReceive(unit.id)}
              >
                Recibir de vuelta
              </Button>
            ) : null}
            {canManage ? (
              <>
                <Button type="button" variant="secondary" onClick={() => setEditing(true)}>
                  Editar
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  loading={closing}
                  onClick={() => void handleClose(unit)}
                >
                  Cerrar unidad
                </Button>
              </>
            ) : null}
          </div>
        ) : null}
      </div>

      {notice ? (
        <div ref={feedbackRef} tabIndex={-1}>
          <Alert variant="success" live="polite">
            <AlertDescription>{notice}</AlertDescription>
          </Alert>
        </div>
      ) : null}
      {actionError ? (
        <Alert variant="error">
          <AlertDescription>{actionError}</AlertDescription>
        </Alert>
      ) : null}
      <MobileUnitNotices
        unit={unit}
        onShowHandover={manage ? () => setView('status') : undefined}
      />

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="space-y-4">
          {manage ? <MobileUnitCases unit={unit} onAction={setAction} /> : null}
          <Panel
            title="Lo que tiene la unidad"
            headingLevel={3}
            actions={
              <Button asChild variant="secondary" size="sm">
                <Link href={`/dashboard/inventory?tab=stock&stock.location=${unit.id}`}>
                  Ver en existencias
                </Link>
              </Button>
            }
          >
            <MobileUnitContents lines={unit.contents} />
          </Panel>
          {unit.deliveries ? (
            <Panel title="Entregas" headingLevel={3}>
              {unit.deliveries.length > 0 ? (
                <ul className={LIST}>
                  {unit.deliveries.map((delivery) => (
                    <MobileUnitDeliveryRow
                      key={delivery.movementId}
                      delivery={delivery}
                      onAction={canManage ? setAction : undefined}
                    />
                  ))}
                </ul>
              ) : (
                <p className={`text-sm ${MUTED}`}>Aún no hay entregas a esta unidad.</p>
              )}
            </Panel>
          ) : null}
        </div>
        <div className="space-y-4">
          {unit.team ? (
            <MobileUnitTeamPanel
              unit={unit}
              actions={
                manage
                  ? { onAction: setAction, onEnd: (absence) => void handleEnd(absence) }
                  : undefined
              }
            />
          ) : null}
          <Panel title="Vehículo" headingLevel={3}>
            {unit.vehicle ? (
              <p className="text-sm">
                <span className="block font-medium">{unit.vehicle.itemName}</span>
                <span className={`block ${MUTED}`}>
                  Placa <span className="font-mono">{unit.vehicle.serialNumber}</span>
                </span>
              </p>
            ) : (
              <p className={`text-sm ${MUTED}`}>Sin vehículo asignado.</p>
            )}
          </Panel>
          {unit.history ? <MobileUnitHistory unit={unit} /> : null}
        </div>
      </div>

      {editing ? (
        <MobileUnitEditDialog
          unit={unit}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            setActionError(null);
            setNotice('Cambios guardados.');
            unitQuery.reload();
          }}
        />
      ) : null}
    </div>
  );
}
