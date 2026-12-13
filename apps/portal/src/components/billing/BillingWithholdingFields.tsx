'use client';

import { useId } from 'react';
import {
  BILLING_WITHHOLDING_MAX_LINES,
  type BillingDocumentResponse,
  type BillingWithholdingOptionsResponse,
} from '@iwana/shared';
import { Button, Card, CardContent, Input, Select } from '@iwana/ui';
import {
  documentReference,
  formatBillingMoneyExact,
  formatWithholdingRate,
  WITHHOLDING_ELIGIBILITY,
  WITHHOLDING_TAX_CODES,
} from './billing-copy';
import { BillingNotice } from './billing-ui';
import {
  editableRate,
  rateAboveSuggested,
  suggestedWithholdingAmount,
  type WithholdingDraft,
  type WithholdingErrors,
  type WithholdingField,
} from './billing-withholdings';

/**
 * Retenciones del registro de pago (spec MOD14 2026-11-13 R6, R7). Solo se monta si el titular
 * es agente de retención (O-23 en su RUT); la lógica de cálculo vive en `billing-withholdings`.
 */
export function BillingWithholdingFields({
  options,
  lines,
  documents,
  errors,
  showErrors,
  canExceedRate = false,
  onAdd,
  onChange,
  onRemove,
}: {
  options: BillingWithholdingOptionsResponse;
  lines: readonly WithholdingDraft[];
  documents: readonly BillingDocumentResponse[];
  errors: Readonly<Record<string, WithholdingErrors>>;
  showErrors: boolean;
  /** Permiso de cortesías: autoriza una tarifa por encima de la sugerida. */
  canExceedRate?: boolean;
  onAdd: () => void;
  onChange: (key: string, next: WithholdingDraft) => void;
  onRemove: (key: string) => void;
}) {
  const headingId = useId();
  const full = lines.length >= BILLING_WITHHOLDING_MAX_LINES;
  return (
    <section aria-labelledby={headingId} className="space-y-3">
      <div className="space-y-1">
        <h3 id={headingId} className="text-sm font-semibold">
          Retenciones
        </h3>
        <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
          {options.eligibility ? `${WITHHOLDING_ELIGIBILITY[options.eligibility]} ` : ''}
          Registra lo que el cliente retuvo con su certificado: el valor recibido más las
          retenciones salda las facturas.
        </p>
      </div>
      {options.options.length ? (
        <>
          {lines.map((line, index) => (
            <WithholdingLine
              key={line.key}
              index={index}
              line={line}
              options={options}
              documents={documents}
              errors={showErrors ? (errors[line.key] ?? {}) : {}}
              canExceedRate={canExceedRate}
              onChange={(next) => onChange(line.key, next)}
              onRemove={() => onRemove(line.key)}
            />
          ))}
          <Button size="lg" type="button" variant="secondary" disabled={full} onClick={onAdd}>
            Agregar retención
          </Button>
          {full ? (
            <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400" role="status">
              Un pago admite hasta {BILLING_WITHHOLDING_MAX_LINES} retenciones.
            </p>
          ) : null}
        </>
      ) : (
        <BillingNotice
          variant="primary"
          title="No hay tipos de retención disponibles"
          description="Configura la retención en la fuente o la de ICA en Tributación para registrarlas con el pago."
        />
      )}
    </section>
  );
}

function WithholdingLine({
  index,
  line,
  options,
  documents,
  errors,
  canExceedRate,
  onChange,
  onRemove,
}: {
  index: number;
  line: WithholdingDraft;
  options: BillingWithholdingOptionsResponse;
  documents: readonly BillingDocumentResponse[];
  errors: WithholdingErrors;
  canExceedRate: boolean;
  onChange: (next: WithholdingDraft) => void;
  onRemove: () => void;
}) {
  const label = `Retención ${index + 1}`;
  // Base o tarifa nuevas recalculan el valor; el valor se puede ajustar a mano después.
  const recalculate = (patch: Partial<WithholdingDraft>) => {
    const next = { ...line, ...patch };
    onChange({ ...next, amount: suggestedWithholdingAmount(next.base, next.rate) });
  };
  const suggested = suggestedWithholdingAmount(line.base, line.rate);
  const suggestedRate =
    options.options.find((option) => option.taxCode === line.taxCode)?.suggestedRate ?? null;
  // Aviso, no error: la API admite una tolerancia y, por encima, el permiso de cortesías.
  const rateWarning =
    suggestedRate && rateAboveSuggested(line.rate, suggestedRate)
      ? `Supera la tarifa sugerida por Tributación (${formatWithholdingRate(suggestedRate)}). ${
          canExceedRate
            ? 'Tu permiso de cortesías te permite registrarla.'
            : 'Si la diferencia pasa el margen permitido, solo alguien con permiso de cortesías puede registrarla.'
        }`
      : undefined;

  return (
    <Card variant="outline" density="compact">
      <CardContent>
        <fieldset className="space-y-3">
          <legend className="px-1 text-sm font-semibold">{label}</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <Select
              label="Tipo de retención"
              value={line.taxCode}
              onChange={(event) => {
                const option = options.options.find((item) => item.taxCode === event.target.value);
                if (option)
                  recalculate({
                    taxCode: option.taxCode,
                    rate: editableRate(option.suggestedRate),
                  });
              }}
            >
              {options.options.map((option) => (
                <option key={option.taxCode} value={option.taxCode}>
                  {WITHHOLDING_TAX_CODES[option.taxCode]}
                </option>
              ))}
            </Select>
            <Select
              label="Factura (opcional)"
              value={line.documentId}
              {...(errors.documentId ? { error: errors.documentId } : {})}
              onChange={(event) => onChange({ ...line, documentId: event.target.value })}
            >
              <option value="">La primera que salda el pago</option>
              {documents.map((document) => (
                <option key={document.id} value={document.id}>
                  {documentReference(document)}
                </option>
              ))}
            </Select>
            <Input
              label="Base (COP)"
              inputMode="decimal"
              value={line.base}
              error={errors.base}
              errorOrigin="submit"
              onChange={(event) => recalculate({ base: event.target.value })}
            />
            <Input
              label="Tarifa (%)"
              inputMode="decimal"
              value={line.rate}
              error={errors.rate}
              errorOrigin="submit"
              helperText={
                <>
                  Sugerida por Tributación; puedes cambiarla.
                  {rateWarning ? (
                    <span className="mt-1 block text-warning-700 dark:text-warning-400">
                      {rateWarning}
                    </span>
                  ) : null}
                </>
              }
              onChange={(event) => recalculate({ rate: event.target.value })}
            />
            <Input
              label="Valor retenido (COP)"
              inputMode="numeric"
              value={line.amount}
              error={errors.amount}
              errorOrigin="submit"
              helperText={
                suggested
                  ? `Base × tarifa ajustado al peso: ${formatBillingMoneyExact(suggested)}.`
                  : 'Se calcula con la base y la tarifa.'
              }
              onChange={(event) => onChange({ ...line, amount: event.target.value })}
            />
            <Input
              label="Número de certificado"
              maxLength={60}
              aria-required
              value={line.certificateNumber}
              error={errors.certificateNumber}
              errorOrigin="submit"
              onChange={(event) => onChange({ ...line, certificateNumber: event.target.value })}
            />
          </div>
          <div className="flex justify-end">
            <Button
              size="lg"
              type="button"
              variant="ghost"
              aria-label={`Quitar ${label.toLowerCase()}`}
              onClick={onRemove}
            >
              Quitar
            </Button>
          </div>
        </fieldset>
      </CardContent>
    </Card>
  );
}
