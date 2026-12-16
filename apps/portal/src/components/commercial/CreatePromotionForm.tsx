'use client';

import { useEffect, useMemo, useRef } from 'react';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { CircleAlert } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  CheckboxCard,
  DatePicker,
  Input,
  Select,
  Textarea,
} from '@iwana/ui';
import {
  addCivilDays,
  CatalogItemType,
  CustomerSegment,
  DiscountType,
  PromotionScope,
} from '@iwana/shared';
import { CompanyZoneStatus, useCompanyZoneState } from '@/components/shared/company-zone';
import { todayKey } from '@/lib/agenda-time';
import { civilDayToPickerDate, pickerDateToCivilDay } from '@/lib/civil-day-picker';
import { validityBoundaryIso, validityDay } from './commercial-validity';
import type {
  CommercialBundle,
  CommercialPromotion,
  CreatePromotionDto,
  UpdatePromotionDto,
} from '@/lib/api-client';

const createPromotionFormSchema = z
  .object({
    name: z.string().trim().min(2, 'Mínimo 2 caracteres.').max(200, 'Máximo 200 caracteres.'),
    code: z
      .string()
      .trim()
      .min(3, 'Mínimo 3 caracteres.')
      .max(50, 'Máximo 50 caracteres.')
      .regex(/^[A-Za-z0-9_-]+$/, 'Solo letras, números, guion y guion bajo.'),
    description: z.string().trim().max(400, 'Máximo 400 caracteres.').optional(),
    discountType: z.nativeEnum(DiscountType),
    discountValue: z.coerce.number<number>().min(0, 'No puede ser negativo.'),
    appliesTo: z.nativeEnum(PromotionScope),
    targetItemId: z.string().optional(),
    targetBundleId: z.string().optional(),
    segmentResidential: z.boolean().default(false),
    segmentBusiness: z.boolean().default(false),
    maxUses: z.string().optional(),
    validFrom: z.string().min(1, 'Ingresa la fecha inicial.'),
    validTo: z.string().min(1, 'Ingresa la fecha final.'),
  })
  .superRefine((values, ctx) => {
    if (values.appliesTo === PromotionScope.ITEM && !values.targetItemId) {
      ctx.addIssue({
        path: ['targetItemId'],
        code: z.ZodIssueCode.custom,
        message: 'Selecciona el ítem objetivo.',
      });
    }

    if (values.appliesTo === PromotionScope.BUNDLE && !values.targetBundleId) {
      ctx.addIssue({
        path: ['targetBundleId'],
        code: z.ZodIssueCode.custom,
        message: 'Selecciona el combo objetivo.',
      });
    }

    if (values.validTo < values.validFrom) {
      ctx.addIssue({
        path: ['validTo'],
        code: z.ZodIssueCode.custom,
        message: 'La fecha final debe ser mayor o igual a la inicial.',
      });
    }

    if (
      values.maxUses &&
      (!Number.isInteger(Number(values.maxUses)) || Number(values.maxUses) < 1)
    ) {
      ctx.addIssue({
        path: ['maxUses'],
        code: z.ZodIssueCode.custom,
        message: 'El máximo de usos debe ser un entero positivo.',
      });
    }

    if (values.discountType === DiscountType.PERCENTAGE && values.discountValue > 100) {
      ctx.addIssue({
        path: ['discountValue'],
        code: z.ZodIssueCode.custom,
        message: 'El porcentaje no puede ser mayor a 100.',
      });
    }
  });

const editPromotionFormSchema = z.object({
  name: z.string().trim().min(2, 'Mínimo 2 caracteres.').max(200, 'Máximo 200 caracteres.'),
  code: z.string(),
  description: z.string().trim().max(400, 'Máximo 400 caracteres.').optional(),
  discountType: z.nativeEnum(DiscountType),
  discountValue: z.coerce.number<number>().min(0, 'No puede ser negativo.'),
  appliesTo: z.nativeEnum(PromotionScope),
  targetItemId: z.string().optional(),
  targetBundleId: z.string().optional(),
  segmentResidential: z.boolean().default(false),
  segmentBusiness: z.boolean().default(false),
  maxUses: z.string().optional(),
  validFrom: z.string(),
  validTo: z.string().min(1, 'Ingresa la fecha final.'),
});

type PromotionFormValues = z.infer<typeof createPromotionFormSchema>;

export interface PromotionTargetItem {
  id: string;
  name: string;
  type: CatalogItemType;
}

