'use client';

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  AccessPermissionKey,
  BILLING_ERROR_CODES,
  BILLING_PAYMENT_METHODS,
  RegisterPaymentCommandSchema,
  suggestFifoAllocations,
  type BillingAccountStatement,
  type BillingDocumentResponse,
  type BillingPaymentResponse,
  type BillingWithholdingOptionsResponse,
  type RegisterPaymentCommand,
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
import { ApiError, billingApi, tenantSelfApi } from '@/lib/api-client';
import { formatBillingDate } from '@/components/crm/subscribers/billing-cycle-ui';
import { BillingSubscriberPicker } from './BillingSubscriberPicker';
import { BillingWithholdingFields } from './BillingWithholdingFields';
import {
  documentReference,
  formatBillingInstant,
  formatBillingMoney,
  fromMoneyCents,
  moneyCents,
  PAYMENT_METHODS,
} from './billing-copy';
import {
  BillingNotice,
  BillingLoadState,
  useBillingLoad,
  useBillingMutation,
  useStaleLock,
  revealNotice,
  STALE_REASON,
} from './billing-ui';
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
import { useClearEmailToast } from './BillingEmailLog';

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

/** Texto del aviso; `details` puede faltar o venir incompleto y la frase sigue leyéndose bien. */
function duplicateText(
  command: RegisterPaymentCommand,
  details: unknown,
  timeZone: string,
): string {
  const { receiptNumber, registeredAt } = (details ?? {}) as Record<string, unknown>;
  const known = [
    typeof receiptNumber === 'number' ? `recibo N.º ${receiptNumber}` : null,
    typeof registeredAt === 'string'
      ? `registrado el ${formatBillingInstant(registeredAt, timeZone)}`
      : null,
  ].filter(Boolean);
  const previous = known.length ? `: ${known.join(', ')}` : '';
  const sentence = `Ya hay un pago de ${formatBillingMoney(command.amount)} por ${PAYMENT_METHODS[command.method].toLocaleLowerCase('es-CO')} con fecha ${formatBillingDate(command.paidAt)}${previous}`;
  // La hora en español termina en «a. m.»: ese punto ya cierra la frase.
  return `${sentence}${sentence.endsWith('.') ? '' : '.'} ¿Quieres registrar otro igual?`;
}

/**
 * Pone el foco en un aviso del formulario y lo trae a la vista. El desplazamiento va aparte porque
 * el navegador no mueve lo que ya asoma y en pantallas bajas quedaba una franja sobre el pie.
 */
function showNotice(node: HTMLDivElement | null) {
  node?.focus({ preventScroll: true });
  revealNotice(node);
}

