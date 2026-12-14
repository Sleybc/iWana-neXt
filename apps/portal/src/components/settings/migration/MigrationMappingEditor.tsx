'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Alert, AlertDescription, AlertTitle, Button, Select } from '@iwana/ui';
import {
  BILLING_PAYMENT_METHODS,
  migrationMappingTargetError,
  type MigrationBatchCounts,
  type MigrationMappingAction,
  type MigrationMappingKind,
  type MigrationPendingValue,
} from '@iwana/shared';
import { PAYMENT_METHODS } from '@/components/billing/billing-copy';
import { billingCyclesApi, commercialApi, migrationApi, subscriberTagsApi } from '@/lib/api-client';
import {
  MIGRATION_MAPPING_ACTION_LABELS,
  MIGRATION_MAPPING_KIND_LABELS,
  mappingActionsFor,
  migrationErrorMessage,
  migrationPendingValueLabel,
} from './migration-labels';
import { MigrationTitularMappings } from './MigrationTitularMappings';

export interface MappingTargetOption {
  value: string;
  label: string;
}

export type MappingCatalogs = Record<MigrationMappingKind, MappingTargetOption[] | null>;

/**
 * Destinos de los catálogos reales: planes (MOD06), métodos de pago (MOD14), ciclos de CRM y
 * etiquetas del suscriptor. Solo se piden los tipos que el lote tiene pendientes.
 */
export async function loadMappingCatalogs(
  kinds: ReadonlySet<MigrationMappingKind>,
): Promise<MappingCatalogs> {
  const [plans, cycles, tags] = await Promise.all([
    kinds.has('PLAN') ? commercialApi.getPlans({ limit: 100, isActive: true }) : null,
    kinds.has('CICLO') ? billingCyclesApi.list() : null,
    kinds.has('ETIQUETA') ? subscriberTagsApi.list() : null,
  ]);
  return {
    PLAN: plans ? plans.data.map((plan) => ({ value: plan.id, label: plan.name })) : null,
    METODO_PAGO: BILLING_PAYMENT_METHODS.map((method) => ({
      value: method,
      label: PAYMENT_METHODS[method],
    })),
    CICLO: cycles
      ? cycles
          .filter((cycle) => cycle.active)
          .map((cycle) => ({
            value: String(cycle.cycleDay),
            label: `Día ${cycle.cycleDay} (corte el día ${cycle.cutoffDay})`,
          }))
      : null,
    ETIQUETA: tags ? tags.map((tag) => ({ value: tag.id, label: tag.name })) : null,
    // Los titulares no usan catálogo: cada uno trae su candidato (candidateRef).
    TITULAR: null,
    // Los usuarios de UISP se enlazan desde «Usuarios de UISP», no desde este editor.
    USUARIO: null,
  };
}

interface MappingRowProps {
  value: MigrationPendingValue;
  options: MappingTargetOption[];
  onSaved: (saved: MigrationPendingValue) => void;
}

