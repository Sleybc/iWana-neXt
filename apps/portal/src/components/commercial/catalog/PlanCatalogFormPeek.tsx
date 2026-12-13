'use client';

import type {
  Control,
  FieldErrors,
  UseFormHandleSubmit,
  UseFormRegister,
  UseFormSetValue,
} from 'react-hook-form';
import { Controller } from 'react-hook-form';
import type { RefObject } from 'react';
import { CheckCircle2, ChevronDown, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Checkbox,
  Input,
  OperationalSidePeek,
  RadioCardGroup,
  Select,
  cn,
  interactiveFocusClassName,
  useMarkTouched,
} from '@iwana/ui';
import { CatalogVatTreatmentField } from './CatalogVatTreatmentField';
import type { PlanCatalogItem } from '@/lib/api-client';
import {
  normalizeTechnologyName,
  type PlanFormValues,
  type SpeedMode,
} from '@/components/commercial/catalog/plan-catalog-helpers';
import {
  NETWORK_TYPE_OPTIONS,
  VAT_CONCEPT_OPTIONS,
  vatConceptNotice,
} from '@/components/commercial/catalog/catalog-tax-options';
import { PortalBlockedActionHint } from '@/components/shared/PortalBlockedActionHint';

const SPEED_MODE_OPTIONS = [
  { value: 'SYMMETRIC' as const, label: 'Simétrica' },
  { value: 'ASYMMETRIC' as const, label: 'Asimétrica' },
];

/** Selector controlado de modalidad de velocidad. */
function SpeedModeRadioGroup({
  value,
  onChange,
  disabled,
}: {
  value: SpeedMode;
  onChange: (value: SpeedMode) => void;
  disabled: boolean;
}) {
  return (
    <RadioCardGroup
      legend="Modalidad de velocidad"
      name="plan-speed-mode"
      value={value}
      onChange={(nextValue) => onChange(nextValue as SpeedMode)}
      disabled={disabled}
      density="compact"
      options={SPEED_MODE_OPTIONS.map((option) => ({ value: option.value, title: option.label }))}
    />
  );
}

export interface PlanCatalogFormPeekProps {
  open: boolean;
  onClose: () => void;
  /** Destino del foco al cerrar cuando el panel se abrió sin un control de origen (enlace profundo). */
  returnFocusFallbackRef?: RefObject<HTMLElement | null> | undefined;
  /** Estructura del plan (`commercial.catalog.manage`). */
  canEdit: boolean;
  /** Precio y valor de instalación (`commercial.pricing.manage`); por defecto sigue a `canEdit`. */
  canEditPrice?: boolean | undefined;
  editingPlan: PlanCatalogItem | null;
  editingPlanId: string | null;
  deletingPlanId: string | null;
  serverMessage: string | null;
  control: Control<PlanFormValues>;
  register: UseFormRegister<PlanFormValues>;
  handleSubmit: UseFormHandleSubmit<PlanFormValues>;
  setValue: UseFormSetValue<PlanFormValues>;
  onSubmit: (values: PlanFormValues) => Promise<void>;
  errors: FieldErrors<PlanFormValues>;
  isSubmitting: boolean;
  speedMode: SpeedMode;
  installationEnabled: boolean;
  selectTechnologyOptions: string[];
  effectiveTechnologyOptions: string[];
  technologiesInActivePlans: Set<string>;
  technologyDraft: string;
  setTechnologyDraft: (value: string) => void;
  editingTechnologyOriginal: string | null;
  setEditingTechnologyOriginal: (value: string | null) => void;
  editingTechnologyDraft: string;
  setEditingTechnologyDraft: (value: string) => void;
  onAddTechnology: () => void;
  onStartEditTechnology: (technology: string) => void;
  onSaveEditedTechnology: () => void;
  onDeleteTechnology: (technology: string) => void;
  onRequestDelete: () => void;
}

/** Dentro del peek: elegir una tecnología cambia el valor del formulario sin despachar `input`, así que marca la capa (§3.16, req. 5). */
function UseTechnologyButton({
  technology,
  disabled,
  onUse,
}: {
  technology: string;
  disabled: boolean;
  onUse: () => void;
}) {
  const markTouched = useMarkTouched();
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      disabled={disabled}
      onClick={() => {
        markTouched();
        onUse();
      }}
      aria-label={`Usar tecnología ${technology}`}
    >
      {technology}
    </Button>
  );
}

