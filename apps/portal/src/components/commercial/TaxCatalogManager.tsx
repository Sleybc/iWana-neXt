'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { Plus, Pencil, Trash2, Lock, HelpCircle, CircleAlert, CheckCircle2 } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  ConfirmDialog,
  DataList,
  DataListItem,
  EmptyState,
  FormField,
  Input,
  OperationalSidePeek,
  Panel,
  Popover,
  PopoverContent,
  PopoverTrigger,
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
import { OperationsLoadMore } from '@/components/operations/OperationsLoadMore';
import {
  ApiError,
  COMMERCIAL_LIST_PAGE_SIZE,
  commercialApi,
  type CommercialListMeta,
  type CommercialListParams,
  type CreateTaxDefinitionDto,
  type TaxDefinition,
  type UpdateTaxDefinitionDto,
} from '@/lib/api-client';
import { EMPTY_LIST_META } from '@/lib/list-meta';
import {
  TAX_CATEGORY_LABELS,
  TAX_CONTEXT_LABELS,
  TAX_JURISDICTION_LABELS,
  TAX_TREATMENT_LABELS,
  resolveTaxLabel,
} from '@/components/commercial/commercial-labels';
import { formatTaxRatePercent } from '@/components/commercial/commercial-format';

// ── Tooltip de ayuda reutilizable ─────────────────────────────────────────────

function HelpPopover({ children }: { children: React.ReactNode }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Ayuda">
          <HelpCircle aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent>{children}</PopoverContent>
    </Popover>
  );
}

const TAX_RESOURCE = { singular: 'definición', plural: 'definiciones' } as const;

interface TaxCatalogManagerProps {
  canEdit: boolean;
  /** Borrar tiene su propia clave (`taxation.definitions.delete`); no se deduce de `canEdit`. */
  canDelete: boolean;
}

// Formulario local con todos los campos posibles (crear + editar)
interface TaxDefFormState {
  code?: string | undefined;
  name?: string | undefined;
  category?: ('VAT' | 'WITHHOLDING' | 'STAMP' | 'MUNICIPAL' | 'OTHER') | undefined;
  jurisdictionLevel?: ('NATIONAL' | 'DEPARTMENT' | 'MUNICIPAL') | undefined;
  baseRate?: number | undefined;
  treatment?: ('STANDARD' | 'EXEMPT' | 'EXCLUDED' | 'FIXED') | undefined;
  context?: ('SALES' | 'PURCHASE' | 'BOTH') | undefined;
  notes?: string | undefined;
}

interface FormErrors {
  code?: string;
  name?: string;
}

const INITIAL_FORM: TaxDefFormState = {
  category: 'VAT',
  jurisdictionLevel: 'NATIONAL',
  treatment: 'STANDARD',
  context: 'BOTH',
};

const TAX_CODE_ALLOWED_PATTERN = /^[A-Z0-9_]+$/;

function normalizeTaxCode(value: string): string {
  return value
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, '_')
    .replace(/_+/g, '_');
}