export function BillingPaymentDialog({
  statement,
  subscriberId,
  onClose,
  onSaved,
  onOutdated,
  stale = false,
}: {
  statement?: BillingAccountStatement;
  subscriberId?: string;
  onClose: () => void;
  onSaved: () => void;
  /** El estado de cuenta se está releyendo: no se confirma con saldos viejos. */
  stale?: boolean;
  /** Se cerró sin guardar habiendo visto saldos más nuevos que los de la pantalla. */
  onOutdated?: () => void;
}) {
  useClearEmailToast();
  const [subscriber, setSubscriber] = useState<{ id: string; label: string } | null>(null);
  const selectedId = subscriberId ?? subscriber?.id;
  const { hasPermission } = usePermissions();
  const canReadDocuments = hasPermission(AccessPermissionKey.BILLING_INVOICES_READ);
  const canRegister = hasPermission(AccessPermissionKey.BILLING_PAYMENTS_REGISTER);
  const canExceedRate = hasPermission(AccessPermissionKey.BILLING_COURTESIES_MANAGE);
  // El estado de cuenta que ya trae la ficha se usa tal cual: al releerse actualiza los saldos sin
  // desmontar el formulario ni perder lo escrito.
  const provided = statement && statement.subscriberId === selectedId ? statement : null;
  const hasProvided = provided !== null;
  const load = useCallback(async () => {
    if (!selectedId || hasProvided) return null;
    return canReadDocuments ? billingApi.statement(selectedId) : null;
  }, [selectedId, hasProvided, canReadDocuments]);
  const fetched = useBillingLoad(load);
  const loaded = provided
    ? { data: provided, error: null, loading: false, reload: fetched.reload }
    : fetched;
  // Lo releído tras un rechazo por saldo lo guarda el diálogo, venga de donde venga el primer
  // estado de cuenta: el formulario sigue montado aunque la relectura falle.
  const [reread, setReread] = useState<BillingAccountStatement | null>(null);
  const fresh = reread && reread.subscriberId === selectedId ? reread : null;
  const account = fresh ? { ...loaded, data: fresh, error: null, loading: false } : loaded;
  const rereadStatement = useCallback(async () => {
    if (selectedId) setReread(await billingApi.statement(selectedId));
  }, [selectedId]);
  const close = () => {
    if (fresh) onOutdated?.();
    onClose();
  };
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

  // Saldos sin releer tras un rechazo: el botón del pie dice por qué no guarda.
  const [blocked, setBlocked] = useState<string | null>(null);
  const blockedId = useId();

  const formId = useId();
  const formReady = Boolean(selectedId && localDate && !account.loading && !account.error);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !mutation.busy) close();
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
                  timeZone={settings.data!.timezone}
                  withholding={withholding}
                  stale={stale}
                  onReread={rereadStatement}
                  onBlockedChange={setBlocked}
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
              onClick={close}
            >
              Cancelar
            </Button>
            <Button
              size="lg"
              type="submit"
              form={formId}
              disabled={mutation.busy}
              loading={mutation.busy}
              {...(blocked
                ? {
                    'aria-disabled': true,
                    'aria-describedby': blockedId,
                    className: 'cursor-not-allowed opacity-50',
                  }
                : stale
                  ? { 'aria-disabled': true, className: 'cursor-progress opacity-50' }
                  : {})}
            >
              Registrar pago
            </Button>
            {blocked ? (
              <span id={blockedId} hidden>
                {blocked}
              </span>
            ) : null}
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
  timeZone,
  withholding,
  stale: rereading,
  onReread,
  onBlockedChange,
  mutation,
  onSaved,
}: {
  onReread: () => Promise<void>;
  onBlockedChange: (reason: string | null) => void;
  timeZone: string;
  stale: boolean;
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
  // Posible pago repetido (409): se avisa y decide la persona. Lo descarta cualquier cambio en lo
  // que se compara (método, monto, fecha, referencia; el cliente remonta el formulario).
  const [duplicate, setDuplicate] = useState<{ text: string } | null>(null);
  const duplicateRef = useRef<HTMLDivElement>(null);
  const duplicateTextId = useId();
  const { lock, staleHint } = useStaleLock();
  // El saldo cambió desde que se abrió el formulario (422): se relee antes de volver a guardar.
  const [balance, setBalance] = useState<'loading' | 'updated' | 'failed' | null>(null);
  const balanceRef = useRef<HTMLDivElement>(null);
  const stale = rereading || balance === 'loading';
  async function refreshBalances() {
    setBalance('loading');
    try {
      await onReread();
      setBalance('updated');
    } catch {
      setBalance('failed');
    }
  }
  useEffect(() => showNotice(balanceRef.current), [balance]);
  // Sin una relectura buena no se guarda: el saldo en pantalla ya se sabe viejo.
  const unverified = balance === 'loading' || balance === 'failed';
  useEffect(() => {
    onBlockedChange(
      balance === 'failed'
        ? 'Reintenta la actualización de saldos antes de guardar.'
        : balance === 'loading'
          ? STALE_REASON
          : null,
    );
    return () => onBlockedChange(null);
  }, [balance, onBlockedChange]);
  // El error queda al final del formulario y el botón usado puede haber soltado el foco: cada
  // intento que falla lo enfoca, aunque repita el mismo texto.
  const errorRef = useRef<HTMLDivElement>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => showNotice(errorRef.current), [mutation.error, attempt]);
  useEffect(() => showNotice(duplicateRef.current), [duplicate]);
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
    setDuplicate(null);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    // Con el aviso abierto solo se guarda desde «Registrar de todos modos».
    if (duplicate) {
      showNotice(duplicateRef.current);
      return;
    }
    register(false);
  }

  function register(confirmDuplicate: boolean) {
    if (stale || unverified) {
      if (balance === 'failed') showNotice(balanceRef.current);
      return;
    }
    setAttempt((value) => value + 1);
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

    const command = parsed.data;
    setBalance(null);
    // La identidad del intento no incluye la confirmación (tampoco en el servidor): tras un fallo
    // de red, reenviar reutiliza la misma clave y no puede guardar dos veces.
    void mutation.run(
      command,
      (key) =>
        billingApi.registerPayment(
          confirmDuplicate ? { ...command, confirmDuplicate: true } : command,
          key,
        ),
      onSaved,
      (cause) => {
        if (!(cause instanceof ApiError)) return false;
        if (cause.code === BILLING_ERROR_CODES.BILLING_ALLOCATION_EXCEEDS_BALANCE) {
          setDuplicate(null);
          void refreshBalances();
          return true;
        }
        if (cause.code !== BILLING_ERROR_CODES.BILLING_PAYMENT_POSSIBLE_DUPLICATE) return false;
        setDuplicate({ text: duplicateText(command, cause.details, timeZone) });
        return true;
      },
    );
  }

  return (
    <form id={formId} className="space-y-4" onSubmit={submit} noValidate>
      <fieldset disabled={mutation.busy} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Select
            label="Método de pago"
            value={method}
            required
            onChange={(event) => {
              setMethod(event.target.value);
              setDuplicate(null);
            }}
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
            onChange={(event) => {
              setPaidAt(event.target.value);
              setDuplicate(null);
            }}
          />
          <Input
            label="Referencia"
            maxLength={80}
            value={reference}
            onChange={(event) => {
              setReference(event.target.value);
              setDuplicate(null);
            }}
          />
        </div>
        {pendingTotalCents > 0 ? (
          <Card variant="soft" density="compact">
            <CardContent className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm font-semibold text-iwana-primary dark:text-white/90">
                Saldo pendiente: {formatBillingMoney(fromMoneyCents(pendingTotalCents))}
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
            Quedan {formatBillingMoney(fromMoneyCents(pendingTotalCents - capacityCents))} sin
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
            Valor recibido: {formatBillingMoney(fromMoneyCents(cents || 0))} + Retenciones:{' '}
            {formatBillingMoney(fromMoneyCents(withholdingCents))} = Total del pago:{' '}
            {formatBillingMoney(fromMoneyCents(capacityCents))} · Total aplicado:{' '}
            {formatBillingMoney(fromMoneyCents(totalApplied))}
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
      <p className="text-sm" role="status" aria-label="Estado de los saldos">
        {stale ? STALE_REASON : ''}
      </p>
      {duplicate ? (
        <div
          ref={duplicateRef}
          tabIndex={-1}
          role="group"
          aria-label="Posible pago repetido"
          aria-describedby={duplicateTextId}
          className="rounded-2xl focus:outline-none focus-visible:ring-2 focus-visible:ring-focus"
        >
          {staleHint}
          <BillingNotice
            variant="warning"
            live="off"
            title="Posible pago repetido"
            description={<span id={duplicateTextId}>{duplicate.text}</span>}
            action={
              <div className="flex flex-wrap gap-2">
                <Button
                  size="lg"
                  type="button"
                  variant="secondary"
                  // Con `aria-disabled` y no `disabled`, que soltaría el foco mientras envía; el
                  // doble envío lo corta `useBillingMutation`.
                  {...(mutation.busy
                    ? { 'aria-disabled': true, 'aria-busy': true, className: 'cursor-progress' }
                    : lock(stale, () => register(true)))}
                >
                  Registrar de todos modos
                </Button>
                <Button
                  size="lg"
                  type="button"
                  variant="ghost"
                  disabled={mutation.busy}
                  onClick={() => {
                    setDuplicate(null);
                    amountRef.current?.focus();
                  }}
                >
                  Revisar el pago
                </Button>
              </div>
            }
          />
        </div>
      ) : null}
      {balance === 'updated' || balance === 'failed' ? (
        <div
          ref={balanceRef}
          tabIndex={-1}
          className="rounded-2xl focus:outline-none focus-visible:ring-2 focus-visible:ring-focus"
        >
          <BillingNotice
            variant="warning"
            title={`El saldo de la factura cambió: puede que ya se haya registrado otro pago. ${
              balance === 'updated'
                ? 'Actualizamos los saldos; revisa la distribución antes de guardar.'
                : 'No pudimos actualizar los saldos; reintenta antes de guardar.'
            }`}
            action={
              balance === 'failed' ? (
                <Button
                  size="lg"
                  type="button"
                  variant="secondary"
                  onClick={() => void refreshBalances()}
                >
                  Reintentar
                </Button>
              ) : undefined
            }
          />
        </div>
      ) : null}
      {mutation.error ? (
        <div
          ref={errorRef}
          tabIndex={-1}
          className="rounded-2xl focus:outline-none focus-visible:ring-2 focus-visible:ring-focus"
        >
          <BillingNotice variant="error" title={mutation.error} />
        </div>
      ) : null}
    </form>
  );
}
