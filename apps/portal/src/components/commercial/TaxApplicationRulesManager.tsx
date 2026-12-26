'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { Plus, Pencil, Trash2, CircleAlert, CheckCircle2 } from 'lucide-react';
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
  EmptyState,
  FormField,
  InfoHint,
  Input,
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
  Tooltip,
} from '@iwana/ui';
import { DEFAULT_CATALOG_ITEM_VAT_TREATMENT, vatRateForTreatment } from '@iwana/shared';
import { OperationsLoadMore } from '@/components/operations/OperationsLoadMore';
import { CatalogStatusBadge } from '@/components/commercial/catalog/CatalogStatusBadge';
import {
  ApiError,
  COMMERCIAL_LIST_PAGE_SIZE,
  COMMERCIAL_PICKER_LIMIT,
  commercialApi,
  type CommercialListMeta,
  type CommercialListParams,
  type CreateTaxRuleApplicationDto,
  type TaxRule,
  type TaxDefinition,
  type TaxRuleApplication,
  type UpdateTaxRuleApplicationDto,
} from '@/lib/api-client';
import { portalActiveCountBadgeVariant } from '@/lib/portal-status-badge-rules';
import {
  TAX_SEGMENT_LABELS,
  TAX_TREATMENT_LABELS,
  TAX_TYPE_LABELS,
  resolveTaxLabel,
} from '@/components/commercial/commercial-labels';
import { formatTaxRatePercent } from '@/components/commercial/commercial-format';

const APPLICATION_RESOURCE = { singular: 'vinculación', plural: 'vinculaciones' } as const;

interface TaxApplicationRulesManagerProps {
  canEdit: boolean;
}

// Formulario local que unifica campos de create (vínculo / guiado) + update
interface AppFormState {
  taxRuleId?: string;
  taxDefinitionId?: string;
  treatment?: 'STANDARD' | 'EXEMPT' | 'EXCLUDED' | 'FIXED';
  rateOverride?: number | null;
  priority?: number;
  isActive?: boolean;
  /** Campos de alta guiada (regla nueva + vínculo) */
  taxType?: 'IVA' | 'RETENTION' | 'ICA';
  /** `undefined` = la persona no la tocó: se muestra la propuesta del tipo. */
  ratePercentage?: string;
}

type FormMode = 'link' | 'guided' | 'edit';

const INITIAL_FORM: AppFormState = {
  treatment: 'STANDARD',
  priority: 0,
  isActive: true,
  taxType: 'IVA',
};

/** Tasa que se propone por tipo; Retención e ICA no sugieren cifra. */
const proposedRate = (taxType: AppFormState['taxType']) =>
  taxType === 'IVA' ? vatRateForTreatment(DEFAULT_CATALOG_ITEM_VAT_TREATMENT).toFixed(2) : '';

