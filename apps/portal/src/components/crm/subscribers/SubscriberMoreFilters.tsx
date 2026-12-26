'use client';

import { useId, useState } from 'react';
import { ACTIVATED_SUBSCRIBER_STATUSES } from '@iwana/shared';
import { Button, FilterChip, OperationalSidePeek, Select } from '@iwana/ui';
import {
  CUSTOMER_SEGMENT_OPTIONS,
  PERSON_TYPE_OPTIONS,
  STRATUM_OPTIONS,
  SUBSCRIBER_STATUS_META,
} from './subscriber-ui';

export interface SubscriberActiveFilter {
  key: string;
  label: string;
  value: string;
}

export interface SubscriberMoreFiltersDraft {
  status: string;
  personType: string;
  segment: string;
  stratum: string;
  tag: string;
  sortValue: string;
}

export interface SubscriberMoreFiltersSortOption {
  value: string;
  label: string;
}

interface SubscriberFilterValues {
  status: string;
  personType: string;
  segment: string;
  stratum: string;
  tag: string;
}

interface SubscriberFilterFieldsProps {
  values: SubscriberFilterValues;
  onChange: (patch: Partial<SubscriberFilterValues>) => void;
  /** Catálogo de etiquetas (ADR-110 D8); sin opciones ni etiqueta aplicada, no se muestra. */
  tagOptions: ReadonlyArray<{ value: string; label: string }>;
}

interface SubscriberMoreFiltersProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  status: string;
  personType: string;
  segment: string;
  stratum: string;
  tag?: string;
  tagOptions?: ReadonlyArray<{ value: string; label: string }>;
  hasActiveFilters: boolean;
  activeFilters: SubscriberActiveFilter[];
  onRemoveFilter: (key: string) => void;
  onClearFilters: () => void;
  showSort: boolean;
  sortValue: string;
  sortOptions: ReadonlyArray<SubscriberMoreFiltersSortOption>;
  sortDisabled?: boolean;
  onApply: (draft: SubscriberMoreFiltersDraft) => void;
}

function SubscriberFilterFields({ values, onChange, tagOptions }: SubscriberFilterFieldsProps) {
  const id = useId();
  const { tag } = values;
  const showTag = Boolean(tag) || tagOptions.length > 0;
  const missingTag = tag && !tagOptions.some(({ value }) => value === tag);
  return (
    <>
      <Select
        id={`${id}-status`}
        label="Estado"
        value={values.status}
        onChange={(event) => onChange({ status: event.target.value })}
        options={[
          { value: '', label: 'Todos los estados' },
          ...ACTIVATED_SUBSCRIBER_STATUSES.map((value) => ({
            value,
            label: SUBSCRIBER_STATUS_META[value].label,
          })),
        ]}
      />
      <Select
        id={`${id}-person-type`}
        label="Tipo de persona"
        value={values.personType}
        onChange={(event) => onChange({ personType: event.target.value })}
        options={[{ value: '', label: 'Todos los tipos' }, ...PERSON_TYPE_OPTIONS]}
      />
      <Select
        id={`${id}-segment`}
        label="Segmento"
        value={values.segment}
        onChange={(event) => onChange({ segment: event.target.value })}
        options={[{ value: '', label: 'Todos los segmentos' }, ...CUSTOMER_SEGMENT_OPTIONS]}
      />
      <Select
        id={`${id}-stratum`}
        label="Estrato"
        value={values.stratum}
        onChange={(event) => onChange({ stratum: event.target.value })}
        options={[{ value: '', label: 'Todos los estratos' }, ...STRATUM_OPTIONS]}
      />
      {showTag ? (
        <Select
          id={`${id}-tag`}
          label="Etiqueta"
          value={tag}
          onChange={(event) => onChange({ tag: event.target.value })}
          options={[
            { value: '', label: 'Todas las etiquetas' },
            ...tagOptions,
            ...(missingTag ? [{ value: tag, label: 'Etiqueta eliminada' }] : []),
          ]}
        />
      ) : null}
    </>
  );
}

/** Panel lateral «Más filtros» y franja de filtros activos; el disparador es de `ListToolbar`. */
export function SubscriberMoreFilters({
  open,
  onOpenChange,
  status,
  personType,
  segment,
  stratum,
  tag = '',
  tagOptions = [],
  hasActiveFilters,
  activeFilters,
  onRemoveFilter,
  onClearFilters,
  showSort,
  sortValue,
  sortOptions,
  sortDisabled = false,
  onApply,
}: SubscriberMoreFiltersProps) {
  // `null` = sin tocar: el panel muestra los filtros vigentes. Cerrar descarta lo no aplicado.
  const [edits, setEdits] = useState<SubscriberMoreFiltersDraft | null>(null);
  const draft = edits ?? { status, personType, segment, stratum, tag, sortValue };

  function updateDraft(patch: Partial<SubscriberMoreFiltersDraft>) {
    setEdits({ ...draft, ...patch });
  }

  function close() {
    setEdits(null);
    onOpenChange(false);
  }

  return (
    <>
      <OperationalSidePeek
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) close();
        }}
        title="Más filtros"
        closeLabel="Cerrar filtros"
        className="md:max-w-sm"
        footer={
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() =>
                setEdits({
                  status: '',
                  personType: '',
                  segment: '',
                  stratum: '',
                  tag: '',
                  sortValue: '',
                })
              }
            >
              Limpiar
            </Button>
            <Button
              type="button"
              variant="primary"
              onClick={() => {
                onApply(draft);
                close();
              }}
            >
              Aplicar
            </Button>
          </div>
        }
      >
        <div className="flex min-w-0 flex-col gap-4">
          <SubscriberFilterFields values={draft} onChange={updateDraft} tagOptions={tagOptions} />
          {showSort ? (
            <Select
              id="subscriber-sort-filter"
              label="Ordenar por"
              value={draft.sortValue}
              disabled={sortDisabled}
              onChange={(event) => updateDraft({ sortValue: event.target.value })}
              options={[...sortOptions]}
            />
          ) : null}
        </div>
      </OperationalSidePeek>

      {hasActiveFilters ? (
        <div
          role="group"
          className="flex flex-wrap items-center gap-2"
          aria-label="Filtros activos"
        >
          {activeFilters.map((filter) => (
            <FilterChip
              key={filter.key}
              removable
              onRemove={() => onRemoveFilter(filter.key)}
              removeLabel={`Quitar filtro: ${filter.label}: ${filter.value}`}
            >
              {filter.label}: {filter.value}
            </FilterChip>
          ))}
          <Button type="button" variant="ghost" size="sm" onClick={onClearFilters}>
            Limpiar filtros
          </Button>
        </div>
      ) : null}
    </>
  );
}