/** Sin zona de la empresa no hay «hoy» ni vigencia por defecto: las fechas quedan vacías. */
function getDefaultPromotionFormValues(timeZone: string | null): PromotionFormValues {
  const today = timeZone ? todayKey(timeZone) : '';
  return {
    name: '',
    code: '',
    description: '',
    discountType: DiscountType.PERCENTAGE,
    discountValue: 10,
    appliesTo: PromotionScope.ALL,
    targetItemId: '',
    targetBundleId: '',
    segmentResidential: false,
    segmentBusiness: false,
    maxUses: '',
    validFrom: today,
    validTo: today ? addCivilDays(today, 7) : '',
  };
}

function toPromotionFormValues(
  promotion: CommercialPromotion,
  timeZone: string | null,
): PromotionFormValues {
  const segments = promotion.targetSegments ?? [];

  return {
    name: promotion.name,
    code: promotion.code,
    description: promotion.description ?? '',
    discountType: promotion.discountType,
    discountValue: Number(promotion.discountValue),
    appliesTo: promotion.appliesTo,
    targetItemId: promotion.targetItemId ?? '',
    targetBundleId: promotion.targetBundleId ?? '',
    segmentResidential: segments.includes(CustomerSegment.RESIDENTIAL),
    segmentBusiness: segments.includes(CustomerSegment.CORPORATE),
    maxUses: promotion.maxUses != null ? String(promotion.maxUses) : '',
    validFrom: validityDay(promotion.validFrom, timeZone),
    validTo: validityDay(promotion.validTo, timeZone),
  };
}

interface CreatePromotionFormProps {
  formId: string;
  open: boolean;
  canEdit: boolean;
  isSubmitting: boolean;
  serverError: string | null;
  bundles: CommercialBundle[];
  items: PromotionTargetItem[];
  mode?: 'create' | 'edit';
  initialPromotion?: CommercialPromotion | null;
  onSubmit: (dto: CreatePromotionDto | UpdatePromotionDto) => Promise<void>;
}

function getTypeLabel(type: CatalogItemType): string {
  if (type === CatalogItemType.PLAN) return 'Plan';
  if (type === CatalogItemType.PRODUCT) return 'Producto';
  return 'Servicio';
}

