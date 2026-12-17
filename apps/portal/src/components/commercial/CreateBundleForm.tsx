'use client';

import { useEffect, useMemo, useRef } from 'react';
import { useForm, Controller, type Resolver } from 'react-hook-form';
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
  MultiSelect,
  Select,
  Textarea,
  type MultiSelectOption,
} from '@iwana/ui';
import { CatalogItemType, DiscountType } from '@iwana/shared';
import { CompanyZoneStatus, useCompanyZoneState } from '@/components/shared/company-zone';
import { todayKey } from '@/lib/agenda-time';
import { civilDayToPickerDate, pickerDateToCivilDay } from '@/lib/civil-day-picker';
import type { CommercialBundle, CreateBundleDto, UpdateBundleDto } from '@/lib/api-client';
import { validityBoundaryIso, validityDay } from './commercial-validity';

const createBundleFormSchema = z
  .object({
    name: z.string().trim().min(2, 'Mínimo 2 caracteres.').max(200, 'Máximo 200 caracteres.'),
    description: z.string().trim().max(400, 'Máximo 400 caracteres.').optional(),
    discountType: z.enum([DiscountType.PERCENTAGE, DiscountType.FIXED_AMOUNT]),
    discountValue: z.coerce.number<number>().min(0, 'No puede ser negativo.'),
    validFrom: z.string().min(1, 'Ingresa la fecha inicial.'),
    validTo: z.string().optional(),
    itemIds: z.array(z.string()).min(2, 'Selecciona al menos 2 ítems.'),
    optionalItemIds: z.array(z.string()).default([]),
  })
  .superRefine((values, ctx) => {
    if (values.discountType === DiscountType.PERCENTAGE && values.discountValue > 100) {
      ctx.addIssue({
        path: ['discountValue'],
        code: z.ZodIssueCode.custom,
        message: 'El porcentaje no puede ser mayor a 100.',
      });
    }

    if (values.validTo && values.validTo < values.validFrom) {
      ctx.addIssue({
        path: ['validTo'],
        code: z.ZodIssueCode.custom,
        message: 'La fecha final no puede ser menor que la inicial.',
      });
    }
  });

const editBundleFormSchema = z
  .object({
    name: z.string().trim().min(2, 'Mínimo 2 caracteres.').max(200, 'Máximo 200 caracteres.'),
    description: z.string().trim().max(400, 'Máximo 400 caracteres.').optional(),
    discountType: z.enum([DiscountType.PERCENTAGE, DiscountType.FIXED_AMOUNT]),
    discountValue: z.coerce.number<number>().min(0, 'No puede ser negativo.'),
    validFrom: z.string().min(1, 'Ingresa la fecha inicial.'),
    validTo: z.string().optional(),
    itemIds: z.array(z.string()).default([]),
    optionalItemIds: z.array(z.string()).default([]),
  })
  .superRefine((values, ctx) => {
    if (values.discountType === DiscountType.PERCENTAGE && values.discountValue > 100) {
      ctx.addIssue({
        path: ['discountValue'],
        code: z.ZodIssueCode.custom,
        message: 'El porcentaje no puede ser mayor a 100.',
      });
    }

    if (values.validTo && values.validTo < values.validFrom) {
      ctx.addIssue({
        path: ['validTo'],
        code: z.ZodIssueCode.custom,
        message: 'La fecha final no puede ser menor que la inicial.',
      });
    }
  });

type BundleFormValues = z.infer<typeof createBundleFormSchema>;

export interface BundleCatalogSelectableItem {
  id: string;
  name: string;
  type: CatalogItemType;
  isActive: boolean;
}

/** Sin zona de la empresa no hay «hoy»: la fecha inicial queda vacía hasta que llegue. */
function getDefaultBundleFormValues(timeZone: string | null): BundleFormValues {
  return {
    name: '',
    description: '',
    discountType: DiscountType.PERCENTAGE,
    discountValue: 10,
    validFrom: timeZone ? todayKey(timeZone) : '',
    validTo: '',
    itemIds: [],
    optionalItemIds: [],
  };
}

function toBundleFormValues(bundle: CommercialBundle, timeZone: string | null): BundleFormValues {
  const discountType =
    bundle.discountType === DiscountType.FIXED_AMOUNT
      ? DiscountType.FIXED_AMOUNT
      : DiscountType.PERCENTAGE;

  return {
    name: bundle.name,
    description: bundle.description ?? '',
    discountType,
    discountValue: Number(bundle.discountValue),
    validFrom: validityDay(bundle.validFrom, timeZone),
    validTo: validityDay(bundle.validTo, timeZone),
    itemIds: [],
    optionalItemIds: [],
  };
}

