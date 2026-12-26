'use client';

import { useCallback, useId, useState, type FormEvent, type RefObject } from 'react';
import {
  BillingContractPolicyUpdateSchema,
  type BillingContractPolicyResponse,
  type BillingFirstPeriodMode,
  type BillingPeriodTiming,
  type BillingPolicy,
} from '@iwana/shared';
import { Button, Input, OperationalSidePeek, Select } from '@iwana/ui';
import { billingApi } from '@/lib/api-client';
import { BillingNotice, BillingLoadState, useBillingLoad, useBillingMutation } from './billing-ui';
import { useClearEmailToast } from './BillingEmailLog';

type Policy = BillingContractPolicyResponse['data'];

const TIMING_LABELS = {
  ANTICIPADO: 'Cobro anticipado',
  VENCIDO: 'Cobro al final del periodo',
} satisfies Record<BillingPeriodTiming, string>;

const FIRST_PERIOD_LABELS = {
  SEPARADO: 'Factura inicial separada',
  JUNTO_AL_SIGUIENTE: 'Unir al siguiente periodo',
} satisfies Record<BillingFirstPeriodMode, string>;

function inheritOption(value: string | undefined): string {
  return value ? `Heredar de la empresa: ${value}` : 'Heredar';
}

export function BillingContractPolicy({
  contractId,
  contractLabel,
  canManage,
  returnFocusFallbackRef,
  onClose,
}: {
  contractId: string;
  contractLabel: string;
  canManage: boolean;
  /** Destino del foco al cerrar si la fila que abrió la capa ya no existe (§3.16, req. 4). */
  returnFocusFallbackRef?: RefObject<HTMLElement | null> | undefined;
  onClose: () => void;
}) {
  useClearEmailToast();
  const load = useCallback(() => billingApi.contractPolicy(contractId), [contractId]);
  const { data, loading, error, reload } = useBillingLoad(load);
  const loadCompany = useCallback(() => billingApi.getPolicy(), []);
  const company = useBillingLoad(loadCompany);
  const mutation = useBillingMutation();
  const [saved, setSaved] = useState(false);
  const formId = useId();
  return (
    <OperationalSidePeek
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      busy={mutation.busy}
      {...(returnFocusFallbackRef ? { returnFocusFallbackRef } : {})}
      title="Política de facturación"
      description={contractLabel}
      footer={
        data && canManage ? (
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              size="lg"
              type="submit"
              form={formId}
              disabled={mutation.busy}
              loading={mutation.busy}
            >
              Guardar cambios
            </Button>
          </div>
        ) : undefined
      }
    >
      <div className="space-y-4">
        <BillingLoadState loading={loading} error={error} onRetry={reload} />
        {saved ? <BillingNotice variant="success" title="Política guardada" /> : null}
        {company.error ? (
          <BillingNotice
            variant="warning"
            title="No fue posible consultar los valores de la empresa"
          />
        ) : null}
        {data ? (
          <PolicyForm
            formId={formId}
            key={data.updatedAt ?? contractId}
            policy={data}
            company={company.data}
            canManage={canManage}
            mutation={mutation}
            onSaved={() => {
              setSaved(true);
              reload();
            }}
          />
        ) : null}
      </div>
    </OperationalSidePeek>
  );
}

