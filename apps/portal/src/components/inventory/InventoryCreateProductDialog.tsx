'use client';

import type { ReactNode, RefObject } from 'react';
import { useEffect, useMemo, useRef } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { ChevronDown } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  CardContent,
  Input,
  OperationalSidePeek,
  Select,
  Textarea,
} from '@iwana/ui';
import {
  buildCompositeSkuBase,
  InventoryBarcodeType,
  InventoryCategoryStatus,
  InventoryItemKind,
  InventoryItemStatus,
  InventoryTrackingMode,
  isInventoryUnitOfMeasureCode,
  validateBarcodeValue,
} from '@iwana/shared';
import { useForm, Controller, type FieldErrors } from 'react-hook-form';
import { z } from 'zod';
import type { CreateInventoryItemDto, InventoryCategoryRecord } from '@/lib/api-client';
import { PortalDiscardChangesDialog } from '@/components/shared/PortalDiscardChangesDialog';
import { useDiscardChangesGuard } from '@/components/shared/use-discard-changes-guard';
import {
  getInventoryItemKindLabel,
  getInventoryTrackingModeLabel,
  INVENTORY_BARCODE_CREATE_HELP_TEXT,
  INVENTORY_BARCODE_LABEL,
  INVENTORY_BARCODE_NO_CODE_LABEL,
  INVENTORY_BARCODE_PAIR_TYPE_MISSING_MESSAGE,
  INVENTORY_BARCODE_PAIR_VALUE_MISSING_MESSAGE,
  INVENTORY_BARCODE_TYPE_LABEL,
  INVENTORY_BARCODE_TYPE_OPTIONS,
  INVENTORY_UNIT_OF_MEASURE_OPTIONS,
} from './inventory-labels';

const FORM_ID = 'inventory-create-product-form';

function isDeclaredBarcodeType(value: string): value is InventoryBarcodeType {
  return (Object.values(InventoryBarcodeType) as string[]).includes(value);
}

const createProductSchema = z
  .object({
    name: z.string().trim().min(1, 'Completa el nombre del producto.'),
    categoryId: z.string().trim().min(1, 'Selecciona una categoría.'),
    itemKind: z.nativeEnum(InventoryItemKind),
    trackingMode: z.nativeEnum(InventoryTrackingMode),
    // F5a (ADR-085 D1): la unidad base se elige del catálogo canónico, ya no es texto libre.
    unitOfMeasure: z
      .string()
      .trim()
      .refine(isInventoryUnitOfMeasureCode, 'Selecciona una unidad de medida del catálogo.'),
    description: z.string(),
    brand: z.string(),
    model: z.string(),
    // F4 (PRD §11): código de barras opcional (regla 1); el par va junto (CA-F4-08).
    barcode: z.string(),
    barcodeType: z.string(),
  })
  .superRefine((values, ctx) => {
    const barcode = values.barcode.trim();
    const barcodeType = values.barcodeType.trim();

    if (!barcode && !barcodeType) {
      return;
    }

    if (barcode && !barcodeType) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['barcodeType'],
        message: INVENTORY_BARCODE_PAIR_TYPE_MISSING_MESSAGE,
      });
      return;
    }

    if (!barcode && barcodeType) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['barcode'],
        message: INVENTORY_BARCODE_PAIR_VALUE_MISSING_MESSAGE,
      });
      return;
    }

    // Respuesta inmediata con la misma fuente que el backend (cero deriva);
    // el dígito de control EAN13/UPCA es autoritativo en backend.
    if (!isDeclaredBarcodeType(barcodeType)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['barcodeType'],
        message: INVENTORY_BARCODE_PAIR_TYPE_MISSING_MESSAGE,
      });
      return;
    }

    const check = validateBarcodeValue(barcodeType, barcode);
    if (!check.ok) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['barcode'], message: check.message });
    }
  });

type InventoryCreateProductDialogValues = z.infer<typeof createProductSchema>;

export interface InventoryCreateProductDialogPayload extends Omit<
  CreateInventoryItemDto,
  | 'sku'
  | 'categoryId'
  | 'itemKind'
  | 'trackingMode'
  | 'unitOfMeasure'
  | 'status'
  | 'purchasable'
  | 'inventoryControlled'
> {
  categoryId: string;
  itemKind: InventoryItemKind;
  trackingMode: InventoryTrackingMode;
  unitOfMeasure: string;
  status: InventoryItemStatus;
  purchasable: boolean;
  inventoryControlled: boolean;
}

