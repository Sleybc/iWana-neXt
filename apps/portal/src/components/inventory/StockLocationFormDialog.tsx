'use client';

import { useEffect, useMemo, useState } from 'react';
import { StockLocationStatus, StockLocationType } from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  AlertTitle,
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
} from '@iwana/ui';
import type {
  CreateStockLocationDto,
  InternalUser,
  StockLocationRecord,
  UpdateStockLocationDto,
} from '@/lib/api-client';
import { buildInternalUserLabel, mapUsersToSelectOptions } from '@/lib/portal-user-options';
import { getStockLocationStatusLabel, getStockLocationTypeLabel } from './inventory-labels';
import { resolveNextStockLocationCode } from './inventory-location-code';
import { parseTypedNumber, typedNumberError } from './decimal-cents';

const MOBILE_LOCATION_TYPES = new Set<StockLocationType>([
  StockLocationType.MOBILE_TECHNICIAN,
  StockLocationType.MOBILE_CREW,
]);

interface StockLocationFormValues {
  name: string;
  type: StockLocationType;
  status: StockLocationStatus;
  responsibleRefId: string;
  maxCapacity: string;
}

interface StockLocationFormDialogProps {
  open: boolean;
  location?: StockLocationRecord | null;
  existingLocations?: StockLocationRecord[];
  operationalUsers: InternalUser[];
  isLoadingUsers?: boolean;
  usersLoadError?: string | null;
  isSubmitting: boolean;
  error: string | null;
  onClose: () => void;
  onCreate: (payload: CreateStockLocationDto) => Promise<void>;
  onUpdate: (id: string, payload: UpdateStockLocationDto) => Promise<void>;
  /** Una bodega móvil se cambia en su unidad. */
  onOpenUnit?: ((unitId: string) => void) | undefined;
}

function buildInitialValues(location?: StockLocationRecord | null): StockLocationFormValues {
  return {
    name: location?.name ?? '',
    type: location?.type ?? StockLocationType.MAIN_WAREHOUSE,
    status: location?.status ?? StockLocationStatus.ACTIVE,
    responsibleRefId: location?.responsibleRefId ?? '',
    maxCapacity: location?.maxCapacity ?? '',
  };
}

