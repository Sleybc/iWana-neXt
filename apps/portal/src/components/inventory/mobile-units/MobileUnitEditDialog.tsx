'use client';

import { useState } from 'react';
import {
  Alert,
  AlertDescription,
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
import type { MobileUnitDetail, UpdateMobileUnitInput } from '@iwana/shared';
import { inventoryApi } from '@/lib/api-client';
import { mobileUnitErrorMessage } from './mobile-unit-utils';

interface MobileUnitEditDialogProps {
  unit: MobileUnitDetail;
  onClose: () => void;
  onSaved: () => void;
}

export function MobileUnitEditDialog({ unit, onClose, onSaved }: MobileUnitEditDialogProps) {
  const currentVehicle = unit.vehicle?.assetId ?? '';
  const [name, setName] = useState(unit.name);
  const [vehicleId, setVehicleId] = useState(currentVehicle);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const changes: UpdateMobileUnitInput = {
    ...(name.trim() !== unit.name ? { name: name.trim() } : {}),
    ...(vehicleId !== currentVehicle ? { vehicleAssetId: vehicleId || null } : {}),
  };
  // El vehículo tiene que ser un equipo con serial que ya esté en la unidad.
  const vehicleOptions = [
    { value: '', label: 'Sin vehículo' },
    ...unit.contents
      .filter((line) => line.serializedAssetId && line.serialNumber)
      .map((line) => ({
        value: line.serializedAssetId!,
        label: `${line.itemName} · ${line.serialNumber}`,
      })),
  ];

  async function handleSave() {
    setBusy(true);
    setError(null);
    try {
      await inventoryApi.mobileUnits.update(unit.id, changes);
      onSaved();
    } catch (saveError) {
      setError(mobileUnitErrorMessage(saveError, 'No fue posible guardar los cambios.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent size="md" busy={busy}>
        <DialogHeader>
          <p className="portal-eyebrow">Unidades móviles</p>
          <DialogTitle className="mt-1">Editar unidad</DialogTitle>
          <DialogDescription>Cambia el nombre o el vehículo de la unidad.</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <Input
            label="Nombre"
            requiredIndicator
            maxLength={200}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <Select
            label="Vehículo"
            value={vehicleId}
            options={vehicleOptions}
            helperText="Para usar otro vehículo, primero entrégalo a la unidad."
            onChange={(event) => setVehicleId(event.target.value)}
          />
          {error ? (
            <Alert variant="error">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
            Cancelar
          </Button>
          <Button
            type="button"
            loading={busy}
            disabled={!name.trim() || Object.keys(changes).length === 0}
            onClick={() => void handleSave()}
          >
            Guardar cambios
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
