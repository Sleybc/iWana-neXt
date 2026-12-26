'use client';

import { useState } from 'react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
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

export interface SaleFormState {
  itemId: string;
  locationId: string;
  quantity: string;
  commercialRefId: string;
  serialNumber: string;
  notes: string;
}

export interface ReturnFormState {
  itemId: string;
  sourceLocationId: string;
  destinationLocationId: string;
  quantity: string;
  serialNumber: string;
  targetStatus: SerializedAssetStatus;
  notes: string;
}

interface MovementsWorkspaceProps {
  saleForm: SaleFormState;
  onSaleFormChange: (next: SaleFormState) => void;
  returnForm: ReturnFormState;
  onReturnFormChange: (next: ReturnFormState) => void;
  saleSerialControl: SerialControl;
  returnSerialControl: SerialControl;
  isSubmittingMovement: boolean;
  movementError: string | null;
  onSale: () => void;
  onReturn: () => void;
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
}: MovementsWorkspaceProps) {
  const [saleItemLabel, setSaleItemLabel] = useState<string | null>(null);
  const [saleLocationLabel, setSaleLocationLabel] = useState<string | null>(null);
  const [returnItemLabel, setReturnItemLabel] = useState<string | null>(null);
  const [returnSourceLabel, setReturnSourceLabel] = useState<string | null>(null);
  const [returnDestinationLabel, setReturnDestinationLabel] = useState<string | null>(null);

  const returnTargetStatusOptions = RETURN_TARGET_STATUSES.map((status) => ({
    value: status,
    label: getSerializedAssetStatusLabel(status),
  }));

  const saleMissingSerial = saleSerialControl === 'required' && !saleForm.serialNumber.trim();
  const returnHasSerial = Boolean(returnForm.serialNumber.trim());
  const returnMissingSerial = returnSerialControl === 'required' && !returnHasSerial;
  const showTargetStatus =
    returnSerialControl === 'required' || (returnSerialControl === 'unknown' && returnHasSerial);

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
              selectedLabel={saleItemLabel}
              onChange={(itemId, item) => {
                setSaleItemLabel(item ? item.label : null);
                onSaleFormChange({
                  ...saleForm,
                  itemId: itemId ?? '',
                  serialNumber: keepUnlessReplaced(saleForm.itemId, itemId, saleForm.serialNumber),
                });
              }}
            />
            <InventoryLocationPicker
              id="sale-location"
              label="Ubicación"
              value={saleForm.locationId || null}
              selectedLabel={saleLocationLabel}
              onChange={(locationId, item) => {
                setSaleLocationLabel(item ? item.label : null);
                onSaleFormChange({ ...saleForm, locationId: locationId ?? '' });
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
                saleMissingSerial
              }
              onClick={onSale}
            >
              Registrar venta
            </Button>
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
              selectedLabel={returnItemLabel}
              onChange={(itemId, item) => {
                setReturnItemLabel(item ? item.label : null);
                onReturnFormChange({
                  ...returnForm,
                  itemId: itemId ?? '',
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
              selectedLabel={returnSourceLabel}
              onChange={(locationId, item) => {
                setReturnSourceLabel(item ? item.label : null);
                onReturnFormChange({
                  ...returnForm,
                  sourceLocationId: locationId ?? '',
                });
              }}
            />
            <InventoryLocationPicker
              id="return-destination"
              label="Bodega de destino"
              value={returnForm.destinationLocationId || null}
              selectedLabel={returnDestinationLabel}
              onChange={(locationId, item) => {
                setReturnDestinationLabel(item ? item.label : null);
                onReturnFormChange({
                  ...returnForm,
                  destinationLocationId: locationId ?? '',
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
                returnMissingSerial
              }
              onClick={onReturn}
            >
              Registrar devolución
            </Button>
          </div>
        </Panel>
      </div>

      {movementError ? (
        <Alert variant="error">
          <AlertTitle>No fue posible registrar el movimiento</AlertTitle>
          <AlertDescription>{movementError}</AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}