export function StockLocationFormDialog({
  open,
  location,
  existingLocations = [],
  operationalUsers,
  isLoadingUsers = false,
  usersLoadError = null,
  isSubmitting,
  error,
  onClose,
  onCreate,
  onUpdate,
  onOpenUnit,
}: StockLocationFormDialogProps) {
  const [values, setValues] = useState<StockLocationFormValues>(buildInitialValues(location));
  const isEditing = Boolean(location);
  // La API no crea bodegas móviles ni deja cambiar su responsable o estado.
  const isMobile = MOBILE_LOCATION_TYPES.has(values.type);

  useEffect(() => {
    if (!open) {
      setValues(buildInitialValues(location));
      return;
    }

    setValues(buildInitialValues(location));
  }, [location, open]);

  const responsibleOptions = useMemo(
    () => mapUsersToSelectOptions(operationalUsers, { value: '', label: 'Sin persona a cargo' }),
    [operationalUsers],
  );

  const selectedResponsibleLabel = useMemo(() => {
    if (!values.responsibleRefId) {
      return null;
    }

    const matchedUser = operationalUsers.find((user) => user.id === values.responsibleRefId);
    return matchedUser ? buildInternalUserLabel(matchedUser) : null;
  }, [operationalUsers, values.responsibleRefId]);

  const codePreview = useMemo(() => {
    if (isEditing) {
      return null;
    }

    return resolveNextStockLocationCode(
      existingLocations.map((entry) => entry.code),
      values.type,
    );
  }, [existingLocations, isEditing, values.type]);

  const submitDisabled = useMemo(() => {
    if (!values.name.trim()) {
      return true;
    }

    // `NaN >= 0` es falso: lo ilegible también bloquea.
    if (!(parseTypedNumber(values.maxCapacity) >= 0)) {
      return true;
    }

    if (isLoadingUsers) {
      return true;
    }

    return false;
  }, [isLoadingUsers, values.maxCapacity, values.name]);

  async function handleSubmit() {
    const normalizedResponsible = values.responsibleRefId.trim() || null;
    const normalizedCapacity = values.maxCapacity.trim()
      ? parseTypedNumber(values.maxCapacity)
      : null;

    if (isEditing && location) {
      await onUpdate(location.id, {
        name: values.name.trim(),
        ...(isMobile ? {} : { status: values.status, responsibleRefId: normalizedResponsible }),
        maxCapacity: normalizedCapacity,
      });
      return;
    }

    await onCreate({
      name: values.name.trim(),
      type: values.type,
      status: values.status,
      responsibleRefId: normalizedResponsible,
      maxCapacity: normalizedCapacity,
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent size="md" busy={isSubmitting}>
        <DialogHeader>
          <p className="portal-eyebrow">Bodegas</p>
          <DialogTitle className="mt-1">{isEditing ? 'Editar bodega' : 'Crear bodega'}</DialogTitle>
          <DialogDescription>
            {isEditing
              ? 'Cambia los datos de la bodega sin modificar su código ni su tipo.'
              : 'Cuéntanos cómo se usará esta bodega. El código se creará al guardarla.'}
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="space-y-5">
          {isEditing ? (
            <section aria-labelledby="stock-location-identification-heading" className="space-y-3">
              <h3 id="stock-location-identification-heading" className="portal-eyebrow">
                Datos básicos
              </h3>
              <div className="grid gap-4 md:grid-cols-2">
                <Input label="Código de bodega" value={location?.code ?? ''} readOnly />
                <Input label="Tipo" value={getStockLocationTypeLabel(values.type)} readOnly />
              </div>
            </section>
          ) : null}

          <section aria-labelledby="stock-location-operation-heading" className="space-y-4">
            <h3 id="stock-location-operation-heading" className="portal-eyebrow">
              Uso de la bodega
            </h3>

            <div className="grid gap-4 md:grid-cols-2">
              {!isEditing ? (
                <Select
                  label="Tipo"
                  className="md:col-span-2"
                  value={values.type}
                  options={Object.values(StockLocationType)
                    .filter((type) => !MOBILE_LOCATION_TYPES.has(type))
                    .map((type) => ({ value: type, label: getStockLocationTypeLabel(type) }))}
                  onChange={(event) =>
                    setValues((current) => ({
                      ...current,
                      type: event.target.value as StockLocationType,
                    }))
                  }
                />
              ) : null}

              <Input
                label="Nombre de la bodega"
                requiredIndicator
                autoFocus={!isEditing}
                value={values.name}
                onChange={(event) =>
                  setValues((current) => ({ ...current, name: event.target.value }))
                }
              />

              {isMobile && location ? (
                <Alert variant="info" className="md:col-span-2">
                  <AlertDescription>
                    Es una unidad móvil: el responsable y el estado se cambian en Unidades móviles.
                    {values.type === StockLocationType.MOBILE_TECHNICIAN && onOpenUnit ? (
                      <Button
                        type="button"
                        variant="link"
                        className="ml-1"
                        onClick={() => onOpenUnit(location.id)}
                      >
                        Ir a la unidad
                      </Button>
                    ) : null}
                  </AlertDescription>
                </Alert>
              ) : (
                <>
                  <Select
                    label="Estado"
                    value={values.status}
                    options={Object.values(StockLocationStatus).map((status) => ({
                      value: status,
                      label: getStockLocationStatusLabel(status),
                    }))}
                    onChange={(event) =>
                      setValues((current) => ({
                        ...current,
                        status: event.target.value as StockLocationStatus,
                      }))
                    }
                  />

                  <Select
                    label="Persona a cargo"
                    className="md:col-span-2"
                    value={values.responsibleRefId}
                    options={responsibleOptions}
                    disabled={isLoadingUsers}
                    onChange={(event) =>
                      setValues((current) => ({
                        ...current,
                        responsibleRefId: event.target.value,
                      }))
                    }
                    helperText={
                      usersLoadError
                        ? 'No fue posible cargar usuarios. Intenta cerrar y abrir el formulario.'
                        : isLoadingUsers
                          ? 'Cargando personas de la empresa…'
                          : 'Puedes dejarlo vacío si nadie queda a cargo.'
                    }
                  />

                  {selectedResponsibleLabel ? (
                    <p className="md:col-span-2 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                      Persona a cargo: {selectedResponsibleLabel}
                    </p>
                  ) : null}
                </>
              )}

              <Input
                label="Límite de unidades"
                type="number"
                min="0"
                step="0.01"
                value={values.maxCapacity}
                error={typedNumberError(values.maxCapacity)}
                onChange={(event) =>
                  setValues((current) => ({ ...current, maxCapacity: event.target.value }))
                }
                helperText="Déjalo vacío si no necesitas controlar un límite."
              />
            </div>
          </section>

          {codePreview ? (
            <Alert variant="info">
              <AlertTitle>Código que usaremos</AlertTitle>
              <AlertDescription>
                {
                  <>
                    <p className="font-mono text-sm">{codePreview}</p>
                    <p className="mt-1 text-sm">Lo asignaremos cuando guardes la bodega.</p>
                  </>
                }
              </AlertDescription>
            </Alert>
          ) : null}

          {usersLoadError ? (
            <Alert variant="warning">
              <AlertTitle>Usuarios no disponibles</AlertTitle>
              <AlertDescription>{usersLoadError}</AlertDescription>
            </Alert>
          ) : null}

          {error ? (
            <Alert variant="error">
              <AlertTitle>
                {isEditing
                  ? 'No fue posible actualizar la bodega'
                  : 'No fue posible crear la bodega'}
              </AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
        </DialogBody>

        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onClose} disabled={isSubmitting}>
            Cancelar
          </Button>
          <Button
            type="button"
            loading={isSubmitting}
            disabled={submitDisabled}
            onClick={() => void handleSubmit()}
          >
            {isEditing ? 'Guardar cambios' : 'Crear bodega'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
