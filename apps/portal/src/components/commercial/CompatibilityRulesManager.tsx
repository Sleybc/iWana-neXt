'use client';

import { formatCivilDay } from '@/lib/agenda-time';
import { useState, useEffect, useCallback, useRef } from 'react';
import { ArrowRight, CheckCircle2, CircleAlert, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  CheckboxCard,
  ConfirmDialog,
  DataList,
  DataListItem,
  DatePicker,
  EmptyState,
  OperationalSidePeek,
  Panel,
  Select,
  SkeletonBlock,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableResultsStrip,
  TableRow,
  Textarea,
} from '@iwana/ui';
import { OperationsLoadMore } from '@/components/operations/OperationsLoadMore';
import { CatalogStatusBadge } from '@/components/commercial/catalog/CatalogStatusBadge';
import {
  ApiError,
  COMMERCIAL_LIST_PAGE_SIZE,
  COMMERCIAL_PICKER_LIMIT,
  commercialApi,
  type AdditionalProduct,
  type CommercialListMeta,
  type CommercialListParams,
  type CompatibilityRule,
  type CreateCompatibilityRuleDto,
  type PlanCatalogItem,
  type UpdateCompatibilityRuleDto,
} from '@/lib/api-client';
import { portalActiveCountBadgeVariant } from '@/lib/portal-status-badge-rules';

const RULE_RESOURCE = { singular: 'regla', plural: 'reglas' } as const;

interface CompatibilityRulesManagerProps {
  canEdit: boolean;
}

interface CatalogSelectableItem {
  id: string;
  name: string;
}

interface RuleFormState {
  sourceItemId: string;
  targetItemId: string;
  effectiveFrom: string;
  note: string;
  isActive: boolean;
}

const EMPTY_FORM: RuleFormState = {
  sourceItemId: '',
  targetItemId: '',
  effectiveFrom: '',
  note: '',
  isActive: true,
};

function formatDate(dateStr: string | null): string {
  if (!dateStr) return '—';
  return formatCivilDay(dateStr.slice(0, 10), {});
}

function toDateFromLocalDateValue(value: string): Date | undefined {
  if (!value) return undefined;
  const [year, month, day] = value.split('-').map(Number);
  if (!year || !month || !day) return undefined;
  return new Date(year, month - 1, day);
}

function toLocalDateValue(date: Date | undefined): string {
  if (!date) return '';
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function mapLoadError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 403) return 'No tienes acceso para consultar las reglas.';
    return error.message;
  }
  return 'No fue posible cargar las reglas de compatibilidad.';
}

function mapActionError(error: unknown, fallback: string): string {
  if (error instanceof ApiError) return error.message;
  return fallback;
}