interface InventoryCreateProductDialogProps {
  open: boolean;
  categories: InventoryCategoryRecord[];
  isSubmitting: boolean;
  error: string | null;
  /** Destino del foco al cerrar si la fila que abrió la capa ya no existe (§3.16, req. 4). */
  returnFocusFallbackRef?: RefObject<HTMLElement | null> | undefined;
  onClose: () => void;
  onSubmit: (payload: InventoryCreateProductDialogPayload) => Promise<void>;
  onCreateCategoryClick?: () => void;
  categoryInlineContent?: ReactNode;
  categorySelectionOverride?: string | null;
}

const DEFAULT_VALUES: InventoryCreateProductDialogValues = {
  name: '',
  categoryId: '',
  itemKind: InventoryItemKind.STOCK,
  trackingMode: InventoryTrackingMode.CONSUMABLE,
  unitOfMeasure: 'UNIT',
  description: '',
  brand: '',
  model: '',
  barcode: '',
  barcodeType: '',
};

const ITEM_KIND_OPTIONS = Object.values(InventoryItemKind).map((value) => ({
  value,
  label: getInventoryItemKindLabel(value),
}));

const TRACKING_OPTIONS = Object.values(InventoryTrackingMode).map((value) => ({
  value,
  label: getInventoryTrackingModeLabel(value),
}));

function buildPayload(
  values: InventoryCreateProductDialogValues,
): InventoryCreateProductDialogPayload {
  // '' → null en ambos: el par viaja junto o no viaja (CA-F4-08); el backend
  // convierte blancos en ausencia y valida el dígito de control.
  const barcode = values.barcode.trim();
  const barcodeType = values.barcodeType.trim();
  return {
    name: values.name.trim(),
    categoryId: values.categoryId,
    itemKind: values.itemKind,
    trackingMode: values.trackingMode,
    unitOfMeasure: values.unitOfMeasure.trim(),
    description: values.description.trim() || null,
    brand: values.brand.trim() || null,
    model: values.model.trim() || null,
    barcode: barcode || null,
    barcodeType: barcodeType ? (barcodeType as InventoryBarcodeType) : null,
    purchasable: true,
    inventoryControlled: true,
    status: InventoryItemStatus.ACTIVE,
  };
}

function buildValidationSummary(
  errors: FieldErrors<InventoryCreateProductDialogValues>,
  submitCount: number,
): string | null {
  if (submitCount === 0) {
    return null;
  }

  const missingFields = [
    errors.name ? 'el nombre' : null,
    errors.categoryId ? 'la categoría' : null,
    errors.trackingMode ? 'el control de material' : null,
    errors.unitOfMeasure ? 'la unidad de medida' : null,
  ].filter((value): value is string => value !== null);

  if (missingFields.length === 0) {
    return null;
  }

  if (missingFields.length === 1) {
    return `Completa ${missingFields[0]} antes de crear el producto.`;
  }

  if (missingFields.length === 2) {
    return `Completa ${missingFields[0]} y ${missingFields[1]} antes de crear el producto.`;
  }

  return `Completa ${missingFields.slice(0, -1).join(', ')} y ${missingFields.at(-1)} antes de crear el producto.`;
}

