'use client';

import { useId, useState } from 'react';
import { ACTIVATED_SUBSCRIBER_STATUSES } from '@iwana/shared';
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FilterChip,
  Select,
} from '@iwana/ui';
import { ChevronDown } from 'lucide-react';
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
  /** Solo cuando el filtro por etiqueta está disponible. */
  tag?: string;
  sortValue: string;
}

export interface SubscriberMoreFiltersSortOption {
  value: string;
  label: string;
}

interface SubscriberFilterFieldsProps {
  status: string;
  personType: string;
  segment: string;
  stratum: string;
  onStatusChange: (value: string) => void;
  onPersonTypeChange: (value: string) => void;
  onSegmentChange: (value: string) => void;
  onStratumChange: (value: string) => void;
  /** Catálogo de etiquetas (ADR-110 D8); sin opciones, el filtro no se muestra. */
  tag?: string;
  tagOptions?: ReadonlyArray<{ value: string; label: string }>;
  onTagChange?: (value: string) => void;
}

interface SubscriberMoreFiltersProps extends SubscriberFilterFieldsProps {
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

function SubscriberFilterFields({
  status,
  personType,
  segment,
  stratum,
  onStatusChange,
  onPersonTypeChange,
  onSegmentChange,
  onStratumChange,
  tag = '',
  tagOptions = [],
  onTagChange,
}: SubscriberFilterFieldsProps) {
  const id = useId();
  const showTag = Boolean(onTagChange && (tag || tagOptions.length > 0));
  const missingTag = tag && !tagOptions.some(({ value }) => value === tag);
  return (
    <div
      className={`grid min-w-0 gap-2 sm:grid-cols-2 ${showTag ? 'xl:grid-cols-5' : 'xl:grid-cols-4'}`}
    >
      <Select
        id={`${id}-status`}
        label="Estado"
        value={status}
        onChange={(event) => onStatusChange(event.target.value)}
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
        value={personType}
        onChange={(event) => onPersonTypeChange(event.target.value)}
        options={[{ value: '', label: 'Todos los tipos' }, ...PERSON_TYPE_OPTIONS]}
      />
      <Select
        id={`${id}-segment`}
        label="Segmento"
        value={segment}
        onChange={(event) => onSegmentChange(event.target.value)}
        options={[{ value: '', label: 'Todos los segmentos' }, ...CUSTOMER_SEGMENT_OPTIONS]}
      />
      <Select
        id={`${id}-stratum`}
        label="Estrato"
        value={stratum}
        onChange={(event) => onStratumChange(event.target.value)}
        options={[{ value: '', label: 'Todos los estratos' }, ...STRATUM_OPTIONS]}
      />
      {showTag ? (
        <Select
          id={`${id}-tag`}
          label="Etiqueta"
          value={tag}
          onChange={(event) => onTagChange?.(event.target.value)}
          options={[
            { value: '', label: 'Todas las etiquetas' },
            ...tagOptions,
            ...(missingTag ? [{ value: tag, label: 'Etiqueta eliminada' }] : []),
          ]}
        />
      ) : null}
    </div>
  );
}

export function SubscriberMoreFilters({
  hasActiveFilters,
  status,
  personType,
  segment,
  stratum,
  onStatusChange,
  onPersonTypeChange,
  onSegmentChange,
  onStratumChange,
  tag = '',
  tagOptions = [],
  onTagChange,
  activeFilters,
  onRemoveFilter,
  onClearFilters,
  showSort,
  sortValue,
  sortOptions,
  sortDisabled = false,
  onApply,
}: SubscriberMoreFiltersProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [draft, setDraft] = useState<SubscriberMoreFiltersDraft>({
    status,
    personType,
    segment,
    stratum,
    ...(onTagChange ? { tag } : {}),
    sortValue,
  });
  const panelId = useId();

  function getCurrentDraft(): SubscriberMoreFiltersDraft {
    return {
      status,
      personType,
      segment,
      stratum,
      ...(onTagChange ? { tag } : {}),
      sortValue,
    };
  }

  function openMobileFilters() {
    setDraft(getCurrentDraft());
    setMobileOpen(true);
  }

  function updateDraft(patch: Partial<SubscriberMoreFiltersDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
  }

  function clearDraft() {
    setDraft({
      status: '',
      personType: '',
      segment: '',
      stratum: '',
      ...(onTagChange ? { tag: '' } : {}),
      sortValue: '',
    });
  }

  function applyDraft() {
    onApply(draft);
    setMobileOpen(false);
  }

  const fieldCallbacks = {
    onStatusChange,
    onPersonTypeChange,
    onSegmentChange,
    onStratumChange,
    ...(onTagChange ? { onTagChange } : {}),
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2 md:grid md:grid-cols-[minmax(0,1fr)_auto]">
        <div className="hidden min-w-0 md:block">
          <SubscriberFilterFields
            status={status}
            personType={personType}
            segment={segment}
            stratum={stratum}
            tag={tag}
            tagOptions={tagOptions}
            {...fieldCallbacks}
          />
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          aria-haspopup="dialog"
          aria-expanded={mobileOpen}
          aria-controls={mobileOpen ? panelId : undefined}
          onClick={openMobileFilters}
          className="md:hidden"
        >
          Más filtros
          <ChevronDown aria-hidden="true" />
        </Button>
        {hasActiveFilters ? (
          <Button type="button" variant="ghost" size="sm" onClick={onClearFilters}>
            Limpiar filtros
          </Button>
        ) : null}
      </div>

      <Dialog open={mobileOpen} onOpenChange={setMobileOpen}>
        <DialogContent id={panelId} size="md">
          <DialogHeader>
            <DialogTitle>Más filtros</DialogTitle>
          </DialogHeader>

          <DialogBody className="space-y-5">
            <SubscriberFilterFields
              status={draft.status}
              personType={draft.personType}
              segment={draft.segment}
              stratum={draft.stratum}
              onStatusChange={(value) => updateDraft({ status: value })}
              onPersonTypeChange={(value) => updateDraft({ personType: value })}
              onSegmentChange={(value) => updateDraft({ segment: value })}
              onStratumChange={(value) => updateDraft({ stratum: value })}
              tag={draft.tag ?? ''}
              tagOptions={tagOptions}
              {...(onTagChange
                ? { onTagChange: (value: string) => updateDraft({ tag: value }) }
                : {})}
            />
            {showSort ? (
              <Select
                id="subscriber-mobile-sort-filter"
                label="Ordenar por"
                className="min-w-0"
                value={draft.sortValue}
                disabled={sortDisabled}
                onChange={(event) => updateDraft({ sortValue: event.target.value })}
                options={[...sortOptions]}
              />
            ) : null}
          </DialogBody>

          <DialogFooter>
            <Button type="button" variant="secondary" onClick={clearDraft}>
              Limpiar
            </Button>
            <Button type="button" variant="primary" onClick={applyDraft}>
              Aplicar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {activeFilters.length > 0 ? (
        <div
          role="group"
          className="flex flex-wrap items-center gap-2 md:hidden"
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
        </div>
      ) : null}
    </div>
  );
}
