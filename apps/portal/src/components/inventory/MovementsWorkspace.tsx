'use client';

import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  EmptyState,
  Input,
  Panel,
  Select,
  Textarea,
} from '@iwana/ui';
import { SerializedAssetStatus } from '@iwana/shared';
import { getSerializedAssetStatusLabel } from './inventory-labels';
import { InventoryItemPicker } from './InventoryItemPicker';
import { InventoryLocationPicker } from './InventoryLocationPicker';
import { keepUnlessReplaced, type SerialControl } from './use-serial-control';
import { typedNumberError, UNREADABLE_NUMBER_MESSAGE } from './decimal-cents';

// Las etiquetas viajan con el formulario: la sección se desmonta al cambiar a otra y, sin ellas,
// los campos volverían vacíos conservando su valor.
export interface SaleFormState {
  itemId: string;
  itemLabel?: string | null;
  locationId: string;
  locationLabel?: string | null;
  quantity: string;
  commercialRefId: string;
  serialNumber: string;
  notes: string;
}

export interface ReturnFormState {
  itemId: string;
  itemLabel?: string | null;
  sourceLocationId: string;
  sourceLabel?: string | null;
  destinationLocationId: string;
  destinationLabel?: string | null;
  quantity: string;
  serialNumber: string;
  targetStatus: SerializedAssetStatus;
  notes: string;
}

interface MovementsWorkspaceProps {
  /** Sin `inventory.stock.manage` no hay nada que registrar. */
  canManage?: boolean;
  saleForm: SaleFormState;
  onSaleFormChange: (next: SaleFormState) => void;
  returnForm: ReturnFormState;
  onReturnFormChange: (next: ReturnFormState) => void;
  saleSerialControl: SerialControl;
  returnSerialControl: SerialControl;
  isSubmittingMovement: boolean;
  /** El rechazo se muestra en el formulario que lo provocó. */
  movementError: { form: 'sale' | 'return'; message: string } | null;
  onSale: () => void;
  onReturn: () => void;
}

