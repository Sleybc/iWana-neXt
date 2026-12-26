'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Select,
  Textarea,
  useLeaveGuard,
} from '@iwana/ui';
import { INSTALLATION_EQUIPMENT_CATEGORY_CODE, InventoryCategoryStatus } from '@iwana/shared';
import type {
  CreateInventoryCategoryDto,
  InventoryCategoryRecord,
  UpdateInventoryCategoryDto,
} from '@/lib/api-client';
import { inventoryApi } from '@/lib/api-client';
import { getInventoryCategoryStatusLabel } from './inventory-category-labels';
import {
  buildTakenCodePrefixSet,
  isValidCategoryCodePrefix,
  resolveCategoryCreateValues,
  resolveCategorySortOrder,
  sanitizeAlnumUpper,
  suggestCategoryCodePrefix,
  suggestNextCategorySortOrder,
} from './inventory-category-code';

interface CategoryFormState {
  code: string;
  codePrefix: string;
  name: string;
  description: string;
  status: InventoryCategoryStatus;
  sortOrder: string;
}

function defaultFormState(): CategoryFormState {
  return {
    code: '',
    codePrefix: '',
    name: '',
    description: '',
    status: InventoryCategoryStatus.ACTIVE,
    sortOrder: '0',
  };
}

function formFromCategory(category: InventoryCategoryRecord): CategoryFormState {
  return {
    code: category.code,
    codePrefix: category.codePrefix,
    name: category.name,
    description: category.description ?? '',
    status: category.status,
    sortOrder: String(category.sortOrder),
  };
}

function buildUpdatePayload(form: CategoryFormState): UpdateInventoryCategoryDto {
  return {
    code: form.code.trim(),
    name: form.name.trim(),
    description: form.description.trim() || null,
    status: form.status,
    sortOrder: Number.parseInt(form.sortOrder || '0', 10),
  };
}

interface InventoryCategoryDrawerProps {
  open: boolean;
  category: InventoryCategoryRecord | null;
  existingCategories?: InventoryCategoryRecord[];
  isSubmitting: boolean;
  error: string | null;
  /** Sin `inventory.stock.manage` la categoría solo se consulta. */
  canManage?: boolean;
  onClose: () => void;
  onCreate: (payload: CreateInventoryCategoryDto) => Promise<void>;
  onUpdate: (id: string, payload: UpdateInventoryCategoryDto) => Promise<void>;
}