export function CreatePromotionForm({
  formId,
  open,
  canEdit,
  isSubmitting,
  serverError,
  bundles,
  items,
  mode = 'create',
  initialPromotion = null,
  onSubmit,
}: CreatePromotionFormProps) {
  const isEditMode = mode === 'edit';
  const zoneState = useCompanyZoneState();
  const timeZone = zoneState.status === 'ready' ? zoneState.timeZone : null;
  const {
    register,
    watch,
    handleSubmit,
    reset,
    getValues,
    setValue,
    control,
    formState: { errors },
  } = useForm<z.input<typeof createPromotionFormSchema>, unknown, PromotionFormValues>({
    resolver: zodResolver(isEditMode ? editPromotionFormSchema : createPromotionFormSchema),
    defaultValues: getDefaultPromotionFormValues(null),
  });

  // Las fechas son las de la empresa. El formulario se abre ya con lo escrito y, si la zona llega
  // después (error y «Reintentar»), solo se completan las fechas vacías: nunca se borra lo digitado.
  const zoneRef = useRef(timeZone);
  const datesPending = useRef(false);
  useEffect(() => {
    zoneRef.current = timeZone;
  });

  useEffect(() => {
    if (!open) {
      return;
    }

    const zone = zoneRef.current;
    datesPending.current = zone === null;
    if (isEditMode && initialPromotion) {
      reset(toPromotionFormValues(initialPromotion, zone));
      return;
    }

    reset(getDefaultPromotionFormValues(zone));
  }, [open, isEditMode, initialPromotion, reset]);

  useEffect(() => {
    if (!open || !timeZone || !datesPending.current) {
      return;
    }

    datesPending.current = false;
    const dates =
      isEditMode && initialPromotion
        ? toPromotionFormValues(initialPromotion, timeZone)
        : getDefaultPromotionFormValues(timeZone);
    if (!getValues('validFrom')) setValue('validFrom', dates.validFrom);
    if (!getValues('validTo')) setValue('validTo', dates.validTo);
  }, [open, isEditMode, initialPromotion, timeZone, getValues, setValue]);

  const appliesTo = watch('appliesTo');
  const segmentResidential = watch('segmentResidential');
  const segmentBusiness = watch('segmentBusiness');

  const selectedSegments = useMemo(() => {
    const segments: CustomerSegment[] = [];
    if (segmentResidential) segments.push(CustomerSegment.RESIDENTIAL);
    if (segmentBusiness) segments.push(CustomerSegment.CORPORATE);
    return segments;
  }, [segmentBusiness, segmentResidential]);

  const submitPromotion = async (values: PromotionFormValues) => {
    if (!timeZone) return;

    if (isEditMode) {
      // Sin tocar la fecha no se reenvía: conserva el instante guardado.
      const validTo = validityBoundaryIso(
        values.validTo,
        initialPromotion?.validTo,
        'end',
        timeZone,
      );
      const payload: UpdatePromotionDto = {
        name: values.name.trim(),
        ...(validTo && { validTo }),
        ...(values.description?.trim() && { description: values.description.trim() }),
      };

      await onSubmit(payload);
      return;
    }

    const validFrom = validityBoundaryIso(values.validFrom, null, 'start', timeZone);
    const validTo = validityBoundaryIso(values.validTo, null, 'end', timeZone);
    if (!validFrom || !validTo) return;

    const payload: CreatePromotionDto = {
      name: values.name.trim(),
      code: values.code.trim().toUpperCase(),
      discountType: values.discountType,
      discountValue: values.discountValue.toFixed(2),
      appliesTo: values.appliesTo,
      validFrom,
      validTo,
      ...(values.description?.trim() && { description: values.description.trim() }),
      ...(values.appliesTo === PromotionScope.ITEM &&
        values.targetItemId && {
          targetItemId: values.targetItemId,
        }),
      ...(values.appliesTo === PromotionScope.BUNDLE &&
        values.targetBundleId && {
          targetBundleId: values.targetBundleId,
        }),
      ...(selectedSegments.length > 0 && { targetSegments: selectedSegments }),
      ...(values.maxUses && { maxUses: Number(values.maxUses) }),
    };

    await onSubmit(payload);
  };

  return (
    <form id={formId} className="space-y-5" onSubmit={handleSubmit(submitPromotion)} noValidate>
      <section className="space-y-4">
        <div>
          <p className="portal-eyebrow">Información básica</p>
          <p className="mt-1 text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
            {isEditMode
              ? 'Actualiza el nombre, la descripción y la vigencia de la promoción.'
              : 'Define el incentivo, el código comercial y la vigencia de la promoción.'}
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <Input
              label="Nombre"
              placeholder="Promo reconexión abril"
              error={errors.name?.message}
              disabled={!canEdit || isSubmitting}
              {...register('name')}
            />
          </div>
          <div>
            <Input
              label="Código"
              placeholder="PROMO25"
              error={errors.code?.message}
              disabled={isEditMode || !canEdit || isSubmitting}
              readOnly={isEditMode}
              {...register('code', {
                onChange: (event) => {
                  if (isEditMode) return;
                  const value = String(event.target.value ?? '').toUpperCase();
                  setValue('code', value, { shouldDirty: true, shouldValidate: true });
                },
              })}
            />
            {isEditMode ? (
              <p className="mt-1 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                El código no se puede modificar.
              </p>
            ) : null}
          </div>
          <div className="md:col-span-2">
            <Textarea
              label="Descripción"
              rows={3}
              placeholder="Beneficio temporal para reactivar cartera"
              disabled={!canEdit || isSubmitting}
              error={errors.description?.message}
              {...register('description')}
            />
          </div>

          {isEditMode ? (
            <Controller
              name="validTo"
              control={control}
              render={({ field: { value, onChange }, fieldState: { error } }) => (
                <DatePicker
                  label="Vigencia hasta"
                  value={civilDayToPickerDate(value)}
                  onChange={(date) => onChange(date ? pickerDateToCivilDay(date) : '')}
                  error={error?.message}
                  disabled={!canEdit || isSubmitting}
                />
              )}
            />
          ) : (
            <>
              <Select
                id="promotion-discount-type"
                label="Tipo de descuento"
                disabled={!canEdit || isSubmitting}
                {...register('discountType')}
              >
                <option value={DiscountType.PERCENTAGE}>Porcentaje</option>
                <option value={DiscountType.FIXED_AMOUNT}>Monto fijo</option>
                <option value={DiscountType.FREE_MONTHS}>Meses gratis</option>
              </Select>
              <div>
                <Input
                  label="Valor de descuento"
                  type="number"
                  min={0}
                  step="0.01"
                  error={errors.discountValue?.message}
                  disabled={!canEdit || isSubmitting}
                  {...register('discountValue')}
                />
              </div>
              <Select
                id="promotion-scope"
                label="Alcance"
                disabled={!canEdit || isSubmitting}
                {...register('appliesTo')}
              >
                <option value={PromotionScope.ALL}>Todo</option>
                <option value={PromotionScope.ITEM}>Ítem específico</option>
                <option value={PromotionScope.BUNDLE}>Combo específico</option>
                <option value={PromotionScope.INSTALLATION}>Instalación</option>
              </Select>
              <div>
                <Input
                  label="Máximo de usos"
                  type="number"
                  min={1}
                  step={1}
                  error={errors.maxUses?.message}
                  disabled={!canEdit || isSubmitting}
                  {...register('maxUses')}
                />
              </div>
              <Controller
                name="validFrom"
                control={control}
                render={({ field: { value, onChange }, fieldState: { error } }) => (
                  <DatePicker
                    label="Vigencia desde"
                    value={civilDayToPickerDate(value)}
                    onChange={(date) => onChange(date ? pickerDateToCivilDay(date) : '')}
                    error={error?.message}
                    disabled={!canEdit || isSubmitting}
                  />
                )}
              />
              <Controller
                name="validTo"
                control={control}
                render={({ field: { value, onChange }, fieldState: { error } }) => (
                  <DatePicker
                    label="Vigencia hasta"
                    value={civilDayToPickerDate(value)}
                    onChange={(date) => onChange(date ? pickerDateToCivilDay(date) : '')}
                    error={error?.message}
                    disabled={!canEdit || isSubmitting}
                  />
                )}
              />
            </>
          )}
        </div>
      </section>

      {!isEditMode && appliesTo === PromotionScope.ITEM && (
        <section className="space-y-2">
          <Select
            id="promotion-target-item"
            label="Ítem objetivo"
            disabled={!canEdit || isSubmitting}
            {...register('targetItemId')}
            {...(errors.targetItemId?.message ? { error: errors.targetItemId.message } : {})}
          >
            <option value="">Selecciona un ítem</option>
            {items.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} ({getTypeLabel(item.type)})
              </option>
            ))}
          </Select>
        </section>
      )}

      {!isEditMode && appliesTo === PromotionScope.BUNDLE && (
        <section className="space-y-2">
          <Select
            id="promotion-target-bundle"
            label="Combo objetivo"
            disabled={!canEdit || isSubmitting}
            {...register('targetBundleId')}
            {...(errors.targetBundleId?.message ? { error: errors.targetBundleId.message } : {})}
          >
            <option value="">Selecciona un combo</option>
            {bundles
              .filter((bundle) => bundle.isActive)
              .map((bundle) => (
                <option key={bundle.id} value={bundle.id}>
                  {bundle.name}
                </option>
              ))}
          </Select>
        </section>
      )}

      {!isEditMode && (
        <section className="space-y-3">
          <div>
            <p className="portal-eyebrow">Segmentos objetivo</p>
            <p className="mt-1 text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
              Si no seleccionas ninguno, la promoción aplica a todos.
            </p>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            <Controller
              name="segmentResidential"
              control={control}
              render={({ field }) => (
                <CheckboxCard
                  label="Residencial"
                  checked={field.value}
                  onChange={(event) => field.onChange(event.target.checked)}
                  onBlur={field.onBlur}
                  ref={field.ref}
                  name={field.name}
                  disabled={!canEdit || isSubmitting}
                />
              )}
            />
            <Controller
              name="segmentBusiness"
              control={control}
              render={({ field }) => (
                <CheckboxCard
                  label="Empresarial"
                  checked={field.value}
                  onChange={(event) => field.onChange(event.target.checked)}
                  onBlur={field.onBlur}
                  ref={field.ref}
                  name={field.name}
                  disabled={!canEdit || isSubmitting}
                />
              )}
            />
          </div>
        </section>
      )}

      {zoneState.status === 'ready' ? null : <CompanyZoneStatus state={zoneState} />}

      {serverError && (
        <Alert variant="error" icon={<CircleAlert />}>
          <AlertTitle>
            {isEditMode
              ? 'No fue posible guardar la promoción'
              : 'No fue posible crear la promoción'}
          </AlertTitle>
          <AlertDescription>{serverError}</AlertDescription>
        </Alert>
      )}
    </form>
  );
}