export function InventoryCreateProductDialog({
  open,
  categories,
  isSubmitting,
  error,
  returnFocusFallbackRef,
  onClose,
  onSubmit,
  onCreateCategoryClick,
  categoryInlineContent,
  categorySelectionOverride,
}: InventoryCreateProductDialogProps) {
  const categorySelectRef = useRef<HTMLSelectElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const selectableCategories = useMemo(
    () => categories.filter((category) => category.status === InventoryCategoryStatus.ACTIVE),
    [categories],
  );
  const categoryOptions = useMemo(
    () => [
      { value: '', label: 'Selecciona una categoría' },
      ...selectableCategories.map((category) => ({
        value: category.id,
        label: category.name,
      })),
    ],
    [selectableCategories],
  );

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    watch,
    control,
    formState: { errors, submitCount, isDirty },
  } = useForm<z.input<typeof createProductSchema>, unknown, InventoryCreateProductDialogValues>({
    resolver: zodResolver(createProductSchema),
    defaultValues: DEFAULT_VALUES,
  });
  const nameRegistration = register('name');
  const watchedValues = watch();

  useEffect(() => {
    if (!open) {
      return;
    }

    reset({
      ...DEFAULT_VALUES,
      categoryId: selectableCategories[0]?.id ?? '',
    });
  }, [open, reset]);

  useEffect(() => {
    if (!open || watchedValues.categoryId || selectableCategories.length === 0) {
      return;
    }

    setValue('categoryId', selectableCategories[0]!.id);
  }, [open, selectableCategories, setValue, watchedValues.categoryId]);

  useEffect(() => {
    if (!open || !categorySelectionOverride) {
      return;
    }

    setValue('categoryId', categorySelectionOverride, {
      shouldDirty: true,
      shouldValidate: true,
    });
    categorySelectRef.current?.focus();
  }, [categorySelectionOverride, open, setValue]);

  const { discardOpen, requestClose, confirmDiscard, cancelDiscard } = useDiscardChangesGuard({
    open,
    isDirty,
    onClose,
  });

  const validationSummary = buildValidationSummary(errors, submitCount);
  const selectedCategory = useMemo(
    () => selectableCategories.find((category) => category.id === watchedValues.categoryId),
    [selectableCategories, watchedValues.categoryId],
  );
  const skuPreview =
    selectedCategory && watchedValues.name.trim()
      ? buildCompositeSkuBase({
          categoryCodePrefix: selectedCategory.codePrefix,
          itemKind: watchedValues.itemKind,
          name: watchedValues.name,
          brand: watchedValues.brand,
          model: watchedValues.model,
        })
      : null;

  if (!open) {
    return null;
  }

  return (
    <>
      <OperationalSidePeek
        {...(returnFocusFallbackRef ? { returnFocusFallbackRef } : {})}
        open={open}
        onOpenChange={(next) => {
          if (!next) requestClose();
        }}
        size="wide"
        busy={isSubmitting}
        initialFocusRef={nameInputRef}
        eyebrow="Catálogo"
        title="Nuevo producto"
        description="Crea un producto para agregarlo al catálogo. Podrás completar compras, inventario y activos fijos después."
        footer={
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={requestClose}
              disabled={isSubmitting}
            >
              Cancelar
            </Button>
            <Button type="submit" form={FORM_ID} loading={isSubmitting}>
              Crear producto
            </Button>
          </div>
        }
      >
        <form
          id={FORM_ID}
          onSubmit={handleSubmit(async (values) => {
            await onSubmit(buildPayload(values));
          })}
        >
          <div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {error ? (
                <Alert variant="error" className="min-w-0 md:col-span-2">
                  <AlertTitle>No fue posible crear el producto</AlertTitle>
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              ) : null}
              {validationSummary ? (
                <Alert variant="warning" className="min-w-0 md:col-span-2">
                  <AlertTitle>Revisa el formulario</AlertTitle>
                  <AlertDescription>{validationSummary}</AlertDescription>
                </Alert>
              ) : null}

              <div className="md:col-span-2 min-w-0">
                <Input
                  label="Nombre"
                  aria-label="Nombre"
                  requiredIndicator={true}
                  error={errors.name?.message}
                  {...nameRegistration}
                  ref={(element) => {
                    nameRegistration.ref(element);
                    nameInputRef.current = element;
                  }}
                />
              </div>

              <div className="space-y-2 md:col-span-2 min-w-0">
                <Controller
                  name="categoryId"
                  control={control}
                  render={({ field }) => (
                    <Select
                      id="inventory-create-product-category"
                      label="Categoría"
                      aria-label="Categoría"
                      options={categoryOptions}
                      value={field.value}
                      ref={(element) => {
                        field.ref(element);
                        categorySelectRef.current = element;
                      }}
                      {...(errors.categoryId?.message ? { error: errors.categoryId.message } : {})}
                      onChange={(event) => field.onChange(event.target.value)}
                    />
                  )}
                />
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  onClick={() => onCreateCategoryClick?.()}
                >
                  Crear categoría aquí
                </Button>
                {categoryInlineContent ? (
                  <Card
                    variant="soft"
                    density="compact"
                    role="region"
                    aria-label="Creación inline de categoría"
                  >
                    <CardContent>{categoryInlineContent}</CardContent>
                  </Card>
                ) : null}
              </div>

              <div className="min-w-0">
                <Controller
                  name="itemKind"
                  control={control}
                  render={({ field }) => (
                    <Select
                      id="inventory-create-product-item-kind"
                      label="Tipo de producto"
                      aria-label="Tipo de producto"
                      options={ITEM_KIND_OPTIONS}
                      value={field.value}
                      onChange={(event) => field.onChange(event.target.value as InventoryItemKind)}
                    />
                  )}
                />
              </div>

              <div className="min-w-0">
                <Controller
                  name="trackingMode"
                  control={control}
                  render={({ field }) => (
                    <Select
                      id="inventory-create-product-tracking"
                      label="Control de material"
                      aria-label="Control de material"
                      options={TRACKING_OPTIONS}
                      value={field.value}
                      {...(errors.trackingMode?.message
                        ? { error: errors.trackingMode.message }
                        : {})}
                      onChange={(event) =>
                        field.onChange(event.target.value as InventoryTrackingMode)
                      }
                    />
                  )}
                />
              </div>

              <div className="md:col-span-2 min-w-0">
                <Controller
                  name="unitOfMeasure"
                  control={control}
                  render={({ field }) => (
                    <Select
                      id="inventory-create-product-unit"
                      label="Unidad de medida"
                      aria-label="Unidad de medida"
                      options={[...INVENTORY_UNIT_OF_MEASURE_OPTIONS]}
                      value={field.value}
                      {...(errors.unitOfMeasure?.message
                        ? { error: errors.unitOfMeasure.message }
                        : {})}
                      onChange={(event) => field.onChange(event.target.value)}
                    />
                  )}
                />
              </div>

              <div className="min-w-0">
                <Input label="Marca" aria-label="Marca" {...register('brand')} />
              </div>
              <div className="min-w-0">
                <Input
                  label="Modelo"
                  aria-label="Modelo"
                  helperText="Opcional. Ambos forman parte del código del producto, que no se puede modificar después."
                  {...register('model')}
                />
              </div>

              <div className="min-w-0">
                <Input
                  label={INVENTORY_BARCODE_LABEL}
                  aria-label={INVENTORY_BARCODE_LABEL}
                  helperText={INVENTORY_BARCODE_CREATE_HELP_TEXT}
                  error={errors.barcode?.message}
                  {...register('barcode')}
                />
              </div>

              <div className="min-w-0">
                <Controller
                  name="barcodeType"
                  control={control}
                  render={({ field }) => (
                    <Select
                      id="inventory-create-product-barcode-type"
                      label={INVENTORY_BARCODE_TYPE_LABEL}
                      aria-label={INVENTORY_BARCODE_TYPE_LABEL}
                      options={[
                        { value: '', label: INVENTORY_BARCODE_NO_CODE_LABEL },
                        ...INVENTORY_BARCODE_TYPE_OPTIONS,
                      ]}
                      value={field.value}
                      {...(errors.barcodeType?.message
                        ? { error: errors.barcodeType.message }
                        : {})}
                      onChange={(event) => field.onChange(event.target.value)}
                      helperText="Va junto al código: uno sin el otro se rechaza."
                    />
                  )}
                />
              </div>

              {skuPreview ? (
                <Alert variant="info" live="off" className="min-w-0 md:col-span-2">
                  <AlertTitle>Código sugerido</AlertTitle>
                  <AlertDescription>
                    <span className="block font-mono text-xs">{skuPreview}</span>
                    <span className="block text-xs">
                      Se asigna automáticamente al crear el producto.
                    </span>
                  </AlertDescription>
                </Alert>
              ) : null}

              <details className="group rounded-2xl border border-line p-4 md:col-span-2 min-w-0">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-iwana-primary dark:text-white/90">
                      Agregar descripción
                    </p>
                    <p className="mt-1 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                      La puedes completar más adelante. No forma parte del código del producto.
                    </p>
                  </div>
                  <ChevronDown
                    className="h-4 w-4 shrink-0 text-iwana-neutral-700 transition-transform dark:text-iwana-neutral-400 group-open:rotate-180"
                    aria-hidden
                  />
                </summary>

                <div className="mt-4 space-y-4">
                  <Textarea
                    id="inventory-create-product-description"
                    label="Descripción"
                    {...register('description')}
                  />
                </div>
              </details>
            </div>
          </div>
        </form>
      </OperationalSidePeek>

      <PortalDiscardChangesDialog
        open={discardOpen}
        onConfirm={confirmDiscard}
        onCancel={cancelDiscard}
      />
    </>
  );
}
