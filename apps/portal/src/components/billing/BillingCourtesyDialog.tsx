'use client';

import { useCallback, useId, useState, type FormEvent } from 'react';
import {
  GrantCourtesyCommandSchema,
  type BillingCourtesyReason,
  type BillingCourtesyTarget,
  type BillingDocumentResponse,
} from '@iwana/shared';
import {
  Button,
  Card,
  CardContent,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  SegmentedControl,
  Select,
  Textarea,
} from '@iwana/ui';
import { billingApi } from '@/lib/api-client';
import {
  COURTESY_REASONS,
  DOCUMENT_LINE_KINDS,
  courtesyBaseCents,
  courtesyEligibleLines,
  courtesyNeedsLine,
  documentReference,
  formatBillingMoney,
  fromMoneyCents,
  moneyCents,
} from './billing-copy';
import { BillingNotice, BillingLoadState, useBillingLoad, useBillingMutation } from './billing-ui';
import { useClearEmailToast } from './BillingEmailLog';

/**
 * «Otorgar cortesía» (spec MOD14 2026-11-12 D4, R4, R5). Carga el detalle del documento para
 * ofrecer sus líneas elegibles y calcular el saldo resultante antes de confirmar.
 */
export function BillingCourtesyDialog({
  documentId,
  onClose,
  onSaved,
}: {
  documentId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  useClearEmailToast();
  const load = useCallback(() => billingApi.document(documentId), [documentId]);
  const { data, error, loading, reload } = useBillingLoad(load);
  const mutation = useBillingMutation();
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !mutation.busy) onClose();
      }}
    >
      <DialogContent size="md" busy={mutation.busy}>
        <DialogHeader>
          <DialogTitle>Otorgar cortesía</DialogTitle>
          <DialogDescription>
            La cortesía baja el saldo de la factura sin registrar un pago. Queda en el historial con
            su motivo.
          </DialogDescription>
        </DialogHeader>
        {data ? (
          <CourtesyForm document={data} mutation={mutation} onClose={onClose} onSaved={onSaved} />
        ) : (
          <DialogBody>
            <BillingLoadState loading={loading} error={error} onRetry={reload} />
          </DialogBody>
        )}
      </DialogContent>
    </Dialog>
  );
}