export function CompatibilityRulesManager({ canEdit }: CompatibilityRulesManagerProps) {
  const [rules, setRules] = useState<CompatibilityRule[]>([]);
  const [meta, setMeta] = useState<CommercialListMeta | null>(null);
  const [listParams, setListParams] = useState<CommercialListParams>({
    limit: COMMERCIAL_LIST_PAGE_SIZE,
  });
  const [catalogItems, setCatalogItems] = useState<CatalogSelectableItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<CompatibilityRule | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deactivateTarget, setDeactivateTarget] = useState<CompatibilityRule | null>(null);
  const panelTitleRef = useRef<HTMLHeadingElement | null>(null);

  const [form, setForm] = useState<RuleFormState>(EMPTY_FORM);
  const [formErrors, setFormErrors] = useState<Partial<Record<keyof RuleFormState, string>>>({});

  // Solo REPLACES en scope v1 del diseño comercial.
  const replacesRules = rules.filter((r) => r.ruleType === 'REPLACES');
  const hasMore = meta?.nextCursor != null;
  const totalRules = meta?.total ?? rules.length;

  const loadData = useCallback(async (params: CommercialListParams, append = false) => {
    // En append solo se marca loadingMore: la tabla permanece visible durante la paginación.
    if (append) {
      setLoadingMore(true);
    } else {
      setIsLoading(true);
    }
    setLoadError(null);
    setActionError(null);
    try {
      const picker = { limit: COMMERCIAL_PICKER_LIMIT };
      const [rulesResult, plans, products] = await Promise.all([
        commercialApi.getCompatibilityRules(params),
        append ? Promise.resolve(null) : commercialApi.getPlans(picker),
        append ? Promise.resolve(null) : commercialApi.getAdditionalProducts(picker),
      ]);

      setRules((prev) => (append ? [...prev, ...rulesResult.data] : rulesResult.data));
      setMeta(rulesResult.meta);
      setListParams(params);

      if (!append && plans && products) {
        const items: CatalogSelectableItem[] = [
          ...plans.data.map((p: PlanCatalogItem) => ({ id: p.id, name: p.name })),
          ...products.data.map((p: AdditionalProduct) => ({ id: p.id, name: p.name })),
        ];
        setCatalogItems(items);
      }
    } catch (error) {
      setLoadError(mapLoadError(error));
    } finally {
      setIsLoading(false);
      setLoadingMore(false);
    }
  }, []);

  const handleLoadMore = () => {
    if (meta?.nextCursor) {
      void loadData({ ...listParams, cursor: meta.nextCursor }, true);
    }
  };

  useEffect(() => {
    void loadData({ limit: COMMERCIAL_LIST_PAGE_SIZE });
  }, [loadData]);

  function openCreateForm() {
    setEditingRule(null);
    setForm(EMPTY_FORM);
    setFormErrors({});
    setFormError(null);
    setActionError(null);
    setSuccessMessage(null);
    setIsFormOpen(true);
  }

  function openEditForm(rule: CompatibilityRule) {
    setEditingRule(rule);
    setForm({
      sourceItemId: rule.sourceItemId,
      targetItemId: rule.targetItemId,
      effectiveFrom: rule.effectiveFrom?.slice(0, 10) ?? '',
      note: rule.note ?? '',
      isActive: rule.isActive,
    });
    setFormErrors({});
    setFormError(null);
    setActionError(null);
    setSuccessMessage(null);
    setIsFormOpen(true);
  }

  function handleFormOpenChange(nextOpen: boolean) {
    setIsFormOpen(nextOpen);
    if (!nextOpen) {
      setEditingRule(null);
      setForm(EMPTY_FORM);
      setFormErrors({});
      setFormError(null);
    }
  }

  function validateCreateForm(): boolean {
    const errors: Partial<Record<keyof RuleFormState, string>> = {};
    if (!form.sourceItemId) errors.sourceItemId = 'Selecciona el ítem obsoleto.';
    if (!form.targetItemId) errors.targetItemId = 'Selecciona el ítem sucesor.';
    if (form.sourceItemId && form.targetItemId && form.sourceItemId === form.targetItemId) {
      errors.targetItemId = 'El ítem sucesor debe ser distinto al obsoleto.';
    }
    if (form.note.length > 2000) errors.note = 'Máximo 2000 caracteres.';
    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  }

  function validateEditForm(): boolean {
    const errors: Partial<Record<keyof RuleFormState, string>> = {};
    if (form.note.length > 2000) errors.note = 'Máximo 2000 caracteres.';
    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  }

  const handleSubmit = async () => {
    if (editingRule) {
      if (!validateEditForm()) return;

      setIsSubmitting(true);
      setFormError(null);
      try {
        const dto: UpdateCompatibilityRuleDto = {
          ...(form.effectiveFrom && { effectiveFrom: form.effectiveFrom }),
          ...(form.note.trim() !== '' && { note: form.note.trim() }),
          isActive: form.isActive,
        };
        await commercialApi.updateCompatibilityRule(editingRule.id, dto);
        void loadData({ limit: COMMERCIAL_LIST_PAGE_SIZE });
        handleFormOpenChange(false);
        setSuccessMessage('Regla actualizada.');
      } catch (error) {
        setFormError(mapActionError(error, 'No fue posible actualizar la regla.'));
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    if (!validateCreateForm()) return;

    setIsSubmitting(true);
    setFormError(null);
    try {
      const dto: CreateCompatibilityRuleDto = {
        ruleType: 'REPLACES',
        sourceItemId: form.sourceItemId,
        targetItemId: form.targetItemId,
        ...(form.effectiveFrom && { effectiveFrom: form.effectiveFrom }),
        ...(form.note.trim() && { note: form.note.trim() }),
      };
      await commercialApi.createCompatibilityRule(dto);
      void loadData({ limit: COMMERCIAL_LIST_PAGE_SIZE });
      handleFormOpenChange(false);
      setSuccessMessage('Regla de reemplazo creada.');
    } catch (error) {
      setFormError(mapActionError(error, 'No fue posible crear la regla.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeactivate = useCallback(async () => {
    if (!deactivateTarget) return;

    setDeletingId(deactivateTarget.id);
    setActionError(null);
    try {
      await commercialApi.deactivateCompatibilityRule(deactivateTarget.id);
      void loadData({ limit: COMMERCIAL_LIST_PAGE_SIZE });
      setDeactivateTarget(null);
      setSuccessMessage('Regla desactivada.');
    } catch (error) {
      setActionError(mapActionError(error, 'No fue posible desactivar la regla.'));
    } finally {
      setDeletingId(null);
    }
  }, [deactivateTarget, loadData]);

  const activeCount = replacesRules.filter((r) => r.isActive).length;
  const itemOptions = catalogItems.map((item) => ({ value: item.id, label: item.name }));
  const showLoadErrorOnly = Boolean(loadError) && replacesRules.length === 0 && !isLoading;
  const isEditing = editingRule !== null;

  const successAlert = successMessage ? (
    <Alert variant="success" icon={<CheckCircle2 />} onClose={() => setSuccessMessage(null)}>
      <AlertTitle>Operación completada</AlertTitle>
      <AlertDescription>{successMessage}</AlertDescription>
    </Alert>
  ) : null;

  const replacement = (rule: CompatibilityRule) => (
    <>
      <span className="font-medium">{rule.sourceItem?.name ?? 'Ítem no disponible'}</span>
      <ArrowRight className="mx-2 inline size-3.5" aria-hidden="true" />
      <span className="font-medium text-iwana-secondary-700 dark:text-iwana-secondary-400">
        {rule.targetItem?.name ?? 'Ítem no disponible'}
      </span>
    </>
  );

  function renderRowActions(rule: CompatibilityRule) {
    return (
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => openEditForm(rule)}
          aria-label={`Editar regla: ${rule.sourceItem?.name ?? 'Ítem no disponible'}`}
        >
          <Pencil aria-hidden="true" />
          Editar
        </Button>
        <Button
          type="button"
          variant="softDestructive"
          size="sm"
          disabled={deletingId === rule.id || !rule.isActive}
          loading={deletingId === rule.id}
          onClick={() => {
            setActionError(null);
            setDeactivateTarget(rule);
          }}
          aria-label={`Desactivar regla: ${rule.sourceItem?.name ?? 'Ítem no disponible'}`}
        >
          <Trash2 aria-hidden="true" />
          Desactivar
        </Button>
      </div>
    );
  }

  return (
    <Panel
      padding="none"
      titleRef={panelTitleRef}
      title="Reemplazos"
      description="Define qué sucesor sugerir cuando un plan, producto o servicio queda obsoleto."
      actions={
        <>
          <Badge variant={portalActiveCountBadgeVariant}>
            {activeCount} activa{activeCount === 1 ? '' : 's'}
          </Badge>
          {canEdit && (
            <Button onClick={openCreateForm}>
              <Plus aria-hidden="true" />
              Nueva regla de reemplazo
            </Button>
          )}
        </>
      }
    >
      {isLoading ? (
        <div className="space-y-2 p-4 md:p-5" aria-busy="true">
          <SkeletonBlock className="h-10 rounded-xl" />
          <SkeletonBlock className="h-12 rounded-xl" />
          <SkeletonBlock className="h-12 rounded-xl" />
          <SkeletonBlock className="h-12 rounded-xl" />
        </div>
      ) : showLoadErrorOnly ? (
        <div className="p-4 md:p-5">
          <Alert
            variant="error"
            icon={<CircleAlert />}
            action={
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void loadData({ limit: COMMERCIAL_LIST_PAGE_SIZE })}
              >
                Reintentar
              </Button>
            }
          >
            <AlertTitle>No fue posible cargar reglas</AlertTitle>
            <AlertDescription>{loadError}</AlertDescription>
          </Alert>
        </div>
      ) : replacesRules.length === 0 ? (
        <EmptyState
          variant="block"
          title="Sin reglas de reemplazo"
          message="Crea la primera regla para guiar a los agentes cuando un plan, producto o servicio queda obsoleto."
          icon={<ArrowRight />}
          {...(canEdit
            ? {
                action: (
                  <Button onClick={openCreateForm}>
                    <Plus aria-hidden="true" />
                    Nueva regla de reemplazo
                  </Button>
                ),
              }
            : {})}
        />
      ) : (
        <>
          {successAlert || (actionError && !deactivateTarget) ? (
            <div className="space-y-3 px-4 pt-4 md:px-5">
              {successAlert}

              {actionError && !deactivateTarget && (
                <Alert variant="error" icon={<CircleAlert />} onClose={() => setActionError(null)}>
                  <AlertTitle>No fue posible completar la acción</AlertTitle>
                  <AlertDescription>{actionError}</AlertDescription>
                </Alert>
              )}
            </div>
          ) : null}

          <TableResultsStrip
            loadMoreCount={{
              shown: hasMore ? replacesRules.length : totalRules,
              total: totalRules,
              resource: RULE_RESOURCE,
            }}
          />

          <Table
            caption="Reglas de reemplazo"
            fixedColumn="wide"
            className="@max-3xl/settings:hidden"
          >
            <TableHeader>
              <TableRow>
                <TableHead fixed>Ítem obsoleto → Sucesor</TableHead>
                <TableHead>Desde</TableHead>
                <TableHead>Nota</TableHead>
                <TableHead>Estado</TableHead>
                {canEdit && <TableHead>Acciones</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {replacesRules.map((rule) => (
                <TableRow key={rule.id} inactive={!rule.isActive}>
                  <TableCell fixed>{replacement(rule)}</TableCell>
                  <TableCell>{formatDate(rule.effectiveFrom)}</TableCell>
                  <TableCell>
                    {rule.note ? <span className="line-clamp-2">{rule.note}</span> : '—'}
                  </TableCell>
                  <TableCell>
                    <CatalogStatusBadge isActive={rule.isActive} />
                  </TableCell>
                  {canEdit && <TableCell>{renderRowActions(rule)}</TableCell>}
                </TableRow>
              ))}
            </TableBody>
          </Table>

          <DataList label="Reglas de reemplazo" className="md:block @3xl/settings:hidden">
            {replacesRules.map((rule) => (
              <DataListItem
                key={rule.id}
                title={replacement(rule)}
                subtitle={rule.note ?? undefined}
                actions={canEdit ? renderRowActions(rule) : null}
                meta={<CatalogStatusBadge isActive={rule.isActive} />}
                fields={[{ label: 'Desde', value: formatDate(rule.effectiveFrom) }]}
              />
            ))}
          </DataList>

          <OperationsLoadMore
            hasMore={hasMore}
            onLoadMore={handleLoadMore}
            loading={loadingMore}
            resourceLabel="reglas"
            shown={replacesRules.length}
            total={totalRules}
          />
        </>
      )}

      <OperationalSidePeek
        open={isFormOpen}
        onOpenChange={(next) => {
          if (!next) handleFormOpenChange(false);
        }}
        busy={isSubmitting}
        returnFocusFallbackRef={panelTitleRef}
        eyebrow="Reglas"
        title={isEditing ? 'Editar regla de reemplazo' : 'Nueva regla de reemplazo'}
        description={
          isEditing
            ? 'Actualiza la nota, la fecha de vigencia o el estado de la regla.'
            : 'Indica qué ítem debe sugerir el agente como sucesor de un ítem obsoleto.'
        }
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              disabled={isSubmitting}
              onClick={() => handleFormOpenChange(false)}
            >
              Cancelar
            </Button>
            <Button type="submit" form="compatibility-rule-form" loading={isSubmitting}>
              {isEditing ? 'Guardar cambios' : 'Crear regla'}
            </Button>
          </div>
        }
      >
        <form
          id="compatibility-rule-form"
          className="space-y-5"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void handleSubmit();
          }}
        >
          <section className="space-y-4">
            <div>
              <p className="portal-eyebrow">Ítems del reemplazo</p>
              <p className="mt-1 text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                {isEditing
                  ? 'Los ítems de la regla no se modifican; solo la vigencia, la nota y el estado.'
                  : 'Define el ítem obsoleto y el sucesor que debe sugerir el agente.'}
              </p>
            </div>

            {isEditing ? (
              <p className="text-sm">{editingRule ? replacement(editingRule) : null}</p>
            ) : (
              <div className="space-y-4">
                <Select
                  label="Ítem obsoleto"
                  id="compat-source"
                  value={form.sourceItemId}
                  onChange={(e) => setForm((prev) => ({ ...prev, sourceItemId: e.target.value }))}
                  options={itemOptions}
                  placeholder="Selecciona el ítem que se reemplaza..."
                  {...(formErrors.sourceItemId && { error: formErrors.sourceItemId })}
                  disabled={isSubmitting}
                />

                <Select
                  label="Ítem sucesor"
                  id="compat-target"
                  value={form.targetItemId}
                  onChange={(e) => setForm((prev) => ({ ...prev, targetItemId: e.target.value }))}
                  options={itemOptions}
                  placeholder="Selecciona el ítem que lo reemplaza..."
                  {...(formErrors.targetItemId && { error: formErrors.targetItemId })}
                  disabled={isSubmitting}
                />
              </div>
            )}
          </section>

          <section className="space-y-4">
            <div>
              <p className="portal-eyebrow">Vigencia y nota</p>
              <p className="mt-1 text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                Opcional: fecha desde la que aplica y contexto para el agente comercial.
              </p>
            </div>

            <DatePicker
              id="compat-effective-from"
              label="Vigente desde (opcional)"
              value={toDateFromLocalDateValue(form.effectiveFrom)}
              onChange={(date) =>
                setForm((prev) => ({ ...prev, effectiveFrom: toLocalDateValue(date) }))
              }
              disabled={isSubmitting}
              placeholder="Selecciona una fecha"
            />

            <Textarea
              id="compat-note"
              label={`Nota para el agente${isEditing ? '' : ' (opcional)'}`}
              rows={3}
              maxLength={2000}
              showCount
              value={form.note}
              onChange={(e) => setForm((prev) => ({ ...prev, note: e.target.value }))}
              disabled={isSubmitting}
              placeholder="Ej: Este plan fue migrado a la oferta Hogar 200 desde mayo 2025..."
              error={formErrors.note}
            />

            {isEditing && (
              <CheckboxCard
                label="Activo"
                description="Disponible para orientar a los agentes en nuevas operaciones."
                checked={form.isActive}
                onChange={(e) => setForm((prev) => ({ ...prev, isActive: e.target.checked }))}
                disabled={isSubmitting}
                name="isActive"
              />
            )}
          </section>

          {formError && (
            <Alert variant="error" icon={<CircleAlert />}>
              <AlertTitle>No fue posible guardar</AlertTitle>
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          )}
        </form>
      </OperationalSidePeek>

      <ConfirmDialog
        open={!!deactivateTarget}
        onOpenChange={(open) => {
          if (!open) {
            setDeactivateTarget(null);
            setActionError(null);
          }
        }}
        title="Desactivar regla de reemplazo"
        description={
          <>
            ¿Desactivar el reemplazo de{' '}
            <strong>{deactivateTarget?.sourceItem?.name ?? 'Ítem no disponible'}</strong> por{' '}
            <strong>{deactivateTarget?.targetItem?.name ?? 'Ítem no disponible'}</strong>? Se puede
            reactivar desde «Editar».
          </>
        }
        confirmLabel="Desactivar"
        tone="destructive"
        loading={!!deletingId}
        onConfirm={() => void handleDeactivate()}
      >
        {actionError ? (
          <Alert variant="error" icon={<CircleAlert />}>
            <AlertTitle>No fue posible desactivar</AlertTitle>
            <AlertDescription>{actionError}</AlertDescription>
          </Alert>
        ) : null}
      </ConfirmDialog>
    </Panel>
  );
}