interface CreateBundleFormProps {
  formId: string;
  open: boolean;
  canEdit: boolean;
  isSubmitting: boolean;
  serverError: string | null;
  availableItems: BundleCatalogSelectableItem[];
  mode?: 'create' | 'edit';
  initialBundle?: CommercialBundle | null;
  onSubmit: (dto: CreateBundleDto | UpdateBundleDto) => Promise<void>;
}

function getTypeLabel(type: CatalogItemType): string {
  if (type === CatalogItemType.PLAN) return 'Plan';
  if (type === CatalogItemType.PRODUCT) return 'Producto';
  return 'Servicio';
}

export function CreateBundleForm({
  formId,
  open,
  canEdit,
  isSubmitting,
  serverError,
  availableItems,
  mode = 'create',
  initialBundle = null,
  onSubmit,
}: CreateBundleFormProps) {
  const isEditMode = mode === 'edit';
  const zoneState = useCompanyZoneState();
  const timeZone = zoneState.status === 'ready' ? zoneState.timeZone : null;
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    getValues,
    reset,
    control,
    formState: { errors },
  } = useForm<BundleFormValues>({
    // Los valores iniciales siempre traen los arreglos que `.default([])` completa.
    resolver: zodResolver(
      isEditMode ? editBundleFormSchema : createBundleFormSchema,
    ) as Resolver<BundleFormValues>,
    defaultValues: getDefaultBundleFormValues(null),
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
    if (isEditMode && initialBundle) {
      reset(toBundleFormValues(initialBundle, zone));
      return;
    }

    reset(getDefaultBundleFormValues(zone));
  }, [open, isEditMode, initialBundle, reset]);

  useEffect(() => {
    if (!open || !timeZone || !datesPending.current) {
      return;
    }

    datesPending.current = false;
    const dates =
      isEditMode && initialBundle
        ? toBundleFormValues(initialBundle, timeZone)
        : getDefaultBundleFormValues(timeZone);
    if (!getValues('validFrom')) setValue('validFrom', dates.validFrom);
    if (!getValues('validTo')) setValue('validTo', dates.validTo);
  }, [open, isEditMode, initialBundle, timeZone, getValues, setValue]);

  const selectedItemIds = watch('itemIds');
  const optionalItemIds = watch('optionalItemIds');

  const selectedItems = useMemo(
    () => availableItems.filter((item) => selectedItemIds.includes(item.id)),
    [availableItems, selectedItemIds],
  );

  const handleItemsChange = (next: string[]) => {
    setValue('itemIds', next, { shouldDirty: true, shouldValidate: true });
    const nextOptional = watch('optionalItemIds').filter((id) => next.includes(id));
    setValue('optionalItemIds', nextOptional, { shouldDirty: true, shouldValidate: true });
  };

  const submitBundle = async (values: BundleFormValues) => {
    if (!timeZone) return;

    if (isEditMode) {
      // Sin tocar una fecha no se reenvía: conserva el instante guardado.
      const validFrom = validityBoundaryIso(
        values.validFrom,
        initialBundle?.validFrom,
        'start',
        timeZone,
      );
      const validTo = validityBoundaryIso(values.validTo, initialBundle?.validTo, 'end', timeZone);
      // Vaciar «Vigencia hasta» de un combo que la tenía lo deja sin vencimiento: `null`, no omitirla.
      const clearsValidTo = !values.validTo && initialBundle?.validTo != null;
      const payload: UpdateBundleDto = {
        name: values.name.trim(),
        discountType: values.discountType,
        discountValue: values.discountValue.toFixed(2),
        ...(validFrom && { validFrom }),
        ...(values.description?.trim() && { description: values.description.trim() }),
        ...(validTo && { validTo }),
        ...(clearsValidTo && { validTo: null }),
      };

      await onSubmit(payload);
      return;
    }

    const validFrom = validityBoundaryIso(values.validFrom, null, 'start', timeZone);
    if (!validFrom) return;
    const validTo = validityBoundaryIso(values.validTo, null, 'end', timeZone);

    const payload: CreateBundleDto = {
      name: values.name.trim(),
      discountType: values.discountType,
      discountValue: values.discountValue.toFixed(2),
      validFrom,
      itemIds: values.itemIds,
      optionalItemIds: values.optionalItemIds,
      ...(values.description?.trim() && { description: values.description.trim() }),
      ...(validTo && { validTo }),
    };

    await onSubmit(payload);
  };

  const itemOptions = useMemo<MultiSelectOption[]>(
    () =>
      availableItems.map((item) => ({
        value: item.id,
        label: item.name,
        group: getTypeLabel(item.type),
        disabled: !item.isActive,
      })),
    [availableItems],
  );

  const itemCount = initialBundle?.itemCount ?? 0;

  return (
    <form id={formId} className="space-y-5" onSubmit={handleSubmit(submitBundle)} noValidate>
      <section className="space-y-4">
        <div>
          <p className="portal-eyebrow">Información básica</p>
          <p className="mt-1 text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
            Define el nombre, la descripción y el descuento del combo.
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <Input
              label="Nombre"
              placeholder="Combo hogar premium"
              error={errors.name?.message}
              disabled={!canEdit || isSubmitting}
              {...register('name')}
            />
          </div>
          <div>
            <Input
              label="Descuento"
              type="number"
              min={0}
              step="0.01"
              error={errors.discountValue?.message}
              disabled={!canEdit || isSubmitting}
              {...register('discountValue')}
            />
          </div>
          <div className="md:col-span-2">
            <Textarea
              label="Descripción"
              rows={3}
              placeholder="Incluye internet + router + soporte prioritario"
              disabled={!canEdit || isSubmitting}
              error={errors.description?.message}
              {...register('description')}
            />
          </div>
          <Select
            label="Tipo de descuento"
            id="bundle-discount-type"
            disabled={!canEdit || isSubmitting}
            {...register('discountType')}
          >
            <option value={DiscountType.PERCENTAGE}>Porcentaje</option>
            <option value={DiscountType.FIXED_AMOUNT}>Monto fijo</option>
          </Select>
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
        </div>
      </section>

      {isEditMode ? (
        <section className="space-y-2">
          <div>
            <p className="portal-eyebrow">Composición</p>
            <p className="mt-1 text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
              Los ítems del combo no se editan aquí.
            </p>
          </div>
          <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
            {itemCount} ítem{itemCount === 1 ? '' : 's'} en el combo
          </p>
        </section>
      ) : (
        <section className="space-y-4">
          <div>
            <p className="portal-eyebrow">Composición</p>
            <p className="mt-1 text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
              Selecciona al menos dos ítems activos del catálogo comercial.
            </p>
          </div>

          <MultiSelect
            label="Ítems del combo"
            options={itemOptions}
            value={selectedItemIds}
            onChange={handleItemsChange}
            placeholder="Selecciona planes, productos o servicios..."
            searchPlaceholder="Buscar ítem..."
            disabled={!canEdit || isSubmitting}
            error={errors.itemIds?.message}
          />

          {selectedItems.length > 0 && (
            <div className="space-y-3">
              <div>
                <p className="portal-eyebrow">Ítems opcionales</p>
                <p className="mt-1 text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                  Marca los ítems que el cliente puede excluir al cotizar el combo.
                </p>
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                {selectedItems.map((item) => (
                  <CheckboxCard
                    key={item.id}
                    label={item.name}
                    checked={optionalItemIds.includes(item.id)}
                    onChange={() => {
                      const current = watch('optionalItemIds');
                      const next = current.includes(item.id)
                        ? current.filter((id) => id !== item.id)
                        : [...current, item.id];
                      setValue('optionalItemIds', next, {
                        shouldDirty: true,
                        shouldValidate: true,
                      });
                    }}
                    disabled={!canEdit || isSubmitting}
                  />
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {!isEditMode && (
        <section className="space-y-2">
          <p className="portal-eyebrow">Vista operativa</p>
          <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
            El precio final del combo se calcula dinámicamente al cotizar según segmento e ítems
            opcionales seleccionados.
          </p>
        </section>
      )}

      {zoneState.status === 'ready' ? null : <CompanyZoneStatus state={zoneState} />}

      {serverError && (
        <Alert variant="error" icon={<CircleAlert />}>
          <AlertTitle>
            {isEditMode ? 'No fue posible guardar el combo' : 'No fue posible crear el combo'}
          </AlertTitle>
          <AlertDescription>{serverError}</AlertDescription>
        </Alert>
      )}
    </form>
  );
}