/** Ícono de ayuda con popover click-to-open */
export function TaxApplicationRulesManager({ canEdit }: TaxApplicationRulesManagerProps) {
  const [applications, setApplications] = useState<TaxRuleApplication[]>([]);
  const [meta, setMeta] = useState<CommercialListMeta | null>(null);
  const [listParams, setListParams] = useState<CommercialListParams>({
    limit: COMMERCIAL_LIST_PAGE_SIZE,
  });
  const [rules, setRules] = useState<TaxRule[]>([]);
  const [definitions, setDefinitions] = useState<TaxDefinition[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [formMode, setFormMode] = useState<FormMode>('link');
  const [editTarget, setEditTarget] = useState<TaxRuleApplication | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TaxRuleApplication | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const panelTitleRef = useRef<HTMLHeadingElement | null>(null);
  const [form, setForm] = useState<AppFormState>(INITIAL_FORM);
  const [rateError, setRateError] = useState(false);
  const rateInputRef = useRef<HTMLInputElement | null>(null);
  const guidedRate = form.ratePercentage ?? proposedRate(form.taxType ?? 'IVA');

  const load = useCallback(async (params: CommercialListParams, append = false) => {
    // En append solo se marca loadingMore: la tabla permanece visible durante la paginación.
    if (append) {
      setLoadingMore(true);
    } else {
      setLoading(true);
    }
    setLoadError(null);
    try {
      const [appsResult, taxRules, taxDefs] = await Promise.all([
        commercialApi.listTaxRuleApplications(params),
        append
          ? Promise.resolve(null)
          : commercialApi.getTaxRules({ limit: COMMERCIAL_PICKER_LIMIT }),
        append
          ? Promise.resolve(null)
          : commercialApi.listTaxDefinitions({ isActive: true, limit: COMMERCIAL_PICKER_LIMIT }),
      ]);
      setApplications((prev) => (append ? [...prev, ...appsResult.data] : appsResult.data));
      setMeta(appsResult.meta);
      setListParams(params);
      if (!append && taxRules && taxDefs) {
        setRules(taxRules.data);
        setDefinitions(taxDefs.data);
      }
    } catch (err) {
      setLoadError(
        err instanceof ApiError ? err.message : 'No fue posible cargar las vinculaciones.',
      );
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, []);

  const handleLoadMore = () => {
    if (meta?.nextCursor) {
      void load({ ...listParams, cursor: meta.nextCursor }, true);
    }
  };

  useEffect(() => {
    void load({ limit: COMMERCIAL_LIST_PAGE_SIZE });
  }, [load]);

  const ruleName = (id: string) => {
    const r = rules.find((rule) => rule.id === id);
    if (!r) return 'Regla no disponible';
    const parts: string[] = [resolveTaxLabel(TAX_TYPE_LABELS, r.taxType)];
    if (r.ratePercentage) parts.push(`${formatTaxRatePercent(r.ratePercentage)}%`);
    if (r.stratumFrom !== null && r.stratumTo !== null)
      parts.push(`Estratos ${r.stratumFrom}–${r.stratumTo}`);
    else if (r.stratumFrom !== null) parts.push(`Estrato ≥ ${r.stratumFrom}`);
    else if (r.stratumTo !== null) parts.push(`Estrato ≤ ${r.stratumTo}`);
    if (r.customerSegment) {
      parts.push(resolveTaxLabel(TAX_SEGMENT_LABELS, r.customerSegment));
    }
    return parts.join(' · ');
  };
  const defName = (id: string) => {
    const d = definitions.find((def) => def.id === id);
    return d ? d.name : 'Definición no disponible';
  };

  function openPrimaryCreate() {
    if (rules.length === 0) {
      openGuidedCreateForm();
      return;
    }
    openCreateForm();
  }

  const activeApplicationsCount = applications.filter((app) => app.isActive).length;
  const isEditing = formMode === 'edit';
  const isGuided = formMode === 'guided';
  const showLoadErrorOnly = Boolean(loadError) && applications.length === 0 && !loading;
  const hasMore = meta?.nextCursor != null;
  const totalApplications = meta?.total ?? applications.length;

  function openCreateForm() {
    setEditTarget(null);
    setFormMode('link');
    setFormError(null);
    setRateError(false);
    setActionError(null);
    setSuccessMessage(null);
    setForm(INITIAL_FORM);
    setIsFormOpen(true);
  }

  function openGuidedCreateForm() {
    setEditTarget(null);
    setFormMode('guided');
    setFormError(null);
    setRateError(false);
    setActionError(null);
    setSuccessMessage(null);
    setForm(INITIAL_FORM);
    setIsFormOpen(true);
  }

  function openEditForm(app: TaxRuleApplication) {
    setEditTarget(app);
    setFormMode('edit');
    setFormError(null);
    setRateError(false);
    setActionError(null);
    setSuccessMessage(null);
    setForm({
      treatment: app.treatment,
      rateOverride: app.rateOverride ? Number(app.rateOverride) : null,
      priority: app.priority,
      isActive: app.isActive,
    });
    setIsFormOpen(true);
  }

  function handleFormOpenChange(nextOpen: boolean) {
    setIsFormOpen(nextOpen);
    if (!nextOpen) {
      setEditTarget(null);
      setFormMode('link');
      setFormError(null);
      setRateError(false);
      setForm(INITIAL_FORM);
    }
  }

  const handleCreate = async () => {
    if (!form.taxRuleId || !form.taxDefinitionId) return;
    setSaving(true);
    setFormError(null);
    try {
      const dto: CreateTaxRuleApplicationDto = {
        taxRuleId: form.taxRuleId,
        taxDefinitionId: form.taxDefinitionId,
        treatment: form.treatment ?? 'STANDARD',
        ...(form.rateOverride !== undefined ? { rateOverride: form.rateOverride } : {}),
        ...(form.priority !== undefined ? { priority: form.priority } : {}),
      };
      await commercialApi.createTaxRuleApplication(dto);
      handleFormOpenChange(false);
      await load({ limit: COMMERCIAL_LIST_PAGE_SIZE });
      setSuccessMessage('Vinculación creada.');
    } catch (err) {
      setFormError(
        err instanceof ApiError ? err.message : 'No pudimos crear el vínculo. Intenta de nuevo.',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleGuidedCreate = async () => {
    if (!form.taxDefinitionId || !form.taxType) return;
    const ratePercentage = guidedRate.trim();
    if (!ratePercentage) {
      setRateError(true);
      rateInputRef.current?.focus();
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const rule = await commercialApi.createTaxRule({
        taxType: form.taxType,
        ratePercentage,
        ...(form.priority !== undefined ? { priority: form.priority } : {}),
      });
      try {
        await commercialApi.createTaxRuleApplication({
          taxRuleId: rule.id,
          taxDefinitionId: form.taxDefinitionId,
          treatment: form.treatment ?? 'STANDARD',
          ...(form.rateOverride !== undefined ? { rateOverride: form.rateOverride } : {}),
          ...(form.priority !== undefined ? { priority: form.priority } : {}),
        });
      } catch (linkErr) {
        await load({ limit: COMMERCIAL_LIST_PAGE_SIZE });
        setFormError(
          linkErr instanceof ApiError
            ? `Regla creada, pero falló el vínculo: ${linkErr.message}. Usa «Nueva vinculación» para reintentar.`
            : 'Regla creada, pero falló el vínculo. Usa «Nueva vinculación» para reintentar.',
        );
        return;
      }
      handleFormOpenChange(false);
      await load({ limit: COMMERCIAL_LIST_PAGE_SIZE });
      setSuccessMessage('Regla y vinculación creadas.');
    } catch (err) {
      setFormError(
        err instanceof ApiError ? err.message : 'No pudimos crear la regla. Intenta de nuevo.',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleUpdate = async () => {
    if (!editTarget) return;
    setSaving(true);
    setFormError(null);
    try {
      const dto: UpdateTaxRuleApplicationDto = {};
      if (form.treatment !== undefined) dto.treatment = form.treatment;
      if (form.rateOverride !== undefined) dto.rateOverride = form.rateOverride;
      if (form.priority !== undefined) dto.priority = form.priority;
      if (form.isActive !== undefined) dto.isActive = form.isActive;
      await commercialApi.updateTaxRuleApplication(editTarget.id, dto);
      handleFormOpenChange(false);
      await load({ limit: COMMERCIAL_LIST_PAGE_SIZE });
      setSuccessMessage('Vinculación actualizada.');
    } catch (err) {
      setFormError(
        err instanceof ApiError ? err.message : 'No pudimos guardar el vínculo. Intenta de nuevo.',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setActionError(null);
    try {
      await commercialApi.deleteTaxRuleApplication(deleteTarget.id);
      setDeleteTarget(null);
      await load({ limit: COMMERCIAL_LIST_PAGE_SIZE });
      setSuccessMessage('Vinculación eliminada.');
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'No pudimos quitar este vínculo.');
    } finally {
      setDeleting(false);
    }
  };

  const successAlert = successMessage ? (
    <Alert variant="success" icon={<CheckCircle2 />} onClose={() => setSuccessMessage(null)}>
      <AlertTitle>Operación completada</AlertTitle>
      <AlertDescription>{successMessage}</AlertDescription>
    </Alert>
  ) : null;

  const rateLabel = (app: TaxRuleApplication) =>
    app.rateOverride !== null ? `${formatTaxRatePercent(app.rateOverride)}%` : '—';

  function renderRowActions(app: TaxRuleApplication) {
    return (
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Tooltip label="Editar" side="top">
          <Button
            type="button"
            variant="secondary"
            size="icon"
            aria-label={`Editar vinculación ${ruleName(app.taxRuleId)}`}
            onClick={() => openEditForm(app)}
          >
            <Pencil aria-hidden="true" />
          </Button>
        </Tooltip>
        <Tooltip label="Eliminar" side="top">
          <Button
            type="button"
            variant="softDestructive"
            size="icon"
            aria-label={`Eliminar vinculación ${ruleName(app.taxRuleId)}`}
            onClick={() => {
              setActionError(null);
              setDeleteTarget(app);
            }}
          >
            <Trash2 aria-hidden="true" />
          </Button>
        </Tooltip>
      </div>
    );
  }

  return (
    <Panel
      padding="none"
      titleRef={panelTitleRef}
      title="Aplicación de impuestos"
      description="Asocia cada regla tributaria con un impuesto del catálogo y define su prioridad."
      actions={
        <>
          <Badge variant={portalActiveCountBadgeVariant}>
            {activeApplicationsCount} activa{activeApplicationsCount === 1 ? '' : 's'}
          </Badge>
          {canEdit && (
            <Button onClick={openPrimaryCreate}>
              <Plus aria-hidden="true" />
              Nueva vinculación
            </Button>
          )}
        </>
      }
    >
      {loading ? (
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
                onClick={() => void load({ limit: COMMERCIAL_LIST_PAGE_SIZE })}
              >
                Reintentar
              </Button>
            }
          >
            <AlertTitle>No fue posible cargar las vinculaciones</AlertTitle>
            <AlertDescription>{loadError}</AlertDescription>
          </Alert>
        </div>
      ) : applications.length === 0 ? (
        <EmptyState
          variant="block"
          title="Sin vinculaciones"
          message={
            rules.length === 0
              ? 'Crea una regla tributaria y vincúlala a un impuesto del catálogo para activar el cálculo.'
              : 'Vincula una regla tributaria con un impuesto del catálogo para activar el cálculo.'
          }
          {...(canEdit
            ? {
                action: (
                  <Button onClick={openPrimaryCreate}>
                    <Plus aria-hidden="true" />
                    Nueva vinculación
                  </Button>
                ),
              }
            : {})}
        />
      ) : (
        <>
          {successAlert || (actionError && !deleteTarget) ? (
            <div className="space-y-3 px-4 pt-4 md:px-5">
              {successAlert}

              {actionError && !deleteTarget && (
                <Alert variant="error" icon={<CircleAlert />} onClose={() => setActionError(null)}>
                  <AlertTitle>No fue posible completar la acción</AlertTitle>
                  <AlertDescription>{actionError}</AlertDescription>
                </Alert>
              )}
            </div>
          ) : null}

          <TableResultsStrip
            loadMoreCount={{
              shown: hasMore ? applications.length : totalApplications,
              total: totalApplications,
              resource: APPLICATION_RESOURCE,
            }}
          />

          <Table
            caption="Vinculaciones de impuestos"
            fixedColumn="wide"
            className="@max-3xl/settings:hidden"
          >
            <TableHeader>
              <TableRow>
                <TableHead fixed>Regla</TableHead>
                <TableHead>Definición</TableHead>
                <TableHead>Tratamiento</TableHead>
                <TableHead align="right">Prioridad</TableHead>
                <TableHead align="right">Tasa</TableHead>
                <TableHead>Estado</TableHead>
                {canEdit && <TableHead align="right">Acciones</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {applications.map((app) => (
                <TableRow key={app.id} inactive={!app.isActive}>
                  <TableCell fixed>
                    <span className="font-medium">{ruleName(app.taxRuleId)}</span>
                  </TableCell>
                  <TableCell>{defName(app.taxDefinitionId)}</TableCell>
                  <TableCell>{resolveTaxLabel(TAX_TREATMENT_LABELS, app.treatment)}</TableCell>
                  <TableCell numeric>{app.priority}</TableCell>
                  <TableCell numeric>{rateLabel(app)}</TableCell>
                  <TableCell>
                    <CatalogStatusBadge isActive={app.isActive} feminine />
                  </TableCell>
                  {canEdit && <TableCell>{renderRowActions(app)}</TableCell>}
                </TableRow>
              ))}
            </TableBody>
          </Table>

          <DataList label="Vinculaciones de impuestos" className="md:block @3xl/settings:hidden">
            {applications.map((app) => (
              <DataListItem
                key={app.id}
                title={ruleName(app.taxRuleId)}
                subtitle={defName(app.taxDefinitionId)}
                actions={canEdit ? renderRowActions(app) : null}
                meta={<CatalogStatusBadge isActive={app.isActive} feminine />}
                fields={[
                  {
                    label: 'Tratamiento',
                    value: resolveTaxLabel(TAX_TREATMENT_LABELS, app.treatment),
                  },
                  { label: 'Prioridad', value: String(app.priority) },
                  { label: 'Tasa', value: rateLabel(app) },
                ]}
              />
            ))}
          </DataList>

          <OperationsLoadMore
            hasMore={hasMore}
            onLoadMore={handleLoadMore}
            loading={loadingMore}
            resourceLabel="vinculaciones"
            shown={applications.length}
            total={totalApplications}
          />
        </>
      )}

      <OperationalSidePeek
        open={isFormOpen}
        onOpenChange={(next) => {
          if (!next) handleFormOpenChange(false);
        }}
        busy={saving}
        returnFocusFallbackRef={panelTitleRef}
        eyebrow="Reglas"
        title={
          isEditing ? 'Editar vinculación' : isGuided ? 'Nueva regla y vínculo' : 'Vincular regla'
        }
        description={
          isEditing && editTarget
            ? `${ruleName(editTarget.taxRuleId)} → ${defName(editTarget.taxDefinitionId)}`
            : isGuided
              ? 'Crea la regla tributaria y la vincula a un impuesto del catálogo en un solo paso.'
              : 'Asocia una regla tributaria activa con un impuesto del catálogo.'
        }
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              disabled={saving}
              onClick={() => handleFormOpenChange(false)}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              onClick={() =>
                void (isEditing ? handleUpdate() : isGuided ? handleGuidedCreate() : handleCreate())
              }
              disabled={
                saving ||
                (isGuided
                  ? !form.taxDefinitionId || !form.taxType
                  : !isEditing && (!form.taxRuleId || !form.taxDefinitionId))
              }
              loading={saving}
            >
              {isEditing ? 'Guardar' : isGuided ? 'Crear y vincular' : 'Vincular'}
            </Button>
          </div>
        }
      >
        <div className="space-y-5">
          <section className="space-y-4">
            {!isEditing && isGuided && (
              <>
                <FormField
                  label="Tipo de tributo"
                  required
                  labelAdornment={
                    <InfoHint label="Ayuda sobre tipo de tributo">
                      <p className="text-xs">Tipo de la regla (IVA, retención o ICA).</p>
                    </InfoHint>
                  }
                >
                  <Select
                    value={form.taxType ?? 'IVA'}
                    onChange={(e) => {
                      const v = e.target.value as 'IVA' | 'RETENTION' | 'ICA';
                      setRateError(false);
                      setForm((f) => ({ ...f, taxType: v }));
                    }}
                  >
                    <option value="IVA">IVA</option>
                    <option value="RETENTION">Retención</option>
                    <option value="ICA">ICA</option>
                  </Select>
                </FormField>

                <div>
                  <Input
                    ref={rateInputRef}
                    label="Tasa (%)"
                    requiredIndicator
                    value={guidedRate}
                    error={rateError ? 'Escribe la tasa de la regla.' : undefined}
                    errorOrigin="submit"
                    onChange={(e) => {
                      setRateError(false);
                      setForm((f) => ({ ...f, ratePercentage: e.target.value }));
                    }}
                  />
                </div>
                {rules.length > 0 ? (
                  <Button
                    type="button"
                    variant="link"
                    onClick={() => {
                      setFormMode('link');
                      setForm(INITIAL_FORM);
                      setFormError(null);
                      setRateError(false);
                    }}
                  >
                    Usar una regla existente
                  </Button>
                ) : null}
              </>
            )}

            {!isEditing && !isGuided && (
              <>
                <FormField
                  label="Regla tributaria"
                  required
                  labelAdornment={
                    <InfoHint label="Ayuda sobre regla tributaria">
                      <p className="text-xs">
                        Regla que define el <strong>tipo de tributo</strong> aplicable según el
                        contexto (ej: IVA ventas residencial). Solo se muestran reglas activas.
                      </p>
                    </InfoHint>
                  }
                >
                  <Select
                    value={form.taxRuleId ?? ''}
                    onChange={(e) => {
                      const v = e.target.value;
                      setForm((f) => ({ ...f, taxRuleId: v }) as AppFormState);
                    }}
                  >
                    <option value="">Selecciona una regla…</option>
                    {rules
                      .filter((r) => r.isActive)
                      .map((r) => (
                        <option key={r.id} value={r.id}>
                          {ruleName(r.id)}
                        </option>
                      ))}
                  </Select>
                </FormField>
                <Button
                  type="button"
                  variant="link"
                  onClick={() => {
                    setFormMode('guided');
                    setForm(INITIAL_FORM);
                    setFormError(null);
                    setRateError(false);
                  }}
                >
                  Crear regla nueva y vincular
                </Button>
              </>
            )}

            {!isEditing && (
              <FormField
                label="Definición"
                required
                labelAdornment={
                  <InfoHint label="Ayuda sobre definición">
                    <p className="text-xs">
                      Impuesto del catálogo que se aplicará cuando la regla coincida (ej: IVA
                      estándar). Solo se muestran definiciones activas.
                    </p>
                  </InfoHint>
                }
              >
                <Select
                  value={form.taxDefinitionId ?? ''}
                  onChange={(e) => {
                    const v = e.target.value;
                    setForm((f) => ({ ...f, taxDefinitionId: v }) as AppFormState);
                  }}
                >
                  <option value="">Selecciona una definición…</option>
                  {definitions.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </Select>
              </FormField>
            )}

            <FormField
              label="Tratamiento"
              labelAdornment={
                <InfoHint label="Ayuda sobre tratamiento">
                  <ul className="list-disc space-y-1 pl-4 text-xs">
                    <li>
                      <strong>Estándar</strong> — Se cobra sobre la base gravable
                    </li>
                    <li>
                      <strong>Exento</strong> — Tasa cero; debe declararse
                    </li>
                    <li>
                      <strong>Excluido</strong> — No genera el hecho gravable
                    </li>
                    <li>
                      <strong>Fija</strong> — Monto fijo sin importar la base
                    </li>
                  </ul>
                </InfoHint>
              }
            >
              <Select
                value={form.treatment ?? 'STANDARD'}
                onChange={(e) => {
                  const v = e.target.value as AppFormState['treatment'];
                  setForm((f) => ({ ...f, treatment: v }) as AppFormState);
                }}
              >
                <option value="STANDARD">Estándar</option>
                <option value="EXEMPT">Exento</option>
                <option value="EXCLUDED">Excluido</option>
                <option value="FIXED">Fija</option>
              </Select>
            </FormField>

            <Input
              label="Tasa (%)"
              helperText="Tasa específica para esta vinculación. Déjala vacía para usar la tasa de la definición."
              placeholder="Ej. 5"
              type="number"
              step="0.01"
              min="0"
              max="100"
              value={form.rateOverride ?? ''}
              onChange={(e) => {
                const v = e.target.value ? Number(e.target.value) : null;
                setForm((f) => ({ ...f, rateOverride: v }) as AppFormState);
              }}
            />

            <Input
              label="Prioridad"
              helperText="Orden cuando varias reglas aplican a la vez. Menor número = mayor prioridad."
              placeholder="0"
              type="number"
              min="0"
              value={form.priority ?? 0}
              onChange={(e) => {
                const v = Number(e.target.value);
                setForm((f) => ({ ...f, priority: v }) as AppFormState);
              }}
            />

            {isEditing && (
              <CheckboxCard
                label="Activa"
                description="Disponible para el cálculo de impuestos."
                checked={form.isActive ?? true}
                onChange={(event) =>
                  setForm((f) => ({ ...f, isActive: event.target.checked }) as AppFormState)
                }
              />
            )}
          </section>

          {formError && (
            <Alert variant="error" icon={<CircleAlert />}>
              <AlertTitle>
                {isEditing ? 'No fue posible guardar' : 'No fue posible vincular'}
              </AlertTitle>
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          )}
        </div>
      </OperationalSidePeek>

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteTarget(null);
            setActionError(null);
          }
        }}
        title="Eliminar vínculo"
        description={
          <>
            ¿Eliminar la regla de aplicación entre{' '}
            <strong>{deleteTarget && ruleName(deleteTarget.taxRuleId)}</strong> y{' '}
            <strong>{deleteTarget && defName(deleteTarget.taxDefinitionId)}</strong>?
          </>
        }
        confirmLabel="Eliminar"
        tone="destructive"
        loading={deleting}
        onConfirm={() => void handleDelete()}
      >
        {actionError ? (
          <Alert variant="error" icon={<CircleAlert />}>
            <AlertTitle>No fue posible eliminar</AlertTitle>
            <AlertDescription>{actionError}</AlertDescription>
          </Alert>
        ) : null}
      </ConfirmDialog>
    </Panel>
  );
}
