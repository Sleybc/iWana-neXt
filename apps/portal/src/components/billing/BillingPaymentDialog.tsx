'use client';

import { useCallback, useId, useRef, useState, type FormEvent } from 'react';
import {
  AccessPermissionKey,
  BILLING_PAYMENT_METHODS,
  RegisterPaymentCommandSchema,
  suggestFifoAllocations,
  type BillingAccountStatement,
  type BillingDocumentResponse,
  type BillingPaymentResponse,
  type BillingWithholdingOptionsResponse,
} from '@iwana/shared';
import {
  Button,
  Card,
  CardContent,
  Checkbox,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Select,
  Textarea,
  useMarkTouched,
} from '@iwana/ui';
import { usePermissions } from '@/components/access-control/permissions-context';
import { billingApi, tenantSelfApi } from '@/lib/api-client';
import { formatBillingDate } from '@/components/crm/subscribers/billing-cycle-ui';
import { BillingSubscriberPicker } from './BillingSubscriberPicker';
import { BillingWithholdingFields } from './BillingWithholdingFields';
import {
  documentReference,
  formatBillingMoney,
  formatBillingMoneyExact,
  fromMoneyCents,
  moneyCents,
  PAYMENT_METHODS,
} from './billing-copy';
import { BillingNotice, BillingLoadState, useBillingLoad, useBillingMutation } from './billing-ui';
import {
  attributeWithholdingDrafts,
  existingWithholdings,
  newWithholdingDraft,
  toWithholdingInput,
  withholdingDocumentErrors,
  withholdingLineErrors,
  withholdingTotalCents,
  type WithholdingDraft,
  type WithholdingErrors,
} from './billing-withholdings';

type WithholdingOptionsLoad = {
  data: BillingWithholdingOptionsResponse | null;
  error: string | null;
  loading: boolean;
  reload: () => void;
};

export function pendingDocuments(documents: BillingDocumentResponse[]) {
  return documents
    .filter(
      (document) =>
        // D14 (ADR-110): la deuda IMPORTADO se cobra con pagos normales, igual que lo suma el estado de cuenta.
        (document.status === 'EMITIDO' || document.status === 'IMPORTADO') &&
        moneyCents(document.pendingAmount ?? '0') > 0,
    )
    .sort(
      (left, right) => left.dueDate.localeCompare(right.dueDate) || left.id.localeCompare(right.id),
    );
}

