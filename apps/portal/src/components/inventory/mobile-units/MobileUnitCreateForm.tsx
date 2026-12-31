'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  CardContent,
  Checkbox,
  ErrorState,
  Input,
  Panel,
  Select,
  SkeletonBlock,
} from '@iwana/ui';
import { UserRole } from '@iwana/shared';
import { SearchablePicker, type SearchablePickerItem } from '@/components/shared/SearchablePicker';
import { inventoryApi } from '@/lib/api-client';
import { searchPickableSerializedAssets } from '../stock-issue-line-utils';
import { joinNames, mobileUnitErrorMessage } from './mobile-unit-utils';
import { useUnitCandidates } from './use-unit-candidates';

interface MobileUnitCreateFormProps {
  onCancel: () => void;
  onCreated: (unitId: string) => void;
}

export function MobileUnitCreateForm({ onCancel, onCreated }: MobileUnitCreateFormProps) {
  const people = useUnitCandidates();

  const [name, setName] = useState('');
  const [leadId, setLeadId] = useState('');
  const [assistantIds, setAssistantIds] = useState<string[]>([]);
  const [vehicle, setVehicle] = useState<SearchablePickerItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => headingRef.current?.focus(), []);

  const searchVehicles = useCallback(
    (query: string, signal: AbortSignal) =>
      searchPickableSerializedAssets({
        itemId: null,
        locationId: null,
        excludeDamaged: true,
        query,
        signal,
      }),
    [],
  );

  const candidates = people.data?.data ?? [];
  const lead = candidates.find((person) => person.userId === leadId);
  const contractorLead = lead?.category === UserRole.CONTRACTOR;
  const assistants = candidates.filter((person) => person.canAssist && person.userId !== leadId);
  const chosen = contractorLead
    ? []
    : assistants.filter((person) => assistantIds.includes(person.userId));
  const team = lead ? [lead, ...chosen] : [];

  async function handleCreate() {
    setBusy(true);
    setError(null);
    try {
      const unit = await inventoryApi.mobileUnits.create({
        name: name.trim(),
        leadUserId: leadId,
        assistantUserIds: chosen.map(({ userId }) => userId),
        vehicleAssetId: vehicle?.id ?? null,
      });
      onCreated(unit.id);
    } catch (createError) {
      setError(mobileUnitErrorMessage(createError, 'No fue posible crear la unidad.'));
      // La disponibilidad pudo cambiar mientras se llenaba el formulario.
      people.reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
        Volver a Unidades móviles
      </Button>
      <div>
        <h2
          ref={headingRef}
          tabIndex={-1}
          className="text-xl font-semibold text-iwana-primary outline-none md:text-2xl dark:text-white"
        >
          Crear unidad
        </h2>
        <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
          Un vehículo, una persona responsable y, si los hay, auxiliares.
        </p>
      </div>

      {people.failed ? (
        <ErrorState
          message="No pudimos cargar las personas."
          retryLabel="Reintentar"
          onRetry={people.reload}
        />
      ) : !people.data ? (
        <SkeletonBlock className="h-64" />
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_21rem]">
          <div className="space-y-4">
            <Panel title="La unidad" headingLevel={3}>
              <div className="space-y-4">
                <Input
                  label="Nombre"
                  requiredIndicator
                  maxLength={200}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
                <SearchablePicker
                  label="Vehículo (opcional)"
                  resource={{ singular: 'equipo', plural: 'equipos' }}
                  placeholder="Buscar por placa o serial"
                  value={vehicle?.id ?? null}
                  selectedItem={vehicle}
                  onChange={setVehicle}
                  onSearch={searchVehicles}
                />
                <Select
                  label="Responsable"
                  requiredIndicator
                  placeholder="Elige una persona"
                  value={leadId}
                  options={candidates
                    .filter((person) => !person.unavailableReason)
                    .map((person) => ({ value: person.userId, label: person.displayName }))}
                  onChange={(event) => setLeadId(event.target.value)}
                />
              </div>
            </Panel>
            <Panel
              title="Auxiliares"
              headingLevel={3}
              description="Opcional. Cada persona puede estar en una sola unidad."
            >
              {contractorLead ? (
                <p className="text-sm">Una unidad a cargo de un contratista no lleva auxiliares.</p>
              ) : assistants.length === 0 ? (
                <p className="text-sm">No hay técnicos que puedan ser auxiliares.</p>
              ) : (
                <ul className="divide-y divide-line-subtle">
                  {assistants.map((person) => (
                    <li key={person.userId} className="py-2">
                      <Checkbox
                        checked={assistantIds.includes(person.userId)}
                        disabled={Boolean(person.unavailableReason)}
                        label={
                          <span className="block">
                            <span className="block text-sm font-medium">{person.displayName}</span>
                            <span className="block text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                              {person.unavailableReason ?? 'Disponible'}
                            </span>
                          </span>
                        }
                        onChange={(event) =>
                          setAssistantIds((current) =>
                            event.target.checked
                              ? [...current, person.userId]
                              : current.filter((id) => id !== person.userId),
                          )
                        }
                      />
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>
          <Card>
            <CardContent className="space-y-3">
              <h3 className="font-semibold text-iwana-primary dark:text-white">Antes de crear</h3>
              <p className="text-sm">
                {team.length > 0
                  ? `Integrantes: ${joinNames(team.map(({ displayName }) => displayName))}.`
                  : 'Elige quién será responsable.'}
              </p>
              <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                {vehicle
                  ? team.length > 1
                    ? 'Cada integrante deberá confirmar que recibe el vehículo.'
                    : 'La persona responsable deberá confirmar que recibe el vehículo.'
                  : 'Sin vehículo no hay nada que confirmar todavía.'}
              </p>
              {error ? (
                <Alert variant="error">
                  <AlertTitle>No fue posible crear la unidad</AlertTitle>
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              ) : null}
              <Button
                type="button"
                loading={busy}
                disabled={!name.trim() || !leadId}
                onClick={() => void handleCreate()}
              >
                Crear unidad
              </Button>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