function PolicyForm({
  formId,
  policy,
  company,
  canManage,
  mutation,
  onSaved,
}: {
  formId: string;
  policy: Policy;
  company: BillingPolicy | null;
  canManage: boolean;
  mutation: ReturnType<typeof useBillingMutation>;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState({
    periodTiming: policy.periodTiming ?? '',
    generationLeadDays: policy.generationLeadDays?.toString() ?? '',
    paymentTermDays: policy.paymentTermDays?.toString() ?? '',
    graceDays: policy.graceDays?.toString() ?? '',
    cutoffEnabled: policy.cutoffEnabled?.toString() ?? '',
    firstPeriodMode: policy.firstPeriodMode ?? '',
    billingStartDate: policy.billingStartDate ?? '',
  });
  const set = (key: keyof typeof draft, value: string) =>
    setDraft((previous) => ({ ...previous, [key]: value }));

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!canManage) return;
    const parsed = BillingContractPolicyUpdateSchema.safeParse({
      periodTiming: draft.periodTiming || null,
      generationLeadDays: draft.generationLeadDays ? Number(draft.generationLeadDays) : null,
      paymentTermDays: draft.paymentTermDays ? Number(draft.paymentTermDays) : null,
      graceDays: draft.graceDays ? Number(draft.graceDays) : null,
      cutoffEnabled: draft.cutoffEnabled ? draft.cutoffEnabled === 'true' : null,
      firstPeriodMode: draft.firstPeriodMode || null,
      billingStartDate: draft.billingStartDate || null,
      ...(policy.updatedAt ? { expectedUpdatedAt: policy.updatedAt } : {}),
    });
    if (!parsed.success) {
      mutation.setError('Revisa los valores de la política de facturación.');
      return;
    }
    void mutation.run(
      parsed.data,
      (key) => billingApi.updateContractPolicy(policy.contractId, parsed.data, key),
      onSaved,
    );
  }

  return (
    <form id={formId} className="space-y-4" onSubmit={submit}>
      <p className="text-sm">Los valores sin completar heredan la política de la empresa.</p>
      <fieldset disabled={mutation.busy || !canManage} className="space-y-3">
        <Select
          label="Momento del cobro"
          value={draft.periodTiming}
          onChange={(event) => set('periodTiming', event.target.value)}
        >
          <option value="">
            {inheritOption(company ? TIMING_LABELS[company.periodTiming] : undefined)}
          </option>
          <option value="ANTICIPADO">{TIMING_LABELS.ANTICIPADO}</option>
          <option value="VENCIDO">{TIMING_LABELS.VENCIDO}</option>
        </Select>
        {(
          [
            ['generationLeadDays', 'Días de anticipación para generar', 15],
            ['paymentTermDays', 'Plazo para pagar (días)', 60],
            ['graceDays', 'Días de gracia tras vencimiento', 30],
          ] as const
        ).map(([key, label, max]) => (
          <Input
            key={key}
            type="number"
            label={label}
            min={0}
            max={max}
            placeholder="Heredar"
            helperText={
              company
                ? `Vacío: se usa el valor de la empresa (${company[key]} ${company[key] === 1 ? 'día' : 'días'}).`
                : 'Vacío: se usa el valor de la empresa.'
            }
            value={draft[key]}
            onChange={(event) => set(key, event.target.value)}
          />
        ))}
        <Select
          label="Corte programado"
          value={draft.cutoffEnabled}
          onChange={(event) => set('cutoffEnabled', event.target.value)}
        >
          <option value="">
            {inheritOption(
              company ? (company.cutoffEnabled ? 'Habilitado' : 'Deshabilitado') : undefined,
            )}
          </option>
          <option value="true">Habilitado</option>
          <option value="false">Deshabilitado</option>
        </Select>
        <Select
          label="Primer periodo incompleto"
          value={draft.firstPeriodMode}
          onChange={(event) => set('firstPeriodMode', event.target.value)}
        >
          <option value="">
            {inheritOption(company ? FIRST_PERIOD_LABELS[company.firstPeriodMode] : undefined)}
          </option>
          <option value="SEPARADO">{FIRST_PERIOD_LABELS.SEPARADO}</option>
          <option value="JUNTO_AL_SIGUIENTE">{FIRST_PERIOD_LABELS.JUNTO_AL_SIGUIENTE}</option>
        </Select>
        <Input
          type="date"
          label="Fecha de inicio de cobro"
          helperText="Vacía: el cobro empieza en la fecha de activación del servicio."
          value={draft.billingStartDate}
          onChange={(event) => set('billingStartDate', event.target.value)}
        />
      </fieldset>
      {mutation.error ? <BillingNotice variant="error" title={mutation.error} /> : null}
    </form>
  );
}
