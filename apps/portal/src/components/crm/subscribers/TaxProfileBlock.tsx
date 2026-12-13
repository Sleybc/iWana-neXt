'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Panel,
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  CheckboxCard,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  FormStatus,
  Input,
  SkeletonBlock,
} from '@iwana/ui';
import { Check, Plus, Pencil, Receipt, X } from 'lucide-react';
import { TaxCategory } from '@iwana/shared';
import {
  ApiError,
  COMMERCIAL_PICKER_LIMIT,
  commercialApi,
  type SubscriberTaxProfileSnapshot,
  type TaxAssignmentSnapshot,
  type TaxDefinition,
  subscriberTaxApi,
} from '@/lib/api-client';
import {
  RestrictedByRole,
  useSubscriberActionAccess,
  useSubscriberFieldAccess,
} from './subscriber-field-access';

// ── Constantes de UI ──────────────────────────────────────────────────────────

function formatReviewDate(value: string): string {
  return new Date(value).toLocaleDateString('es-CO', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

// El estado de cada tributo se muestra como etiqueta (Firma iWana: los estados van en badge).
const ASSIGNMENT_STATUS_META: Record<
  string,
  { label: string; variant: 'warning' | 'success' | 'info' }
> = {
  SUGGESTED: { label: 'Sugerido', variant: 'warning' },
  CONFIRMED: { label: 'Confirmado', variant: 'success' },
  MANUAL_ADJUSTMENT: { label: 'Ajuste manual', variant: 'info' },
};

const TREATMENT_LABELS: Record<string, string> = {
  STANDARD: 'Estándar',
  EXEMPT: 'Exento',
  EXCLUDED: 'Excluido',
  FIXED: 'Tasa fija',
};

const CATEGORY_LABELS: Record<string, string> = {
  VAT: 'IVA',
  WITHHOLDING: 'Retención',
  STAMP: 'Estampilla',
  MUNICIPAL: 'Municipal',
  OTHER: 'Otro',
};

// ── Modal: Agregar tributos del catálogo ─────────────────────────────────────

interface AddTributosModalProps {
  open: boolean;
  onClose: () => void;
  subscriberId: string;
  existingAssignments: TaxAssignmentSnapshot[];
  onSaved: (profile: SubscriberTaxProfileSnapshot) => void;
}

function AddTributosModal({
  open,
  onClose,
  subscriberId,
  existingAssignments,
  onSaved,
}: AddTributosModalProps) {
  const [catalog, setCatalog] = useState<TaxDefinition[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const assignedIds = new Set(existingAssignments.map((a) => a.taxDefinitionId));

  useEffect(() => {
    if (!open) return;
    setSelected(new Set());
    setErrorMsg(null);
    setLoadingCatalog(true);
    commercialApi
      .listTaxDefinitions({ isActive: true, limit: COMMERCIAL_PICKER_LIMIT })
      .then((res) =>
        setCatalog(res.data.filter((definition) => definition.category !== TaxCategory.VAT)),
      )
      .catch(() => setErrorMsg('No fue posible cargar el catálogo de tributos.'))
      .finally(() => setLoadingCatalog(false));
  }, [open]);

  const toggleItem = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSave = async () => {
    if (selected.size === 0) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const existingPayloads = existingAssignments.map((a) => ({
        taxDefinitionId: a.taxDefinitionId,
        status: a.status,
        ...(a.treatment ? { treatment: a.treatment } : {}),
        ...(a.effectiveRate != null
          ? { effectiveRate: parseFloat(a.effectiveRate), rateSource: a.rateSource }
          : {}),
        ...(a.reason ? { reason: a.reason } : {}),
      }));

      const newPayloads = catalog
        .filter((d) => selected.has(d.id) && !assignedIds.has(d.id))
        .map((d) => ({
          taxDefinitionId: d.id,
          status: 'SUGGESTED' as const,
          treatment: d.treatment,
          ...(d.baseRate != null
            ? { effectiveRate: parseFloat(d.baseRate), rateSource: 'CATALOG' as const }
            : {}),
        }));

      const result = await subscriberTaxApi.saveAssignments(subscriberId, {
        assignments: [...existingPayloads, ...newPayloads],
      });
      onSaved(result);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Error al guardar los tributos.');
    } finally {
      setSaving(false);
    }
  };

  const byCategory = catalog.reduce<Record<string, TaxDefinition[]>>((acc, d) => {
    const group = acc[d.category] ?? [];
    group.push(d);
    acc[d.category] = group;
    return acc;
  }, {});

  return (
    <Dialog open={open} onOpenChange={(v) => !v && !saving && onClose()}>
      <DialogContent size="md" busy={saving}>
        <DialogHeader>
          <DialogTitle>Agregar tributos</DialogTitle>
          <DialogDescription>
            Selecciona los tributos que aplican a este suscriptor. Los ya asignados están marcados y
            no se modifican.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {loadingCatalog && (
            <div
              role="status"
              aria-label="Cargando catálogo de tributos"
              className="space-y-3 py-4"
            >
              <span className="sr-only">Cargando catálogo…</span>
              <SkeletonBlock className="h-10 rounded-xl" />
              <SkeletonBlock className="h-10 rounded-xl" />
            </div>
          )}

          <FormStatus status={errorMsg ? 'error' : 'idle'} message={errorMsg ?? undefined} />

          {!loadingCatalog && !errorMsg && catalog.length === 0 && (
            <p className="py-4 text-center text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
              No hay otros tributos activos en el catálogo. Créalos en{' '}
              <span className="font-medium">Configuración → Reglas</span>.
            </p>
          )}

          {!loadingCatalog && catalog.length > 0 && (
            <div className="flex flex-col gap-4">
              {Object.entries(byCategory).map(([category, items]) => (
                <div key={category}>
                  <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    {CATEGORY_LABELS[category] ?? category}
                  </p>
                  <ul className="flex flex-col gap-1">
                    {items.map((d) => {
                      const alreadyAssigned = assignedIds.has(d.id);
                      const isChecked = alreadyAssigned || selected.has(d.id);
                      return (
                        <li key={d.id}>
                          <CheckboxCard
                            checked={isChecked}
                            disabled={alreadyAssigned}
                            onChange={() => toggleItem(d.id)}
                            label={
                              <span className="flex flex-wrap items-center gap-2">
                                {d.name}
                                {alreadyAssigned ? (
                                  <Badge variant="success">Ya asignado</Badge>
                                ) : null}
                              </span>
                            }
                            description={`${TREATMENT_LABELS[d.treatment] ?? d.treatment}${d.baseRate != null ? ` · ${d.baseRate}%` : ''}${d.notes ? ` · ${d.notes}` : ''}`}
                          />
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" disabled={saving} onClick={onClose}>
            Cancelar
          </Button>
          <Button
            loading={saving}
            disabled={saving || selected.size === 0}
            onClick={() => void handleSave()}
          >
            {!saving && <Check className="h-4 w-4" aria-hidden />}
            {selected.size > 0 ? `Agregar (${selected.size})` : 'Agregar'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Fila de asignación ────────────────────────────────────────────────────────

interface AssignmentRowProps {
  assignment: TaxAssignmentSnapshot;
  /** Confirmar y ajustar exigen `crm.subscribers.tax.manage`. */
  canManage: boolean;
  subscriberId: string;
  onUpdated: (profile: SubscriberTaxProfileSnapshot) => void;
}

function AssignmentRow({ assignment, canManage, subscriberId, onUpdated }: AssignmentRowProps) {
  const [adjusting, setAdjusting] = useState(false);
  const [savingConfirm, setSavingConfirm] = useState(false);
  const [savingAdjust, setSavingAdjust] = useState(false);
  const [manualRate, setManualRate] = useState(assignment.effectiveRate ?? '');
  const [reason, setReason] = useState('');
  // Un fallo al confirmar o ajustar se informa en la fila; antes se descartaba en silencio.
  const [rowError, setRowError] = useState<string | null>(null);

  const statusMeta =
    ASSIGNMENT_STATUS_META[assignment.status] ?? ASSIGNMENT_STATUS_META['SUGGESTED']!;
  const treatmentLabel =
    TREATMENT_LABELS[assignment.treatment ?? ''] ?? assignment.treatment ?? '—';

  const handleConfirm = useCallback(async () => {
    setSavingConfirm(true);
    setRowError(null);
    try {
      const result = await subscriberTaxApi.updateAssignment(subscriberId, assignment.id, {
        status: 'CONFIRMED',
      });
      onUpdated(result);
    } catch {
      setRowError(`No fue posible confirmar ${assignment.taxName}. Intenta de nuevo.`);
    } finally {
      setSavingConfirm(false);
    }
  }, [subscriberId, assignment.id, assignment.taxName, onUpdated]);

  const handleSaveAdjust = useCallback(async () => {
    setSavingAdjust(true);
    setRowError(null);
    try {
      const rateValue = manualRate.trim() !== '' ? parseFloat(manualRate) : null;
      const result = await subscriberTaxApi.updateAssignment(subscriberId, assignment.id, {
        status: 'MANUAL_ADJUSTMENT',
        ...(rateValue != null ? { effectiveRate: rateValue, rateSource: 'MANUAL' as const } : {}),
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      });
      onUpdated(result);
      setAdjusting(false);
    } catch {
      setRowError('No fue posible guardar el ajuste. Revisa la tasa e intenta de nuevo.');
    } finally {
      setSavingAdjust(false);
    }
  }, [subscriberId, assignment.id, manualRate, reason, onUpdated]);

  return (
    <li className="flex flex-col gap-3 rounded-2xl border border-line-subtle px-4 py-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-iwana-primary dark:text-white/90">
              {assignment.taxName}
            </span>
            <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
          </div>
          <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
            Tratamiento: {treatmentLabel}
            {assignment.effectiveRate != null ? (
              <>
                {' · '}Tasa efectiva:{' '}
                <span className="tabular-nums">{assignment.effectiveRate}%</span>
              </>
            ) : null}
          </p>
          {assignment.reason ? (
            <p className="text-xs text-iwana-neutral-800 dark:text-iwana-neutral-400">
              Motivo del ajuste: {assignment.reason}
            </p>
          ) : null}
        </div>

        {canManage && assignment.status !== 'CONFIRMED' && !adjusting ? (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              loading={savingConfirm}
              aria-label={`Confirmar tributo ${assignment.taxName}`}
              disabled={savingConfirm}
              onClick={() => void handleConfirm()}
            >
              {!savingConfirm && <Check className="h-4 w-4" aria-hidden="true" />}
              Confirmar
            </Button>
            <Button
              type="button"
              variant="ghost"
              aria-label={`Ajustar tributo ${assignment.taxName}`}
              disabled={savingConfirm}
              onClick={() => {
                setRowError(null);
                setAdjusting(true);
              }}
            >
              <Pencil className="h-4 w-4" aria-hidden="true" />
              Ajustar
            </Button>
          </div>
        ) : null}
      </div>

      {adjusting ? (
        <Card variant="soft" density="compact">
          <CardContent className="flex flex-col gap-3">
            <div className="grid gap-3 sm:grid-cols-[8rem_1fr]">
              <Input
                label="Tasa efectiva (%)"
                type="number"
                min="0"
                max="100"
                step="0.01"
                inputMode="decimal"
                value={manualRate}
                onChange={(e) => setManualRate(e.target.value)}
                placeholder="Ej: 2.5"
              />
              <Input
                label="Motivo del ajuste"
                type="text"
                maxLength={300}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Ej: Cliente gobierno con estampilla aprobada"
              />
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                aria-label="Cancelar ajuste"
                disabled={savingAdjust}
                onClick={() => {
                  setAdjusting(false);
                  setRowError(null);
                  setManualRate(assignment.effectiveRate ?? '');
                  setReason('');
                }}
              >
                <X className="h-4 w-4" aria-hidden="true" />
                Cancelar
              </Button>
              <Button
                type="button"
                loading={savingAdjust}
                aria-label="Guardar ajuste"
                disabled={savingAdjust}
                onClick={() => void handleSaveAdjust()}
              >
                {!savingAdjust && <Check className="h-4 w-4" aria-hidden="true" />}
                Guardar ajuste
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {rowError ? (
        <Alert variant="error" live="assertive" density="compact">
          <AlertTitle>{rowError}</AlertTitle>
        </Alert>
      ) : null}
    </li>
  );
}

// ── Componente principal ──────────────────────────────────────────────────────

interface TaxProfileBlockProps {
  subscriberId: string;
  onNavigateToServices: () => void;
}

/**
 * Bloque de perfil tributario del suscriptor para Suscriptor 360.
 *
 * Conserva los tributos distintos de IVA del perfil del suscriptor y permite
 * administrarlos desde el catálogo; el IVA se consulta en cada contrato.
 * Permite agregar tributos del catálogo vía checklist modal,
 * y confirmar o ajustar manualmente cada asignación.
 *
 * Ref: BT-TAXMVP-13, BT-TAXMVP-14, BT-TAXMVP-15
 */
function TaxProfileContent({ subscriberId, onNavigateToServices }: TaxProfileBlockProps) {
  const { manageTax: canManageTax } = useSubscriberActionAccess();
  const [profile, setProfile] = useState<SubscriberTaxProfileSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);

  // «Sin otros tributos» es una decisión explícita: deja el perfil revisado sin crear asignaciones.
  const confirmWithoutTaxes = async () => {
    setConfirming(true);
    setConfirmError(null);
    try {
      setProfile(await subscriberTaxApi.confirmProfile(subscriberId));
    } catch (err) {
      setConfirmError(
        err instanceof ApiError && err.code === 'TAX_PROFILE_HAS_PENDING_ASSIGNMENTS'
          ? 'Confirma o ajusta los tributos sugeridos antes de marcar el perfil como revisado.'
          : 'No fue posible guardar la revisión. Intenta de nuevo.',
      );
    } finally {
      setConfirming(false);
    }
  };

  const loadProfile = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await subscriberTaxApi.getProfile(subscriberId);
      setProfile(result);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'No fue posible cargar el perfil tributario.',
      );
    } finally {
      setLoading(false);
    }
  }, [subscriberId]);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  const visibleAssignments = useMemo(
    () =>
      profile?.assignments.filter((assignment) => assignment.taxCategory !== TaxCategory.VAT) ?? [],
    [profile],
  );

  // Sugeridos sin confirmar: es lo único que le pide una acción al operador. Sin tributos no hay
  // estado que mostrar (el perfil sin otros tributos es el caso normal, no un pendiente).
  const pendingCount = visibleAssignments.filter(
    (assignment) => assignment.status === 'SUGGESTED',
  ).length;

  const openAddModal = () => setShowAddModal(true);
  const addButton = (
    <Button
      type="button"
      variant="secondary"
      aria-label="Agregar tributos del catálogo"
      onClick={openAddModal}
    >
      <Plus className="h-4 w-4" aria-hidden="true" />
      Agregar tributos
    </Button>
  );
  const ready = !loading && !error && profile;

  return (
    <>
      <Panel
        title="Otros tributos"
        description={
          <>
            El IVA se define en cada contrato, en{' '}
            <Button type="button" variant="link" size="sm" inline onClick={onNavigateToServices}>
              Servicios
            </Button>
            . Aquí se registran solo los otros tributos que le apliquen.
          </>
        }
        actions={
          <>
            {ready && pendingCount > 0 ? (
              <Badge variant="warning">Por confirmar ({pendingCount})</Badge>
            ) : null}
            {ready && canManageTax && visibleAssignments.length > 0 ? addButton : null}
          </>
        }
      >
        <div aria-busy={loading}>
          {loading ? (
            <div
              role="status"
              aria-label="Cargando perfil tributario"
              aria-busy="true"
              className="space-y-3"
            >
              <SkeletonBlock className="h-16 rounded-2xl" />
              <SkeletonBlock className="h-16 rounded-2xl" />
            </div>
          ) : null}

          {error ? (
            <Alert
              variant="error"
              action={
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => void loadProfile()}
                >
                  Reintentar
                </Button>
              }
            >
              <AlertTitle>No fue posible cargar los tributos</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}

          {ready && visibleAssignments.length === 0 ? (
            <EmptyState
              variant="embedded"
              icon={<Receipt />}
              title="Sin otros tributos"
              message={
                profile.profileStatus === 'CONFIGURED' && profile.confirmedAt ? (
                  <>
                    Revisado: no le aplican otros tributos ({formatReviewDate(profile.confirmedAt)}
                    ). Agrégalos si eso cambia.
                  </>
                ) : (
                  'Este suscriptor no tiene otros tributos. Confirma la revisión o agrégalos si le aplican.'
                )
              }
              action={
                !canManageTax ? undefined : (
                  <div className="space-y-2">
                    <div className="flex flex-wrap gap-2">
                      {profile.profileStatus !== 'CONFIGURED' ? (
                        <Button
                          type="button"
                          variant="secondary"
                          loading={confirming}
                          onClick={() => void confirmWithoutTaxes()}
                        >
                          <Check className="h-4 w-4" aria-hidden="true" />
                          Confirmar sin otros tributos
                        </Button>
                      ) : null}
                      {addButton}
                    </div>
                    {confirmError ? (
                      <Alert variant="error" live="assertive" density="compact">
                        <AlertTitle>{confirmError}</AlertTitle>
                      </Alert>
                    ) : null}
                  </div>
                )
              }
            />
          ) : null}

          {ready && visibleAssignments.length > 0 ? (
            <>
              <ul
                aria-label="Asignaciones tributarias del suscriptor"
                className="flex flex-col gap-2"
              >
                {visibleAssignments.map((assignment) => (
                  <AssignmentRow
                    key={assignment.id}
                    assignment={assignment}
                    canManage={canManageTax}
                    subscriberId={subscriberId}
                    onUpdated={setProfile}
                  />
                ))}
              </ul>

              {profile.confirmedAt && pendingCount === 0 && (
                <p className="mt-3 text-right text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                  Configurado el {formatReviewDate(profile.confirmedAt)}
                </p>
              )}
            </>
          ) : null}
        </div>
      </Panel>

      {ready ? (
        <AddTributosModal
          open={showAddModal}
          onClose={() => setShowAddModal(false)}
          subscriberId={subscriberId}
          existingAssignments={profile.assignments}
          onSaved={setProfile}
        />
      ) : null}
    </>
  );
}

/** Sin `crm.subscribers.tax.read` no se consulta el perfil: la API lo rechazaría con 403. */
export function TaxProfileBlock(props: TaxProfileBlockProps) {
  const fieldAccess = useSubscriberFieldAccess();
  if (!fieldAccess.tax) {
    return (
      <Panel title="Otros tributos" description="Tributos adicionales del suscriptor.">
        <p>
          <RestrictedByRole className="text-sm" />
        </p>
      </Panel>
    );
  }
  return <TaxProfileContent {...props} />;
}
