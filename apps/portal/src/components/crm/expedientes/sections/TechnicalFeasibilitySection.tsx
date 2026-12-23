'use client';

import { useId } from 'react';
import { Checkbox, Input, Select, Textarea } from '@iwana/ui';
import { CircleAlert } from 'lucide-react';
import {
  EMPTY_VALUE,
  EVALUATION_SOURCE_OPTIONS,
  FIELD_LABELS,
  FIELD_PLACEHOLDERS,
  TECHNICAL_CONFIDENCE_OPTIONS,
  TECHNICAL_VIABILITY_RESULT_OPTIONS,
  TECHNOLOGY_OPTION_OPTIONS,
  getCandidateTechnologiesFromDraft,
  getTechnicalFeasibilityMissingFields,
} from './constants';
import type { FieldErrors } from './section-save';
import type { DraftValues } from './types';

interface TechnicalFeasibilitySectionProps {
  draftValues: DraftValues;
  onChange: (field: string, value: string) => void;
  onCandidateTechnologyToggle: (technology: string, checked: boolean) => void;
  errors?: FieldErrors;
}

/** Edición de la viabilidad en una columna; la opción recomendada se elige entre las marcadas. */
export function TechnicalFeasibilitySection({
  draftValues,
  onChange,
  onCandidateTechnologyToggle,
  errors = {},
}: TechnicalFeasibilitySectionProps) {
  const optionsErrorId = useId();
  // Un borrador solo con el resultado elegido devuelve todos los campos que ese resultado exige.
  const required = getTechnicalFeasibilityMissingFields({
    feasibility: draftValues.feasibility ?? EMPTY_VALUE,
  });
  const fieldState = (name: string) => ({
    id: `technical-${name}`,
    label: FIELD_LABELS[name]!,
    value: draftValues[name] ?? EMPTY_VALUE,
    requiredIndicator: required.includes(name),
    'aria-required': required.includes(name) || undefined,
    ...(errors[name] ? { error: errors[name] } : {}),
  });
  const selected = getCandidateTechnologiesFromDraft(draftValues);
  const optionsError = errors.candidateTechnologies;
  const showCoverage =
    draftValues.feasibility === 'VALIDATION_REQUIRED' ||
    draftValues.feasibility === 'NOT_VIABLE' ||
    Boolean(draftValues.coverageResult?.trim());

  return (
    <div className="grid gap-3 sm:@xs:grid-cols-2">
      <div className="sm:@xs:col-span-2">
        <Select
          {...fieldState('feasibility')}
          onChange={(event) => onChange('feasibility', event.target.value)}
          placeholder="Selecciona resultado"
          options={TECHNICAL_VIABILITY_RESULT_OPTIONS.map(({ value, label }) => ({ value, label }))}
        />
      </div>
      <fieldset
        className="sm:@xs:col-span-2"
        aria-describedby={optionsError ? optionsErrorId : undefined}
      >
        <legend className="mb-1 text-sm font-medium text-iwana-neutral-800 dark:text-iwana-neutral-300">
          {FIELD_LABELS.candidateTechnologies}
          {required.includes('candidateTechnologies') ? (
            <span aria-hidden="true" className="ml-0.5 text-error-700 dark:text-error-400">
              *
            </span>
          ) : null}
        </legend>
        <div className="grid gap-x-3 sm:@xs:grid-cols-2">
          {TECHNOLOGY_OPTION_OPTIONS.map((option) => (
            <Checkbox
              key={option.value}
              id={`technical-option-${option.value}`}
              name="candidate-technologies"
              value={option.value}
              label={option.label}
              aria-invalid={optionsError ? true : undefined}
              checked={selected.includes(option.value)}
              onChange={(event) => onCandidateTechnologyToggle(option.value, event.target.checked)}
            />
          ))}
        </div>
        {optionsError ? (
          <p
            id={optionsErrorId}
            className="mt-1 flex items-center gap-1 text-xs text-error-700 dark:text-error-400"
          >
            <CircleAlert className="size-4 shrink-0" aria-hidden="true" />
            {optionsError}
          </p>
        ) : null}
      </fieldset>
      <div className="sm:@xs:col-span-2">
        <Select
          {...fieldState('availableTechnology')}
          onChange={(event) => onChange('availableTechnology', event.target.value)}
          placeholder="Selecciona"
          options={TECHNOLOGY_OPTION_OPTIONS.filter((option) =>
            selected.includes(option.value),
          ).map(({ value, label }) => ({ value, label }))}
        />
      </div>
      <Select
        {...fieldState('technicalConfidence')}
        onChange={(event) => onChange('technicalConfidence', event.target.value)}
        placeholder="Selecciona nivel"
        options={TECHNICAL_CONFIDENCE_OPTIONS.map(({ value, label }) => ({ value, label }))}
      />
      <Select
        {...fieldState('evaluationSource')}
        onChange={(event) => onChange('evaluationSource', event.target.value)}
        placeholder="Selecciona fuente"
        options={EVALUATION_SOURCE_OPTIONS.map(({ value, label }) => ({ value, label }))}
      />
      {showCoverage ? (
        <div className="sm:@xs:col-span-2">
          <Input
            id="technical-coverageResult"
            label={FIELD_LABELS.coverageResult!}
            value={draftValues.coverageResult ?? EMPTY_VALUE}
            onChange={(event) => onChange('coverageResult', event.target.value)}
            placeholder={FIELD_PLACEHOLDERS.coverageResult}
          />
        </div>
      ) : null}
      <div className="sm:@xs:col-span-2">
        <Textarea
          {...fieldState('technicalObservations')}
          onChange={(event) => onChange('technicalObservations', event.target.value)}
          rows={3}
          placeholder={FIELD_PLACEHOLDERS.technicalObservations}
        />
      </div>
    </div>
  );
}