export function PlanCatalogFormPeek({
  open,
  onClose,
  returnFocusFallbackRef,
  canEdit,
  canEditPrice = canEdit,
  editingPlan,
  editingPlanId,
  deletingPlanId,
  serverMessage,
  control,
  register,
  handleSubmit,
  setValue,
  onSubmit,
  errors,
  isSubmitting,
  speedMode,
  installationEnabled,
  selectTechnologyOptions,
  effectiveTechnologyOptions,
  technologiesInActivePlans,
  technologyDraft,
  setTechnologyDraft,
  editingTechnologyOriginal,
  setEditingTechnologyOriginal,
  editingTechnologyDraft,
  setEditingTechnologyDraft,
  onAddTechnology,
  onStartEditTechnology,
  onSaveEditedTechnology,
  onDeleteTechnology,
  onRequestDelete,
}: PlanCatalogFormPeekProps) {
  return (
    <OperationalSidePeek
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      busy={isSubmitting}
      {...(returnFocusFallbackRef ? { returnFocusFallbackRef } : {})}
      eyebrow="Catálogo comercial"
      title={editingPlan ? `Editar plan: ${editingPlan.name}` : 'Nuevo plan'}
      description={
        editingPlan
          ? 'Actualiza velocidad, precio e instalación del plan.'
          : 'Registra nombre, tecnología, velocidad y precio del plan.'
      }
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            type="button"
            variant="ghost"
            disabled={isSubmitting || (deletingPlanId !== null && deletingPlanId === editingPlanId)}
            onClick={onClose}
          >
            Cancelar
          </Button>
          <Button
            type="submit"
            form="plan-catalog-form"
            loading={isSubmitting}
            disabled={!(canEdit || canEditPrice) || isSubmitting}
          >
            {editingPlan ? 'Guardar cambios' : 'Crear plan'}
          </Button>
        </div>
      }
    >
      <form
        id="plan-catalog-form"
        onSubmit={handleSubmit(onSubmit)}
        className="space-y-6"
        noValidate
      >
        {serverMessage ? (
          <Alert variant="error">
            <AlertTitle>
              {editingPlan ? 'No fue posible guardar el plan' : 'No fue posible crear el plan'}
            </AlertTitle>
            <AlertDescription>{serverMessage}</AlertDescription>
          </Alert>
        ) : null}

        <section className="space-y-4" aria-labelledby="plan-section-identity">
          <p id="plan-section-identity" className="portal-eyebrow-muted">
            Identidad del plan
          </p>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Input
              id="plan-name"
              label="Nombre del plan"
              disabled={!canEdit || isSubmitting}
              error={errors.name?.message}
              {...register('name')}
            />

            <Controller
              name="technology"
              control={control}
              render={({ field }) => (
                <Select
                  id="plan-technology"
                  label="Tecnología"
                  disabled={!canEdit || isSubmitting}
                  name={field.name}
                  value={field.value}
                  onChange={(event) => field.onChange(event.target.value)}
                  onBlur={field.onBlur}
                  ref={field.ref}
                  {...(errors.technology?.message ? { error: errors.technology.message } : {})}
                >
                  {selectTechnologyOptions.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </Select>
              )}
            />
          </div>

          <details className="group rounded-2xl border border-line p-4">
            <summary
              className={cn(
                'flex cursor-pointer list-none items-center justify-between gap-3',
                interactiveFocusClassName,
              )}
            >
              <div>
                <p className="portal-eyebrow-muted">Gestionar tecnologías</p>
                <p className="mt-1 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                  {effectiveTechnologyOptions.length} en la lista · opcional
                </p>
              </div>
              <ChevronDown
                className="h-4 w-4 shrink-0 text-iwana-neutral-700 dark:text-iwana-neutral-400 transition-transform group-open:rotate-180"
                aria-hidden="true"
              />
            </summary>

            <div className="mt-3 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                {effectiveTechnologyOptions.length === 0 && (
                  <span className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    No hay tecnologías registradas.
                  </span>
                )}

                {effectiveTechnologyOptions.map((technology) => {
                  const isEditing =
                    editingTechnologyOriginal?.toLowerCase() === technology.toLowerCase();
                  const isUsedByActivePlan = technologiesInActivePlans.has(
                    technology.toLowerCase(),
                  );

                  return (
                    <div
                      key={technology}
                      className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-2 py-1 text-xs dark:bg-dark-surface-3"
                    >
                      {isEditing ? (
                        <>
                          <Input
                            size="sm"
                            aria-label={`Editar tecnología ${technology}`}
                            value={editingTechnologyDraft}
                            onChange={(event) => setEditingTechnologyDraft(event.target.value)}
                            disabled={!canEdit || isSubmitting}
                            containerClassName="w-28"
                          />
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Guardar tecnología ${technology}`}
                            disabled={!canEdit || isSubmitting}
                            onClick={onSaveEditedTechnology}
                          >
                            <CheckCircle2 aria-hidden="true" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            aria-label={`Cancelar edición de tecnología ${technology}`}
                            disabled={!canEdit || isSubmitting}
                            onClick={() => {
                              setEditingTechnologyOriginal(null);
                              setEditingTechnologyDraft('');
                            }}
                          >
                            Cancelar
                          </Button>
                        </>
                      ) : (
                        <>
                          <UseTechnologyButton
                            technology={technology}
                            disabled={!canEdit || isSubmitting}
                            onUse={() =>
                              setValue('technology', technology, { shouldValidate: true })
                            }
                          />
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Editar tecnología ${technology}`}
                            disabled={!canEdit || isSubmitting}
                            onClick={() => onStartEditTechnology(technology)}
                          >
                            <Pencil aria-hidden="true" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Eliminar tecnología ${technology}`}
                            disabled={!canEdit || isSubmitting || isUsedByActivePlan}
                            onClick={() => onDeleteTechnology(technology)}
                          >
                            <Trash2 aria-hidden="true" />
                          </Button>
                          {isUsedByActivePlan && (
                            <PortalBlockedActionHint
                              label={`Por qué no se puede eliminar la tecnología ${technology}`}
                              reason="Hay planes activos que usan esta tecnología."
                            />
                          )}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-end gap-2">
                <Input
                  id="technology-new"
                  label="Nueva tecnología"
                  value={technologyDraft}
                  onChange={(event) => setTechnologyDraft(event.target.value)}
                  disabled={!canEdit || isSubmitting}
                  placeholder="Ej: EPON"
                  className="min-w-[220px] flex-1"
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={!canEdit || isSubmitting || !normalizeTechnologyName(technologyDraft)}
                  onClick={onAddTechnology}
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  Agregar
                </Button>
              </div>
            </div>
          </details>
        </section>

        <section className="space-y-4" aria-labelledby="plan-section-tax">
          <p id="plan-section-tax" className="portal-eyebrow-muted">
            Facturación e IVA
          </p>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Controller
              name="vatConcept"
              control={control}
              render={({ field }) => {
                const notice = vatConceptNotice(field.value);
                return (
                  <div className="space-y-2">
                    <Select
                      label="Concepto de cobro"
                      helperText="Selecciona qué estás cobrando; esta opción define cómo se calcula el IVA."
                      required={!editingPlan}
                      disabled={!canEdit || isSubmitting}
                      name={field.name}
                      value={field.value}
                      onChange={(event) => field.onChange(event.target.value)}
                      onBlur={field.onBlur}
                      ref={field.ref}
                      {...(errors.vatConcept?.message ? { error: errors.vatConcept.message } : {})}
                    >
                      <option value="">Selecciona un concepto</option>
                      {VAT_CONCEPT_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </Select>
                    {notice ? (
                      <Alert variant="warning" live="off">
                        <AlertTitle>{notice}</AlertTitle>
                      </Alert>
                    ) : null}
                    {editingPlan && !field.value ? (
                      <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                        Este plan no tiene un concepto registrado. Puedes asignarlo aquí; los demás
                        cambios se conservan sin inventar uno.
                      </p>
                    ) : null}
                  </div>
                );
              }}
            />

            <Controller
              name="networkType"
              control={control}
              render={({ field }) => (
                <Select
                  label="Tipo de red"
                  disabled={!canEdit || isSubmitting}
                  name={field.name}
                  value={field.value}
                  onChange={(event) => field.onChange(event.target.value)}
                  onBlur={field.onBlur}
                  ref={field.ref}
                  options={NETWORK_TYPE_OPTIONS.map((option) => ({ ...option }))}
                />
              )}
            />
          </div>
        </section>

        <section className="space-y-4" aria-labelledby="plan-section-speed">
          <p id="plan-section-speed" className="portal-eyebrow-muted">
            Velocidad
          </p>
          <Controller
            name="speedMode"
            control={control}
            render={({ field }) => (
              <div className="space-y-2">
                <SpeedModeRadioGroup
                  value={field.value}
                  onChange={field.onChange}
                  disabled={!canEdit || isSubmitting}
                />
              </div>
            )}
          />

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Input
              id="download-speed"
              type="number"
              label="Velocidad de bajada (Mbps)"
              min={1}
              max={100000}
              disabled={!canEdit || isSubmitting}
              error={errors.downloadSpeedMbps?.message}
              {...register('downloadSpeedMbps', { valueAsNumber: true })}
            />
            <Input
              id="upload-speed"
              type="number"
              label="Velocidad de subida (Mbps)"
              min={1}
              max={100000}
              disabled={!canEdit || isSubmitting || speedMode === 'SYMMETRIC'}
              error={errors.uploadSpeedMbps?.message}
              {...register('uploadSpeedMbps', { valueAsNumber: true })}
            />
          </div>
        </section>

        <section className="space-y-4" aria-labelledby="plan-section-price">
          <p id="plan-section-price" className="portal-eyebrow-muted">
            Precio comercial
          </p>
          <Input
            id="base-price"
            type="number"
            min={0}
            step="1000"
            label="Precio base (COP)"
            disabled={!canEditPrice || isSubmitting}
            error={errors.basePrice?.message}
            {...register('basePrice', { valueAsNumber: true })}
          />
        </section>

        <section
          className="space-y-3 rounded-2xl border border-line p-4"
          aria-labelledby="plan-section-installation"
        >
          <p id="plan-section-installation" className="portal-eyebrow-muted">
            Instalación
          </p>
          <Checkbox
            label="Cobrar instalación"
            disabled={!canEdit || isSubmitting}
            {...register('installationEnabled')}
          />

          {installationEnabled && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Controller
                name="installationRule"
                control={control}
                render={({ field }) => (
                  <Select
                    id="installation-rule"
                    label="Regla de instalación"
                    disabled={!canEdit || isSubmitting}
                    name={field.name}
                    value={field.value}
                    onChange={(event) => field.onChange(event.target.value)}
                    onBlur={field.onBlur}
                    ref={field.ref}
                    {...(errors.installationRule?.message
                      ? { error: errors.installationRule.message }
                      : {})}
                  >
                    <option value="ALWAYS">Siempre cobrar instalación</option>
                    <option value="ON_DEMAND">Cobrar instalación bajo demanda</option>
                    <option value="NEVER">Nunca cobrar instalación</option>
                  </Select>
                )}
              />

              <Input
                id="installation-fee"
                type="number"
                min={0}
                step="1000"
                label="Valor instalación (COP)"
                disabled={!canEditPrice || isSubmitting}
                error={errors.installationFee?.message}
                {...register('installationFee', { valueAsNumber: true })}
              />

              <div className="md:col-span-2">
                <Controller
                  name="installationVat"
                  control={control}
                  render={({ field }) => (
                    <CatalogVatTreatmentField
                      label="IVA de la instalación"
                      helperText="El acceso a internet sigue el estrato; la instalación causa 19 % salvo que indiques otra cosa."
                      value={field.value}
                      error={errors.installationVat?.legalBasis?.message}
                      disabled={!canEdit || isSubmitting}
                      onChange={field.onChange}
                    />
                  )}
                />
              </div>
            </div>
          )}
        </section>

        {editingPlan ? (
          <section
            className="space-y-3 border-t border-line pt-4"
            aria-labelledby="plan-section-danger"
          >
            <p id="plan-section-danger" className="portal-eyebrow-muted">
              Eliminar plan
            </p>
            <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
              Eliminar el plan &quot;{editingPlan.name}&quot; es irreversible. Los clientes
              asociados no se eliminan pero perderán la referencia a este plan.
            </p>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={deletingPlanId === editingPlanId || !canEdit}
              onClick={onRequestDelete}
            >
              Eliminar este plan
            </Button>
          </section>
        ) : null}
      </form>
    </OperationalSidePeek>
  );
}