export function InventoryCategoryDrawer({
  open,
  category,
  existingCategories = [],
  isSubmitting,
  error,
  canManage = true,
  onClose,
  onCreate,
  onUpdate,
}: InventoryCategoryDrawerProps) {
  const [form, setForm] = useState<CategoryFormState>(defaultFormState());
  const [baselineForm, setBaselineForm] = useState<CategoryFormState | null>(null);
  const [codePrefixTouched, setCodePrefixTouched] = useState(false);
  const [sortOrderTouched, setSortOrderTouched] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const isEditing = category !== null;
  const hasProducts = (category?.productCount ?? 0) > 0;
  // El servidor rechaza cambiarlo: la plantilla de instalación pide material de esta categoría.
  const usedByInstallations = category?.code === INSTALLATION_EQUIPMENT_CATEGORY_CODE;
  const takenCodePrefixes = useMemo(
    () => buildTakenCodePrefixSet(existingCategories, category?.id),
    [category?.id, existingCategories],
  );

  useEffect(() => {
    if (!open) {
      setBaselineForm(null);
      return;
    }

    setValidationError(null);
    setCodePrefixTouched(false);
    setSortOrderTouched(false);
    const initialForm = category
      ? formFromCategory(category)
      : {
          ...defaultFormState(),
          sortOrder: String(suggestNextCategorySortOrder(existingCategories)),
        };
    setBaselineForm(initialForm);
    setForm(initialForm);
  }, [open, category]);

  // Solo el prefijo escrito a mano viaja a la API: depender de `form.codePrefix` volvía a pedir la
  // sugerencia cada vez que la respuesta anterior cambiaba el prefijo.
  const typedCodePrefix = codePrefixTouched ? form.codePrefix.trim() : '';

  useEffect(() => {
    if (!open || isEditing || !form.name.trim()) {
      return;
    }

    // Una sugerencia pedida con datos anteriores no pisa el formulario vigente.
    let cancelled = false;
    const timeout = window.setTimeout(() => {
      const params = {
        name: form.name.trim(),
        ...(typedCodePrefix ? { codePrefix: typedCodePrefix } : {}),
      };

      void inventoryApi
        .suggestCategoryPrefix(params)
        .then((suggestion) => {
          if (cancelled) return;
          setForm((current) => ({
            ...current,
            codePrefix: codePrefixTouched ? current.codePrefix : suggestion.codePrefix,
            sortOrder: sortOrderTouched ? current.sortOrder : String(suggestion.sortOrder),
          }));
        })
        .catch(() => {
          if (cancelled) return;
          setForm((current) => ({
            ...current,
            codePrefix: codePrefixTouched
              ? current.codePrefix
              : suggestCategoryCodePrefix(form.name.trim(), takenCodePrefixes),
          }));
        });
    }, 300);

    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [
    open,
    isEditing,
    form.name,
    typedCodePrefix,
    codePrefixTouched,
    sortOrderTouched,
    takenCodePrefixes,
  ]);

  const isDirty = isEditing
    ? baselineForm !== null && JSON.stringify(form) !== JSON.stringify(baselineForm)
    : form.name.trim().length > 0 ||
      form.description.trim().length > 0 ||
      codePrefixTouched ||
      sortOrderTouched;

  const { guarded, dialog: discardDialog } = useLeaveGuard(open && isDirty);
  const requestClose = () => guarded(onClose);

  function shouldAutoSuggestPrefix(formState: CategoryFormState): boolean {
    return !codePrefixTouched || !formState.codePrefix.trim();
  }

  function shouldAutoSuggestSortOrder(formState: CategoryFormState): boolean {
    return !sortOrderTouched;
  }

  function buildCreatePayload(formState: CategoryFormState): CreateInventoryCategoryDto {
    const { code, codePrefix } = resolveCategoryCreateValues(
      formState.name,
      formState.codePrefix,
      takenCodePrefixes,
      shouldAutoSuggestPrefix(formState),
    );

    return {
      code,
      codePrefix,
      name: formState.name.trim(),
      description: formState.description.trim() || null,
      status: formState.status,
      sortOrder: resolveCategorySortOrder(
        formState.sortOrder,
        existingCategories,
        shouldAutoSuggestSortOrder(formState),
      ),
    };
  }

  function updateName(value: string) {
    setForm((current) => {
      const next = { ...current, name: value };
      if (!codePrefixTouched && value.trim()) {
        next.codePrefix = suggestCategoryCodePrefix(value.trim(), takenCodePrefixes);
      }
      return next;
    });
  }

  function updateCodePrefix(value: string) {
    const sanitized = sanitizeAlnumUpper(value).slice(0, 3);
    setCodePrefixTouched(true);
    setForm((current) => ({ ...current, codePrefix: sanitized }));
  }

  function updateSortOrder(value: string) {
    setSortOrderTouched(true);
    setForm((current) => ({ ...current, sortOrder: value }));
  }

  function updateForm<K extends keyof CategoryFormState>(key: K, value: CategoryFormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function handleSubmit() {
    if (!form.name.trim()) {
      setValidationError('Completa el nombre de la categoría.');
      return;
    }

    if (!isEditing) {
      const trimmedPrefix = form.codePrefix.trim();
      if (codePrefixTouched && trimmedPrefix) {
        const sanitizedPrefix = sanitizeAlnumUpper(trimmedPrefix).slice(0, 3);
        if (!isValidCategoryCodePrefix(sanitizedPrefix)) {
          setValidationError(
            'El prefijo de producto debe tener entre 2 y 3 caracteres alfanuméricos en mayúscula.',
          );
          return;
        }
      }

      const { code, codePrefix } = resolveCategoryCreateValues(
        form.name,
        form.codePrefix,
        takenCodePrefixes,
        shouldAutoSuggestPrefix(form),
      );

      if (!code) {
        setValidationError('El nombre debe incluir al menos una letra o un número.');
        return;
      }

      if (!isValidCategoryCodePrefix(codePrefix)) {
        setValidationError(
          'El prefijo de producto debe tener entre 2 y 3 caracteres alfanuméricos en mayúscula.',
        );
        return;
      }
    } else if (!form.code.trim()) {
      setValidationError('Completa el código de la categoría.');
      return;
    }

    setValidationError(null);

    if (isEditing && category) {
      await onUpdate(category.id, buildUpdatePayload(form));
      return;
    }

    await onCreate(buildCreatePayload(form));
  }

  if (!open) {
    return null;
  }

  const title = isEditing ? 'Editar categoría' : 'Nueva categoría';

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) requestClose();
        }}
      >
        <DialogContent size="md" busy={isSubmitting}>
          <DialogHeader>
            <p className="portal-eyebrow">Catálogo</p>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>
              Define cómo se clasifican los productos y cómo se emite el prefijo de nuevos códigos.
            </DialogDescription>
            <div className="flex flex-wrap gap-2 pt-1">
              <Badge
                variant={form.status === InventoryCategoryStatus.ACTIVE ? 'primary' : 'neutral'}
              >
                {getInventoryCategoryStatusLabel(form.status)}
              </Badge>
              {isEditing ? (
                <Badge variant="neutral">{category?.productCount ?? 0} productos</Badge>
              ) : null}
            </div>
          </DialogHeader>
          <DialogBody className="space-y-4">
            {error ? (
              <Alert variant="error">
                <AlertTitle>No fue posible guardar</AlertTitle>
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            ) : null}
            {validationError ? (
              <Alert variant="warning">
                <AlertTitle>Revisa el formulario</AlertTitle>
                <AlertDescription>{validationError}</AlertDescription>
              </Alert>
            ) : null}
            {isEditing && hasProducts ? (
              <Alert variant="info">
                <AlertTitle>Categoría en uso</AlertTitle>
                <AlertDescription>
                  Esta categoría tiene productos asociados. Solo puedes editarla
                  {usedByInstallations ? '.' : ' o inactivarla.'}
                </AlertDescription>
              </Alert>
            ) : null}

            <Input
              label="Nombre"
              value={form.name}
              onChange={(event) => updateName(event.target.value)}
            />
            {!isEditing ? (
              <Input
                label="Prefijo de código"
                value={form.codePrefix}
                onChange={(event) => updateCodePrefix(event.target.value)}
                helperText="Se genera automáticamente desde el nombre y se usa para crear los códigos de los productos (ej. CFO-SER-ONT-ZTE-F601). Puedes ajustarlo antes de guardar; no se puede cambiar después."
              />
            ) : (
              <>
                <Input
                  label="Código"
                  value={form.code}
                  onChange={(event) => updateForm('code', event.target.value)}
                  disabled={hasProducts || usedByInstallations}
                  {...(usedByInstallations
                    ? {
                        helperText:
                          'Las órdenes de instalación usan esta categoría, por eso su código no se puede cambiar.',
                      }
                    : {})}
                />
                <Input
                  label="Prefijo de código"
                  value={form.codePrefix}
                  disabled
                  helperText="Prefijo usado en los códigos de producto de esta categoría. No se puede modificar después de crear la categoría."
                />
              </>
            )}
            <Textarea
              label="Descripción corta"
              rows={3}
              value={form.description}
              onChange={(event) => updateForm('description', event.target.value)}
            />
            <Select
              label="Estado"
              value={form.status}
              {...(usedByInstallations && category?.status === InventoryCategoryStatus.ACTIVE
                ? {
                    disabled: true,
                    helperText:
                      'Las órdenes de instalación usan esta categoría, por eso no se puede desactivar.',
                  }
                : {})}
              options={Object.values(InventoryCategoryStatus).map((value) => ({
                value,
                label: getInventoryCategoryStatusLabel(value),
              }))}
              onChange={(event) =>
                updateForm('status', event.target.value as InventoryCategoryStatus)
              }
            />
            <Input
              label="Orden"
              type="number"
              min={0}
              value={form.sortOrder}
              onChange={(event) => updateSortOrder(event.target.value)}
              {...(!isEditing
                ? {
                    helperText:
                      'Se asigna automáticamente al final del listado. Puedes cambiarlo si necesitas otra posición.',
                  }
                : {})}
            />
          </DialogBody>
          <DialogFooter>
            <Button
              type="button"
              variant="secondary"
              onClick={requestClose}
              disabled={isSubmitting}
            >
              Cancelar
            </Button>
            {canManage ? (
              <Button type="button" loading={isSubmitting} onClick={() => void handleSubmit()}>
                {isEditing ? 'Guardar cambios' : 'Crear categoría'}
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {discardDialog}
    </>
  );
}