export function TaxCatalogManager({ canEdit, canDelete }: TaxCatalogManagerProps) {
  const showActions = canEdit || canDelete;
  const [definitions, setDefinitions] = useState<TaxDefinition[]>([]);
  const [meta, setMeta] = useState<CommercialListMeta | null>(null);
  const [listParams, setListParams] = useState<CommercialListParams>({
    limit: COMMERCIAL_LIST_PAGE_SIZE,
    isActive: true,
  });
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingTarget, setEditingTarget] = useState<TaxDefinition | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TaxDefinition | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const panelTitleRef = useRef<HTMLHeadingElement | null>(null);
  const [form, setForm] = useState<TaxDefFormState>(INITIAL_FORM);
  const [formErrors, setFormErrors] = useState<FormErrors>({});

  // true = código generado automáticamente desde el nombre; false = editado manualmente
  const codeAutoRef = useRef(true);

  const refreshParams: CommercialListParams = {
    limit: COMMERCIAL_LIST_PAGE_SIZE,
    isActive: true,
  };

  const loadDefinitions = useCallback(async (params: CommercialListParams, append = false) => {
    if (append) {
      setLoadingMore(true);
    } else {
      setLoading(true);
    }
    setLoadError(null);
    try {
      const result = await commercialApi.listTaxDefinitions({
        ...params,
        limit: params.limit ?? COMMERCIAL_LIST_PAGE_SIZE,
        isActive: params.isActive ?? true,
      });
      const page = result.data ?? [];
      setDefinitions((prev) => (append ? [...prev, ...page] : page));
      setMeta(result.meta ?? { ...EMPTY_LIST_META, nextCursor: null, total: page.length });
      setListParams(params);
    } catch (err) {
      setLoadError(
        err instanceof ApiError
          ? err.message
          : 'No fue posible cargar el catálogo de impuestos. Intenta de nuevo.',
      );
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, []);

  const handleLoadMore = () => {
    if (meta?.nextCursor) {
      void loadDefinitions({ ...listParams, cursor: meta.nextCursor }, true);
    }
  };

  useEffect(() => {
    void loadDefinitions({ limit: COMMERCIAL_LIST_PAGE_SIZE, isActive: true });
  }, [loadDefinitions]);

  function openCreateForm() {
    setEditingTarget(null);
    setFormError(null);
    setActionError(null);
    setSuccessMessage(null);
    setFormErrors({});
    codeAutoRef.current = true;
    setForm(INITIAL_FORM);
    setIsFormOpen(true);
  }

  function openEditForm(def: TaxDefinition) {
    setEditingTarget(def);
    setFormError(null);
    setActionError(null);
    setSuccessMessage(null);
    setFormErrors({});
    setForm({
      name: def.name,
      baseRate: def.baseRate ? Number(def.baseRate) : undefined,
      treatment: def.treatment,
      context: def.context,
      notes: def.notes ?? undefined,
    });
    setIsFormOpen(true);
  }

  function handleFormOpenChange(nextOpen: boolean) {
    setIsFormOpen(nextOpen);
    if (!nextOpen) {
      setEditingTarget(null);
      setFormError(null);
      setFormErrors({});
      setForm(INITIAL_FORM);
      codeAutoRef.current = true;
    }
  }

  const handleCreate = async () => {
    const code = form.code ? normalizeTaxCode(form.code) : '';
    const name = form.name?.trim() ?? '';

    const errors: FormErrors = {};
    if (!name) errors.name = 'El nombre es obligatorio.';
    if (!code) errors.code = 'El código es obligatorio.';
    else if (!TAX_CODE_ALLOWED_PATTERN.test(code))
      errors.code = 'Solo mayúsculas, dígitos y guion bajo (ej: ICA_BOGOTA).';
    if (Object.keys(errors).length > 0) {
      setFormErrors(errors);
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      const payload: CreateTaxDefinitionDto = {
        code,
        name,
        category: form.category ?? 'VAT',
        jurisdictionLevel: form.jurisdictionLevel ?? 'NATIONAL',
        treatment: form.treatment ?? 'STANDARD',
        context: form.context ?? 'BOTH',
        ...(form.baseRate !== undefined && !Number.isNaN(form.baseRate)
          ? { baseRate: form.baseRate }
          : {}),
        ...(form.notes?.trim() ? { notes: form.notes.trim() } : {}),
      };

      await commercialApi.createTaxDefinition(payload);
      handleFormOpenChange(false);
      await loadDefinitions(refreshParams);
      setSuccessMessage('Definición tributaria creada.');
    } catch (err) {
      setFormError(
        err instanceof ApiError
          ? err.message
          : 'No fue posible crear la definición. Intenta de nuevo.',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleUpdate = async () => {
    if (!editingTarget) return;
    setSaving(true);
    setFormError(null);
    try {
      const patch: UpdateTaxDefinitionDto = {};
      if (form.name !== undefined) patch.name = form.name;
      if (form.baseRate !== undefined) patch.baseRate = form.baseRate;
      if (form.treatment !== undefined) patch.treatment = form.treatment;
      if (form.context !== undefined) patch.context = form.context;
      if (form.notes !== undefined) patch.notes = form.notes;
      await commercialApi.updateTaxDefinition(editingTarget.id, patch);
      handleFormOpenChange(false);
      await loadDefinitions(refreshParams);
      setSuccessMessage('Definición tributaria actualizada.');
    } catch (err) {
      setFormError(
        err instanceof ApiError
          ? err.message
          : 'No fue posible actualizar la definición. Intenta de nuevo.',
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
      await commercialApi.deleteTaxDefinition(deleteTarget.id);
      setDeleteTarget(null);
      await loadDefinitions(refreshParams);
      setSuccessMessage('Definición tributaria eliminada.');
    } catch (err) {
      setActionError(
        err instanceof ApiError
          ? err.message
          : 'No fue posible eliminar la definición. Intenta de nuevo.',
      );
    } finally {
      setDeleting(false);
    }
  };

  const showLoadErrorOnly = Boolean(loadError) && definitions.length === 0 && !loading;
  const isEditing = Boolean(editingTarget);
  const hasMore = meta?.nextCursor != null;
  const totalDefinitions = meta?.total ?? definitions.length;

  const successAlert = successMessage ? (
    <Alert variant="success" icon={<CheckCircle2 />} onClose={() => setSuccessMessage(null)}>
      <AlertTitle>Operación completada</AlertTitle>
      <AlertDescription>{successMessage}</AlertDescription>
    </Alert>
  ) : null;

  const rateLabel = (def: TaxDefinition) =>
    def.baseRate !== null ? `${formatTaxRatePercent(def.baseRate)}%` : '—';

  const definitionName = (def: TaxDefinition) => (
    <span className="flex items-center gap-2">
      {def.origin === 'SYSTEM' && (
        <Lock
          className="size-3.5 shrink-0 text-iwana-neutral-700 dark:text-iwana-neutral-400"
          aria-label="Definición incluida por el sistema"
        />
      )}
      <span className="font-medium">{def.name}</span>
    </span>
  );

  function renderRowActions(def: TaxDefinition) {
    return (
      <div className="flex flex-wrap items-center justify-end gap-2">
        {canEdit && (
          <Tooltip label="Editar" side="top">
            <Button
              type="button"
              variant="secondary"
              size="icon"
              aria-label={`Editar definición tributaria ${def.name}`}
              onClick={() => openEditForm(def)}
            >
              <Pencil aria-hidden="true" />
            </Button>
          </Tooltip>
        )}
        {canDelete && (
          <Tooltip label="Eliminar" side="top">
            <Button
              type="button"
              variant="softDestructive"
              size="icon"
              aria-label={`Eliminar definición tributaria ${def.name}`}
              onClick={() => {
                setActionError(null);
                setDeleteTarget(def);
              }}
            >
              <Trash2 aria-hidden="true" />
            </Button>
          </Tooltip>
        )}
      </div>
    );
  }

  return (
    <Panel
      padding="none"
      titleRef={panelTitleRef}
      title="Impuestos"
      description="Consulta y administra definiciones tributarias de tu empresa (lectura y edición según origen)."
      actions={
        canEdit ? (
          <Button onClick={openCreateForm}>
            <Plus aria-hidden="true" />
            Nueva definición
          </Button>
        ) : undefined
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
                onClick={() => void loadDefinitions(refreshParams)}
              >
                Reintentar
              </Button>
            }
          >
            <AlertTitle>No fue posible cargar el catálogo</AlertTitle>
            <AlertDescription>{loadError}</AlertDescription>
          </Alert>
        </div>
      ) : definitions.length === 0 ? (
        <EmptyState
          variant="block"
          title="Sin definiciones tributarias"
          message='Usa "Nueva definición" para registrar impuestos operativos de tu empresa.'
          {...(canEdit
            ? {
                action: (
                  <Button onClick={openCreateForm}>
                    <Plus aria-hidden="true" />
                    Nueva definición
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
              shown: hasMore ? definitions.length : totalDefinitions,
              total: totalDefinitions,
              resource: TAX_RESOURCE,
            }}
          />

          <Table caption="Definiciones tributarias" fixedColumn="wide" className="max-md:hidden">
            <TableHeader>
              <TableRow>
                <TableHead fixed>Definición</TableHead>
                <TableHead>Categoría</TableHead>
                <TableHead>Jurisdicción</TableHead>
                <TableHead>Tratamiento</TableHead>
                <TableHead>Contexto</TableHead>
                <TableHead align="right">Tasa</TableHead>
                {showActions && <TableHead align="right">Acciones</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {definitions.map((def) => (
                <TableRow key={def.id}>
                  <TableCell fixed>{definitionName(def)}</TableCell>
                  <TableCell>
                    <Badge variant="primary">
                      {resolveTaxLabel(TAX_CATEGORY_LABELS, def.category)}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    {resolveTaxLabel(TAX_JURISDICTION_LABELS, def.jurisdictionLevel)}
                  </TableCell>
                  <TableCell>{resolveTaxLabel(TAX_TREATMENT_LABELS, def.treatment)}</TableCell>
                  <TableCell>{resolveTaxLabel(TAX_CONTEXT_LABELS, def.context)}</TableCell>
                  <TableCell numeric>{rateLabel(def)}</TableCell>
                  {showActions && <TableCell>{renderRowActions(def)}</TableCell>}
                </TableRow>
              ))}
            </TableBody>
          </Table>

          <DataList label="Definiciones tributarias">
            {definitions.map((def) => (
              <DataListItem
                key={def.id}
                title={definitionName(def)}
                actions={showActions ? renderRowActions(def) : null}
                meta={
                  <Badge variant="primary">
                    {resolveTaxLabel(TAX_CATEGORY_LABELS, def.category)}
                  </Badge>
                }
                fields={[
                  {
                    label: 'Jurisdicción',
                    value: resolveTaxLabel(TAX_JURISDICTION_LABELS, def.jurisdictionLevel),
                  },
                  {
                    label: 'Tratamiento',
                    value: resolveTaxLabel(TAX_TREATMENT_LABELS, def.treatment),
                  },
                  { label: 'Contexto', value: resolveTaxLabel(TAX_CONTEXT_LABELS, def.context) },
                  { label: 'Tasa', value: rateLabel(def) },
                ]}
              />
            ))}
          </DataList>

          <OperationsLoadMore
            hasMore={hasMore}
            onLoadMore={handleLoadMore}
            loading={loadingMore}
            resourceLabel="definiciones"
            shown={definitions.length}
            total={totalDefinitions}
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
        title={isEditing ? 'Editar definición tributaria' : 'Nueva definición tributaria'}
        description={
          isEditing
            ? `Modifica los campos editables de ${editingTarget?.name}. El código y la categoría no se pueden cambiar.`
            : 'Crea un impuesto o contribución personalizada para esta empresa.'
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
              onClick={() => void (isEditing ? handleUpdate() : handleCreate())}
              loading={saving}
            >
              {isEditing ? 'Guardar' : 'Crear definición'}
            </Button>
          </div>
        }
      >
        <div className="space-y-5">
          {!isEditing && (
            <section className="space-y-4">
              <div>
                <p className="portal-eyebrow">Identificación</p>
                <p className="mt-1 text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                  Nombre legible y código interno único del tributo.
                </p>
              </div>

              <Input
                label="Nombre"
                requiredIndicator
                helperText="Nombre legible del tributo, p. ej. «ICA Bogotá» o «IVA estándar 19%»."
                placeholder="Ej. ICA Bogotá"
                value={form.name ?? ''}
                error={formErrors.name}
                onChange={(e) => {
                  const v = e.target.value;
                  setForm((f) => {
                    const next: TaxDefFormState = { ...f, name: v };
                    if (codeAutoRef.current) {
                      next.code = normalizeTaxCode(v);
                    }
                    return next;
                  });
                  if (formErrors.name) setFormErrors(({ name: _n, ...rest }) => rest);
                }}
              />

              <Input
                label="Código interno"
                requiredIndicator
                helperText={
                  codeAutoRef.current
                    ? 'Generado automáticamente desde el nombre. Puedes editarlo si necesitas un código específico.'
                    : 'Identificador único en MAYÚSCULAS. Solo letras, números y guion bajo.'
                }
                placeholder="Ej. ICA_BOGOTA"
                value={form.code ?? ''}
                error={formErrors.code}
                endAdornment={
                  codeAutoRef.current && (form.code ?? '').length > 0 ? (
                    <Badge variant="info">Auto</Badge>
                  ) : undefined
                }
                onChange={(e) => {
                  codeAutoRef.current = false;
                  const v = normalizeTaxCode(e.target.value);
                  setForm((f) => ({ ...f, code: v }));
                  if (formErrors.code) setFormErrors(({ code: _c, ...rest }) => rest);
                }}
              />
            </section>
          )}

          <section className="space-y-4">
            <div>
              <p className="portal-eyebrow">Configuración fiscal</p>
              <p className="mt-1 text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                {isEditing
                  ? 'Actualiza tasa, tratamiento, contexto y notas operativas.'
                  : 'Define categoría, jurisdicción y cómo se aplica el tributo.'}
              </p>
            </div>

            {isEditing ? (
              <Input
                label="Nombre"
                helperText="Nombre legible del tributo."
                placeholder="Nombre"
                value={form.name ?? ''}
                onChange={(e) => {
                  const v = e.target.value;
                  setForm((f) => ({ ...f, name: v }));
                }}
              />
            ) : (
              <>
                <FormField
                  label="Categoría"
                  labelAdornment={
                    <HelpPopover>
                      <p className="mb-1 font-semibold">Tipos de categoría</p>
                      <ul className="list-disc space-y-1 pl-4 text-xs">
                        <li>
                          <strong>IVA</strong> — Impuesto al Valor Agregado (ventas de servicios y
                          bienes)
                        </li>
                        <li>
                          <strong>Retención</strong> — Retención en la fuente sobre pagos
                        </li>
                        <li>
                          <strong>Estampilla</strong> — Gravamen departamental o municipal sobre
                          contratos
                        </li>
                        <li>
                          <strong>Municipal</strong> — ICA u otro impuesto de industria y comercio
                          local
                        </li>
                        <li>
                          <strong>Otro</strong> — Contribuciones no clasificadas en las categorías
                          anteriores
                        </li>
                      </ul>
                    </HelpPopover>
                  }
                >
                  <Select
                    value={form.category}
                    onChange={(e) => {
                      const v = e.target.value as TaxDefFormState['category'];
                      setForm((f) => ({ ...f, category: v }));
                    }}
                  >
                    <option value="VAT">IVA</option>
                    <option value="WITHHOLDING">Retención</option>
                    <option value="STAMP">Estampilla</option>
                    <option value="MUNICIPAL">Municipal</option>
                    <option value="OTHER">Otro</option>
                  </Select>
                </FormField>

                <FormField
                  label="Jurisdicción"
                  labelAdornment={
                    <HelpPopover>
                      <p className="mb-1 font-semibold">¿Dónde aplica este tributo?</p>
                      <ul className="list-disc space-y-1 pl-4 text-xs">
                        <li>
                          <strong>Nacional</strong> — Aplica en todo el territorio (ej: IVA 19%)
                        </li>
                        <li>
                          <strong>Departamental</strong> — Aplica en un departamento específico
                        </li>
                        <li>
                          <strong>Municipal</strong> — Aplica en un municipio concreto (ej: ICA
                          Bogotá)
                        </li>
                      </ul>
                    </HelpPopover>
                  }
                >
                  <Select
                    value={form.jurisdictionLevel}
                    onChange={(e) => {
                      const v = e.target.value as TaxDefFormState['jurisdictionLevel'];
                      setForm((f) => ({ ...f, jurisdictionLevel: v }));
                    }}
                  >
                    <option value="NATIONAL">Nacional</option>
                    <option value="DEPARTMENT">Departamental</option>
                    <option value="MUNICIPAL">Municipal</option>
                  </Select>
                </FormField>
              </>
            )}

            <Input
              label="Tasa base (%)"
              helperText={
                isEditing
                  ? 'Porcentaje estándar. Déjalo vacío si varía por suscriptor.'
                  : 'Porcentaje estándar del tributo. Déjalo vacío si la tasa varía por suscriptor o se define caso a caso.'
              }
              placeholder="Ej. 19"
              type="number"
              step="0.01"
              min="0"
              max="100"
              value={form.baseRate ?? ''}
              onChange={(e) => {
                const v = e.target.value ? Number(e.target.value) : undefined;
                setForm((f) => ({ ...f, baseRate: v }));
              }}
            />

            <FormField
              label="Tratamiento"
              labelAdornment={
                <HelpPopover>
                  <p className="mb-1 font-semibold">¿Cómo se aplica este tributo?</p>
                  <ul className="list-disc space-y-1 pl-4 text-xs">
                    <li>
                      <strong>Estándar</strong> — Se cobra sobre la base gravable a la tasa definida
                    </li>
                    <li>
                      <strong>Exento</strong> — La operación existe pero tiene tasa cero (debe
                      declararse)
                    </li>
                    <li>
                      <strong>Excluido</strong> — La operación no está en el hecho generador; no
                      aplica
                    </li>
                    <li>
                      <strong>Fija</strong> — Monto fijo sin importar la base (ej: estampilla por
                      contrato)
                    </li>
                  </ul>
                </HelpPopover>
              }
            >
              <Select
                value={form.treatment}
                onChange={(e) => {
                  const v = e.target.value as TaxDefFormState['treatment'];
                  setForm((f) => ({ ...f, treatment: v }));
                }}
              >
                <option value="STANDARD">Estándar</option>
                <option value="EXEMPT">Exento</option>
                <option value="EXCLUDED">Excluido</option>
                <option value="FIXED">Fija</option>
              </Select>
            </FormField>

            <FormField
              label="Contexto de aplicación"
              labelAdornment={
                <HelpPopover>
                  <p className="text-xs">
                    Define si el tributo aplica a facturas de <strong>ventas</strong> (emitidas al
                    cliente), de <strong>compras</strong> (recibidas de proveedores) o en{' '}
                    <strong>ambos</strong> flujos.
                  </p>
                </HelpPopover>
              }
            >
              <Select
                value={form.context}
                onChange={(e) => {
                  const v = e.target.value as TaxDefFormState['context'];
                  setForm((f) => ({ ...f, context: v }));
                }}
              >
                <option value="BOTH">Ambos (ventas y compras)</option>
                <option value="SALES">Solo ventas</option>
                <option value="PURCHASE">Solo compras</option>
              </Select>
            </FormField>

            <Input
              label="Notas"
              helperText="Información adicional visible en el catálogo, p. ej. «Aplica a estratos 3 y 4»."
              placeholder="Opcional"
              value={form.notes ?? ''}
              onChange={(e) => {
                const v = e.target.value || undefined;
                setForm((f) => ({ ...f, notes: v }));
              }}
            />
          </section>

          {formError && (
            <Alert variant="error" icon={<CircleAlert />}>
              <AlertTitle>
                {isEditing ? 'No fue posible guardar' : 'No fue posible crear'}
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
        title="Eliminar definición"
        description={
          <>
            ¿Eliminar <strong>{deleteTarget?.name}</strong>? Esta acción es irreversible.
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