function CourtesyForm({
  document,
  mutation,
  onClose,
  onSaved,
}: {
  document: BillingDocumentResponse;
  mutation: ReturnType<typeof useBillingMutation>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const id = useId();
  const lines = courtesyEligibleLines(document);
  const lineOnly = courtesyNeedsLine(document);
  const [target, setTarget] = useState<BillingCourtesyTarget>(
    lines.length || lineOnly ? 'LINEA' : 'VALOR',
  );
  const [lineId, setLineId] = useState(lines[0]?.id ?? '');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState<BillingCourtesyReason | ''>('');
  const [note, setNote] = useState('');

  const baseCents = courtesyBaseCents(document);
  const line = lines.find((item) => item.id === lineId);
  const courtesyCents =
    target === 'LINEA' ? (line ? moneyCents(line.total) : NaN) : moneyCents(amount.trim());
  const valid = Number.isFinite(courtesyCents) && courtesyCents > 0;
  const exceeds = valid && courtesyCents > baseCents;
  const noteRequired = reason === 'OTRO';

  const command = GrantCourtesyCommandSchema.safeParse({
    target,
    ...(target === 'LINEA' ? { lineId } : { amount: amount.trim().replace(',', '.') }),
    reasonCode: reason || undefined,
    ...(note.trim() ? { note: note.trim() } : {}),
  });
  const canSubmit = command.success && valid && !exceeds && !mutation.busy;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!command.success || !canSubmit) return;
    const input = command.data;
    void mutation.run(input, (key) => billingApi.grantCourtesy(document.id, input, key), onSaved);
  }

  return (
    <>
      <DialogBody>
        <form id={id} className="space-y-4" onSubmit={submit} noValidate>
          <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
            Factura {documentReference(document)} · Saldo actual{' '}
            <span className="font-semibold tabular-nums">
              {formatBillingMoney(fromMoneyCents(baseCents))}
            </span>
          </p>
          <div className="space-y-2">
            <p id={`${id}-target`} className="text-sm font-medium">
              Tipo de cortesía
            </p>
            <SegmentedControl
              aria-labelledby={`${id}-target`}
              disabled={mutation.busy}
              value={target}
              onValueChange={(value) => setTarget(value as BillingCourtesyTarget)}
              options={[
                { value: 'LINEA', label: 'Regalar una línea' },
                { value: 'VALOR', label: 'Por valor', disabled: lineOnly },
              ]}
            />
            {lineOnly ? (
              <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                Este borrador tiene conceptos con IVA distinto: la cortesía se otorga por línea.
              </p>
            ) : null}
          </div>

          {target === 'LINEA' ? (
            lines.length ? (
              <Select
                label="Línea a regalar"
                required
                disabled={mutation.busy}
                value={lineId}
                onChange={(event) => setLineId(event.target.value)}
              >
                {lines.map((item) => (
                  <option key={item.id} value={item.id}>
                    {DOCUMENT_LINE_KINDS[item.kind]} · {item.description} ·{' '}
                    {formatBillingMoney(item.total)}
                  </option>
                ))}
              </Select>
            ) : (
              <BillingNotice
                variant="primary"
                title="No hay líneas para regalar"
                description="Todas las líneas con valor ya tienen una cortesía."
              />
            )
          ) : (
            <Input
              label="Valor de la cortesía (IVA incluido)"
              inputMode="decimal"
              autoComplete="off"
              required
              placeholder="0"
              disabled={mutation.busy}
              aria-invalid={exceeds ? 'true' : 'false'}
              aria-describedby={`${id}-preview`}
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
          )}

          <Select
            label="Motivo"
            required
            disabled={mutation.busy}
            value={reason}
            onChange={(event) => setReason(event.target.value as BillingCourtesyReason | '')}
          >
            <option value="">Selecciona un motivo</option>
            {Object.entries(COURTESY_REASONS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
          <Textarea
            label={noteRequired ? 'Nota (obligatoria con «Otro motivo»)' : 'Nota (opcional)'}
            maxLength={500}
            required={noteRequired}
            disabled={mutation.busy}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />

          <Card variant="soft" density="compact">
            <CardContent>
              <dl
                id={`${id}-preview`}
                aria-live="polite"
                className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm tabular-nums"
              >
                <dt>Saldo actual</dt>
                <dd className="text-right">{formatBillingMoney(fromMoneyCents(baseCents))}</dd>
                <dt>Cortesía</dt>
                <dd className="text-right">
                  {valid ? `−${formatBillingMoney(fromMoneyCents(courtesyCents))}` : '—'}
                </dd>
                <dt className="font-semibold">Saldo resultante</dt>
                <dd className="text-right font-semibold">
                  {valid && !exceeds
                    ? formatBillingMoney(fromMoneyCents(baseCents - courtesyCents))
                    : '—'}
                </dd>
              </dl>
            </CardContent>
          </Card>
          {exceeds ? (
            <BillingNotice
              variant="warning"
              title="La cortesía supera el saldo de la factura"
              description="Usa un valor menor o igual al saldo actual."
              live="off"
            />
          ) : null}
          {mutation.error ? <BillingNotice variant="error" title={mutation.error} /> : null}
        </form>
      </DialogBody>
      <DialogFooter>
        <Button
          size="lg"
          type="button"
          variant="secondary"
          disabled={mutation.busy}
          onClick={onClose}
        >
          Cancelar
        </Button>
        <Button size="lg" type="submit" form={id} loading={mutation.busy} disabled={!canSubmit}>
          Otorgar cortesía
        </Button>
      </DialogFooter>
    </>
  );
}