export function BillingPaymentDialog({
  statement,
  subscriberId,
  onClose,
  onSaved,
}: {
  statement?: BillingAccountStatement;
  subscriberId?: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [subscriber, setSubscriber] = useState<{ id: string; label: string } | null>(null);
  const selectedId = subscriberId ?? subscriber?.id;
  const { hasPermission } = usePermissions();
  const canReadDocuments = hasPermission(AccessPermissionKey.BILLING_INVOICES_READ);
  const canRegister = hasPermission(AccessPermissionKey.BILLING_PAYMENTS_REGISTER);
  const canExceedRate = hasPermission(AccessPermissionKey.BILLING_COURTESIES_MANAGE);
  const load = useCallback(async () => {
    if (!selectedId) return null;
    if (statement?.subscriberId === selectedId) return statement;
    return canReadDocuments ? billingApi.statement(selectedId) : null;
  }, [selectedId, statement, canReadDocuments]);
  const account = useBillingLoad(load);
  // Retenciones (spec MOD14 2026-11-13 R7): solo si el titular puede practicarlas.
  const loadWithholding = useCallback(
    async () => (selectedId && canRegister ? billingApi.withholdingOptions(selectedId) : null),
    [selectedId, canRegister],
  );
  const withholding = useBillingLoad(loadWithholding);
  const settings = useBillingLoad(tenantSelfApi.getSettings);
  const mutation = useBillingMutation();

  const localDate = settings.data
    ? new Intl.DateTimeFormat('sv-SE', {
        timeZone: settings.data.timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format()
    : '';

  const formId = useId();
  const formReady = Boolean(selectedId && localDate && !account.loading && !account.error);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !mutation.busy) onClose();
      }}
    >
      <DialogContent size="lg" busy={mutation.busy}>
        <DialogHeader>
          <DialogTitle>Registrar pago</DialogTitle>
          <DialogDescription>
            Registra el pago y distribúyelo entre las facturas pendientes del cliente.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {!subscriberId ? (
            <BillingSubscriberPicker
              selected={subscriber}
              onChange={setSubscriber}
              label="Cliente"
              disabled={mutation.busy}
            />
          ) : null}
          <BillingLoadState
            loading={settings.loading}
            error={settings.error}
            onRetry={settings.reload}
          />
          {selectedId ? (
            <>
              <BillingLoadState
                loading={account.loading}
                error={account.error}
                onRetry={account.reload}
              />
              {!canReadDocuments ? (
                <BillingNotice
                  variant="primary"
                  title="Registro sin aplicaciones"
                  description="Tu perfil no puede consultar las facturas. El pago quedará como saldo a favor."
                />
              ) : null}
              {localDate && !account.loading && !account.error ? (
                <PaymentForm
                  key={selectedId}
                  formId={formId}
                  subscriberId={selectedId}
                  documents={account.data?.documents ?? []}
                  payments={account.data?.payments ?? []}
                  canExceedRate={canExceedRate}
                  date={localDate}
                  withholding={withholding}
                  mutation={mutation}
                  onSaved={onSaved}
                />
              ) : null}
            </>
          ) : null}
        </DialogBody>
        {formReady ? (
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
            <Button
              size="lg"
              type="submit"
              form={formId}
              disabled={mutation.busy}
              loading={mutation.busy}
            >
              Registrar pago
            </Button>
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function PaymentForm({
  formId,
  subscriberId,
  documents,
  payments,
  canExceedRate,
  date,
  withholding,
  mutation,
  onSaved,
}: {
  formId: string;
  subscriberId: string;
  documents: BillingDocumentResponse[];
  payments: readonly BillingPaymentResponse[];
  canExceedRate: boolean;
  date: string;
  withholding: WithholdingOptionsLoad;
  mutation: ReturnType<typeof useBillingMutation>;
  onSaved: () => void;
}) {
  // El saldo completo y las retenciones cambian valores sin pasar por un campo: marcan la capa (§3.16).
  const markTouched = useMarkTouched();
  const [amount, setAmount] = useState('');
  const [amountError, setAmountError] = useState<string | null>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const [paidAt, setPaidAt] = useState(date);
  const [method, setMethod] = useState('');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [automatic, setAutomatic] = useState(true);
  const [manual, setManual] = useState<Record<string, string>>({});
  const [withholdings, setWithholdings] = useState<WithholdingDraft[]>([]);
  const [showWithholdingErrors, setShowWithholdingErrors] = useState(false);
  const nextWithholdingKey = useRef(0);
  const pending = pendingDocuments(documents);
  const cents = moneyCents(amount);
  const eligibleOptions = withholding.data?.eligible ? withholding.data : null;
  const activeWithholdings = eligibleOptions ? withholdings : [];
  const withholdingCents = withholdingTotalCents(activeWithholdings);
  // R6: valor recibido + retenciones es lo que se aplica contra el saldo.
  const capacityCents = (cents > 0 ? cents : 0) + withholdingCents;
  const suggestion =
    capacityCents > 0
      ? suggestFifoAllocations(
          fromMoneyCents(capacityCents),
          pending.map((document) => ({
            documentId: document.id,
            dueDate: document.dueDate,
            pendingAmount: document.pendingAmount ?? '0',
          })),
        )
      : [];
  const appliedAmounts = automatic
    ? Object.fromEntries(suggestion.map((item) => [item.documentId, item.amount]))
    : manual;
  // Saldo exacto (con centavos si los hay) para no dejar un residuo al pagar el total.
  const pendingTotalCents = pending.reduce(
    (sum, document) => sum + (moneyCents(document.pendingAmount ?? '0') || 0),
    0,
  );
  const totalApplied = pending.reduce(
    (sum, document) => sum + (moneyCents(appliedAmounts[document.id] ?? '') || 0),
    0,
  );
  const appliedCents = Object.fromEntries(
    pending.map((document) => [document.id, moneyCents(appliedAmounts[document.id] ?? '') || 0]),
  );
  // Mismo orden que las aplicaciones enviadas: la API atribuye en ese orden.
  const allocationOrder = pending.map((document) => ({
    documentId: document.id,
    amountCents: appliedCents[document.id] ?? 0,
  }));
  const attribution = attributeWithholdingDrafts(activeWithholdings, allocationOrder);
  const documentErrors = withholdingDocumentErrors(
    activeWithholdings,
    attribution.resolved,
    new Map(
      pending
        .map((document) => [document.id, moneyCents(document.subtotal)] as const)
        .filter(([, subtotal]) => Number.isFinite(subtotal)),
    ),
    existingWithholdings(payments),
  );
  const withholdingErrors: Record<string, WithholdingErrors> = Object.fromEntries(
    activeWithholdings.map((line) => {
      const errors: WithholdingErrors = {
        ...documentErrors.get(line.key),
        ...withholdingLineErrors(line),
      };
      if (attribution.invalid.has(line.key))
        errors.documentId = line.documentId
          ? 'La retención supera lo que este pago aplica a esa factura.'
          : 'La retención no cabe entera en ninguna de las facturas que salda este pago. Elige la factura o revisa la distribución.';
      return [line.key, errors];
    }),
  );
  const hasWithholdingErrors = Object.values(withholdingErrors).some(
    (errors) => Object.keys(errors).length > 0,
  );

  function addWithholding() {
    const option = eligibleOptions?.options[0];
    if (!option) return;
    markTouched();
    nextWithholdingKey.current += 1;
    // Base prellenada con el saldo que el pago aplica (valor recibido + retenciones); sin valor
    // recibido todavía, con el saldo pendiente.
    // La base de un tipo no supera el subtotal antes de IVA del documento al que se atribuye.
    const saldo = cents > 0 && totalApplied > 0 ? totalApplied : pendingTotalCents;
    const target = pending.find((document) => (appliedCents[document.id] ?? 0) > 0) ?? pending[0];
    const subtotal = target ? moneyCents(target.subtotal) : NaN;
    const base = Number.isFinite(subtotal) ? Math.min(saldo, subtotal) : saldo;
    setWithholdings((current) => [
      ...current,
      newWithholdingDraft(`retencion-${nextWithholdingKey.current}`, option, base),
    ]);
  }

  function updateAmount(nextAmount: string) {
    setAmount(nextAmount);
    setAmountError(null);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!(cents > 0)) {
      mutation.setError(null);
      setAmountError(
        amount.trim()
          ? 'Ingresa un monto válido mayor que cero, con hasta dos decimales.'
          : 'Ingresa el monto del pago en pesos.',
      );
      amountRef.current?.focus();
      return;
    }
    setAmountError(null);
    const amounts = pending.map((document) => ({
      document,
      input: appliedAmounts[document.id] || '0',
    }));
    if (
      amounts.some(
        ({ document, input }) =>
          !Number.isFinite(moneyCents(input)) ||
          moneyCents(input) > moneyCents(document.pendingAmount ?? '0'),
      ) ||
      totalApplied > capacityCents
    ) {
      mutation.setError(
        'Revisa la distribución. Cada aplicación debe respetar el saldo de la factura y el total del pago.',
      );
      return;
    }
    if (hasWithholdingErrors) {
      setShowWithholdingErrors(true);
      mutation.setError('Revisa las retenciones marcadas antes de registrar el pago.');
      return;
    }

    const parsed = RegisterPaymentCommandSchema.safeParse({
      subscriberId,
      method,
      paidAt,
      amount: fromMoneyCents(cents),
      ...(reference.trim() ? { reference: reference.trim() } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
      allocations: amounts
        .filter(({ input }) => moneyCents(input) > 0)
        .map(({ document, input }) => ({
          documentId: document.id,
          amount: fromMoneyCents(moneyCents(input)),
        })),
      ...(activeWithholdings.length
        ? { withholdings: activeWithholdings.map(toWithholdingInput) }
        : {}),
    });
    if (!parsed.success) {
      mutation.setError('Revisa el método, el monto y la fecha del pago.');
      return;
    }

    void mutation.run(parsed.data, (key) => billingApi.registerPayment(parsed.data, key), onSaved);
  }

  return (
    <form id={formId} className="space-y-4" onSubmit={submit} noValidate>
      <fieldset disabled={mutation.busy} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Select
            label="Método de pago"
            value={method}
            required
            onChange={(event) => setMethod(event.target.value)}
          >
            <option value="">Selecciona un método</option>
            {BILLING_PAYMENT_METHODS.map((value) => (
              <option key={value} value={value}>
                {PAYMENT_METHODS[value]}
              </option>
            ))}
          </Select>
          <Input
            ref={amountRef}
            label="Monto del pago (COP)"
            inputMode="decimal"
            value={amount}
            required
            error={amountError ?? undefined}
            {...(eligibleOptions ? { helperText: 'Valor recibido, sin las retenciones.' } : {})}
            onChange={(event) => updateAmount(event.target.value)}
          />
          <Input
            label="Fecha del pago"
            type="date"
            required
            value={paidAt}
            onChange={(event) => setPaidAt(event.target.value)}
          />
          <Input
            label="Referencia"
            maxLength={80}
            value={reference}
            onChange={(event) => setReference(event.target.value)}
          />
        </div>
        {pendingTotalCents > 0 ? (
          <Card variant="soft" density="compact">
            <CardContent className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm font-semibold text-iwana-primary dark:text-white/90">
                Saldo pendiente: {formatBillingMoneyExact(fromMoneyCents(pendingTotalCents))}
              </p>
              <Button
                size="lg"
                type="button"
                // Con retenciones, el valor recibido es el saldo menos lo retenido.
                onClick={() => {
                  markTouched();
                  updateAmount(fromMoneyCents(Math.max(0, pendingTotalCents - withholdingCents)));
                }}
              >
                Pagar el saldo completo
              </Button>
            </CardContent>
          </Card>
        ) : null}
        {cents > 0 ? (
          <p className="text-sm">{formatBillingMoney(fromMoneyCents(cents))} COP</p>
        ) : null}
        {cents > 0 &&
        pendingTotalCents > capacityCents &&
        pendingTotalCents - capacityCents < 100 ? (
          <p role="status" className="text-sm text-warning-700 dark:text-warning-400">
            Quedan {formatBillingMoneyExact(fromMoneyCents(pendingTotalCents - capacityCents))} sin
            pagar: una factura quedará con pago parcial.
          </p>
        ) : null}
        {eligibleOptions ? (
          <BillingWithholdingFields
            options={eligibleOptions}
            lines={withholdings}
            documents={pending}
            canExceedRate={canExceedRate}
            errors={withholdingErrors}
            showErrors={showWithholdingErrors}
            onAdd={addWithholding}
            onChange={(key, next) =>
              setWithholdings((current) => current.map((line) => (line.key === key ? next : line)))
            }
            onRemove={(key) => {
              markTouched();
              setWithholdings((current) => current.filter((line) => line.key !== key));
            }}
          />
        ) : withholding.error ? (
          <BillingNotice
            variant="warning"
            title="No pudimos consultar si el cliente practica retenciones"
            description="Puedes registrar el pago sin retenciones o volver a intentarlo."
            action={
              <Button size="lg" type="button" variant="secondary" onClick={withholding.reload}>
                Reintentar
              </Button>
            }
          />
        ) : null}
        <Textarea
          label="Notas"
          maxLength={500}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
        <h3 className="text-sm font-semibold">Aplicación a facturas</h3>
        {pending.length ? (
          <>
            <Checkbox
              label="Distribuir automáticamente (los más antiguos primero)"
              checked={automatic}
              onChange={(event) => {
                if (!event.target.checked) setManual(appliedAmounts);
                setAutomatic(event.target.checked);
              }}
            />
            <ul className="max-h-52 space-y-2 overflow-y-auto">
              {pending.map((document) => (
                <li key={document.id}>
                  <div className="grid items-center gap-2 text-sm sm:grid-cols-2">
                    <label htmlFor={`${formId}-${document.id}`}>
                      {documentReference(document)} · {formatBillingDate(document.dueDate)} ·{' '}
                      {formatBillingMoney(document.pendingAmount ?? 0)} pendientes
                    </label>
                    <Input
                      id={`${formId}-${document.id}`}
                      value={appliedAmounts[document.id] ?? ''}
                      aria-label={`Monto aplicado a ${documentReference(document)}`}
                      inputMode="decimal"
                      readOnly={automatic}
                      onChange={(event) =>
                        setManual((current) => ({ ...current, [document.id]: event.target.value }))
                      }
                    />
                  </div>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="text-sm">No hay facturas pendientes para aplicar este pago.</p>
        )}
      </fieldset>
      <p className="text-sm" role="status">
        {activeWithholdings.length ? (
          <>
            Valor recibido: {formatBillingMoneyExact(fromMoneyCents(cents || 0))} + Retenciones:{' '}
            {formatBillingMoneyExact(fromMoneyCents(withholdingCents))} = Total del pago:{' '}
            {formatBillingMoneyExact(fromMoneyCents(capacityCents))} · Total aplicado:{' '}
            {formatBillingMoneyExact(fromMoneyCents(totalApplied))}
          </>
        ) : (
          <>
            Total pago: {formatBillingMoney(fromMoneyCents(cents || 0))} · Total aplicado:{' '}
            {formatBillingMoney(fromMoneyCents(totalApplied))}
          </>
        )}{' '}
        · Remanente a saldo a favor:{' '}
        {formatBillingMoney(fromMoneyCents(Math.max(0, capacityCents - totalApplied)))}. Este monto
        quedará como saldo a favor en la cuenta del cliente y podrá aplicarse a futuras facturas.
      </p>
      {mutation.error ? <BillingNotice variant="error" title={mutation.error} /> : null}
    </form>
  );
}