function MappingRow({ value, options, onSaved }: MappingRowProps) {
  const actions = mappingActionsFor(value.kind);
  const [action, setAction] = useState<MigrationMappingAction>('EQUIVALE');
  const [target, setTarget] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sourceLabel = migrationPendingValueLabel(value);
  const targetRef = action === 'EQUIVALE' ? target || null : null;
  const invalid = migrationMappingTargetError(value.kind, action, targetRef) !== null;

  async function save() {
    if (invalid || saving) return;
    setSaving(true);
    setError(null);
    try {
      await migrationApi.createMapping({
        kind: value.kind,
        externalValue: value.externalValue,
        externalLabel: value.externalLabel,
        action,
        targetRef,
      });
      onSaved(value);
    } catch (saveError) {
      setError(migrationErrorMessage(saveError, 'No pudimos guardar la equivalencia.'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <li className="space-y-2 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-medium text-iwana-primary dark:text-white/90">
          {MIGRATION_MAPPING_KIND_LABELS[value.kind]}: «{sourceLabel}»
        </p>
        <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
          {value.occurrences === 1 ? '1 registro' : `${value.occurrences} registros`}
        </p>
      </div>
      <div className="grid gap-2 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)_auto] sm:items-end">
        {actions.length > 1 ? (
          <Select
            label="Qué hacer"
            value={action}
            disabled={saving}
            onChange={(event) => setAction(event.target.value as MigrationMappingAction)}
            options={actions.map((item) => ({
              value: item,
              label: MIGRATION_MAPPING_ACTION_LABELS[item],
            }))}
          />
        ) : null}
        {action === 'EQUIVALE' ? (
          <Select
            label="Equivale en iWana a"
            value={target}
            disabled={saving || options.length === 0}
            onChange={(event) => setTarget(event.target.value)}
            options={[
              {
                value: '',
                label: options.length === 0 ? 'No hay opciones en el catálogo' : 'Elige una opción',
              },
              ...options,
            ]}
          />
        ) : (
          <div className="hidden sm:block" />
        )}
        <Button
          size="lg"
          type="button"
          loading={saving}
          disabled={invalid}
          aria-label={`Guardar equivalencia de ${MIGRATION_MAPPING_KIND_LABELS[value.kind].toLowerCase()} «${sourceLabel}»`}
          onClick={() => void save()}
        >
          Guardar
        </Button>
      </div>
      {error ? (
        <Alert variant="error" live="assertive">
          <AlertTitle>{error}</AlertTitle>
        </Alert>
      ) : null}
    </li>
  );
}

interface MigrationMappingEditorProps {
  pending: MigrationPendingValue[];
  /** Conteos del lote para explicar qué trae un titular complementado. */
  counts?: MigrationBatchCounts;
  onSaved: (saved: MigrationPendingValue) => void;
}

/** Editor de equivalencias pendientes del lote (ADR-110 D4). */
export function MigrationMappingEditor({ pending, counts, onSaved }: MigrationMappingEditorProps) {
  const titulares = pending.filter((item) => item.kind === 'TITULAR');
  const others = pending.filter((item) => item.kind !== 'TITULAR');
  const [catalogs, setCatalogs] = useState<MappingCatalogs | null>(null);
  const [error, setError] = useState(false);
  const kindsKey = [...new Set(others.map((item) => item.kind))].sort().join(',');

  useEffect(() => {
    let active = true;
    const kinds = new Set(kindsKey.split(',').filter(Boolean) as MigrationMappingKind[]);
    loadMappingCatalogs(kinds).then(
      (result) => {
        if (active) {
          setCatalogs(result);
          setError(false);
        }
      },
      () => {
        if (active) setError(true);
      },
    );
    return () => {
      active = false;
    };
  }, [kindsKey]);

  if (pending.length === 0) {
    return (
      <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
        Todos los valores del lote tienen equivalencia.
      </p>
    );
  }
  let catalogView: ReactNode = null;
  if (others.length === 0) {
    catalogView = null;
  } else if (error) {
    catalogView = (
      <Alert variant="error">
        <AlertTitle>No pudimos cargar los catálogos de iWana</AlertTitle>
        <AlertDescription>Recarga la página para elegir las equivalencias.</AlertDescription>
      </Alert>
    );
  } else if (!catalogs) {
    catalogView = (
      <p role="status" className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
        Cargando catálogos…
      </p>
    );
  } else {
    catalogView = (
      <ul aria-label="Equivalencias pendientes" className="divide-y divide-line-subtle">
        {others.map((value) => (
          <MappingRow
            key={`${value.kind}:${value.externalValue}`}
            value={value}
            options={catalogs[value.kind] ?? []}
            onSaved={onSaved}
          />
        ))}
      </ul>
    );
  }
  return (
    <div className="space-y-4">
      <MigrationTitularMappings pending={titulares} counts={counts} onSaved={onSaved} />
      {catalogView}
    </div>
  );
}