function MovementError({ message }: { message: string }) {
  return (
    <Alert variant="error">
      <AlertTitle>No fue posible registrar el movimiento</AlertTitle>
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}

function SerialInput({
  control,
  requiredHelp,
  value,
  onChange,
}: {
  control: SerialControl;
  requiredHelp: string;
  value: string;
  onChange: (next: string) => void;
}) {
  if (control === 'none') return null;
  const required = control === 'required';

  return (
    <Input
      label={required ? 'Serial' : 'Serial (opcional)'}
      required={required}
      requiredIndicator={required}
      helperText={required ? requiredHelp : undefined}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

/** Con serial es una unidad: la cantidad se muestra fija. */
function quantityFieldProps(control: SerialControl, quantity: string, fixedHelp: string) {
  return control === 'required'
    ? { value: '1', readOnly: true, helperText: fixedHelp }
    : { value: quantity };
}

const RETURN_TARGET_STATUSES = [
  SerializedAssetStatus.IN_TRANSIT,
  SerializedAssetStatus.IN_TESTING,
] as const;

export function MovementsWorkspace({
  saleForm,
  onSaleFormChange,
  returnForm,
  onReturnFormChange,
  saleSerialControl,
  returnSerialControl,
  isSubmittingMovement,
  movementError,
  onSale,
  onReturn,
  canManage = true,
}: MovementsWorkspaceProps) {
  const returnTargetStatusOptions = RETURN_TARGET_STATUSES.map((status) => ({
    value: status,
    label: getSerializedAssetStatusLabel(status),
  }));

  const saleMissingSerial = saleSerialControl === 'required' && !saleForm.serialNumber.trim();
  const returnHasSerial = Boolean(returnForm.serialNumber.trim());
  const returnMissingSerial = returnSerialControl === 'required' && !returnHasSerial;
  // Con serial la cantidad es 1 y lo escrito no se usa.
  const unreadableSale =
    saleSerialControl !== 'required' && Boolean(typedNumberError(saleForm.quantity));
  const unreadableReturn =
    returnSerialControl !== 'required' && Boolean(typedNumberError(returnForm.quantity));
  const showTargetStatus =
    returnSerialControl === 'required' || (returnSerialControl === 'unknown' && returnHasSerial);

  if (!canManage) {
    return (
      <EmptyState
        variant="block"
        title="Sin permiso para registrar movimientos"
        message="Pide a quien administra los accesos el permiso para gestionar existencias."
      />
    );
  }

  return (
    <div className="space-y-6" data-testid="movements-workspace">
      <div className="grid gap-6 xl:grid-cols-2">
        <Panel
          title="Registrar venta"
          description="Descuenta unidades desde una bodega y asocia la salida a una referencia comercial."
        >
          <div className="grid gap-4">
            <InventoryItemPicker
              id="sale-item"
              label="Producto"
              value={saleForm.itemId || null}
              selectedLabel={saleForm.itemLabel ?? null}
              onChange={(itemId, item) => {
                onSaleFormChange({
                  ...saleForm,
                  itemId: itemId ?? '',
                  itemLabel: item?.label ?? null,
                  serialNumber: keepUnlessReplaced(saleForm.itemId, itemId, saleForm.serialNumber),
                });
              }}
            />
            <InventoryLocationPicker
              id="sale-location"
              label="Ubicación"
              value={saleForm.locationId || null}
              selectedLabel={saleForm.locationLabel ?? null}
              onChange={(locationId, item) => {
                onSaleFormChange({
                  ...saleForm,
                  locationId: locationId ?? '',
                  locationLabel: item?.label ?? null,
                });
              }}
            />
            <Input
              label="Cantidad"
              type="number"
              min="0"
              step="0.01"
              {...quantityFieldProps(
                saleSerialControl,
                saleForm.quantity,
                'Con serial se vende una unidad.',
              )}
              error={unreadableSale ? UNREADABLE_NUMBER_MESSAGE : undefined}
              onChange={(event) => onSaleFormChange({ ...saleForm, quantity: event.target.value })}
            />
            <Input
              label="Referencia comercial"
              value={saleForm.commercialRefId}
              onChange={(event) =>
                onSaleFormChange({ ...saleForm, commercialRefId: event.target.value })
              }
            />
            <SerialInput
              control={saleSerialControl}
              requiredHelp="Este producto se controla por serial. Indica el serial del equipo."
              value={saleForm.serialNumber}
              onChange={(serialNumber) => onSaleFormChange({ ...saleForm, serialNumber })}
            />
            <Textarea
              label="Notas"
              rows={3}
              value={saleForm.notes}
              onChange={(event) => onSaleFormChange({ ...saleForm, notes: event.target.value })}
            />
            <Button
              type="button"
              loading={isSubmittingMovement}
              disabled={
                !saleForm.itemId ||
                !saleForm.locationId ||
                !saleForm.commercialRefId ||
                saleMissingSerial ||
                unreadableSale
              }
              onClick={onSale}
            >
              Registrar venta
            </Button>
            {movementError?.form === 'sale' ? (
              <MovementError message={movementError.message} />
            ) : null}
          </div>
        </Panel>

        <Panel
          title="Recibir devolución"
          description="Registra material o activo devuelto por un técnico o cliente y muévelo a la bodega que corresponda."
        >
          <div className="grid gap-4">
            <InventoryItemPicker
              id="return-item"
              label="Producto"
              value={returnForm.itemId || null}
              selectedLabel={returnForm.itemLabel ?? null}
              onChange={(itemId, item) => {
                onReturnFormChange({
                  ...returnForm,
                  itemId: itemId ?? '',
                  itemLabel: item?.label ?? null,
                  serialNumber: keepUnlessReplaced(
                    returnForm.itemId,
                    itemId,
                    returnForm.serialNumber,
                  ),
                });
              }}
            />
            <InventoryLocationPicker
              id="return-source"
              label="Bodega de origen"
              value={returnForm.sourceLocationId || null}
              selectedLabel={returnForm.sourceLabel ?? null}
              onChange={(locationId, item) => {
                onReturnFormChange({
                  ...returnForm,
                  sourceLocationId: locationId ?? '',
                  sourceLabel: item?.label ?? null,
                });
              }}
            />
            <InventoryLocationPicker
              id="return-destination"
              label="Bodega de destino"
              value={returnForm.destinationLocationId || null}
              selectedLabel={returnForm.destinationLabel ?? null}
              onChange={(locationId, item) => {
                onReturnFormChange({
                  ...returnForm,
                  destinationLocationId: locationId ?? '',
                  destinationLabel: item?.label ?? null,
                });
              }}
            />
            <Input
              label="Cantidad"
              type="number"
              min="0"
              step="0.01"
              {...quantityFieldProps(
                returnSerialControl,
                returnForm.quantity,
                'Con serial se devuelve una unidad.',
              )}
              error={unreadableReturn ? UNREADABLE_NUMBER_MESSAGE : undefined}
              onChange={(event) =>
                onReturnFormChange({ ...returnForm, quantity: event.target.value })
              }
            />
            <SerialInput
              control={returnSerialControl}
              requiredHelp="Este producto se controla por serial. Indica el serial del equipo que devuelves."
              value={returnForm.serialNumber}
              onChange={(serialNumber) => onReturnFormChange({ ...returnForm, serialNumber })}
            />
            {showTargetStatus ? (
              <Select
                label="Estado del activo al llegar"
                helperText="En tránsito: el equipo sale del origen y no entra en la bodega hasta que registres su recepción como «En pruebas». En pruebas: entra en la bodega de destino."
                value={returnForm.targetStatus}
                onChange={(event) =>
                  onReturnFormChange({
                    ...returnForm,
                    targetStatus: event.target.value as SerializedAssetStatus,
                  })
                }
                options={returnTargetStatusOptions}
              />
            ) : null}
            <Textarea
              label="Notas"
              rows={3}
              value={returnForm.notes}
              onChange={(event) => onReturnFormChange({ ...returnForm, notes: event.target.value })}
            />
            <Button
              type="button"
              loading={isSubmittingMovement}
              disabled={
                !returnForm.itemId ||
                !returnForm.sourceLocationId ||
                !returnForm.destinationLocationId ||
                returnMissingSerial ||
                unreadableReturn
              }
              onClick={onReturn}
            >
              Registrar devolución
            </Button>
            {movementError?.form === 'return' ? (
              <MovementError message={movementError.message} />
            ) : null}
          </div>
        </Panel>
      </div>
    </div>
  );
}
