'use client';

import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import {
  AccessPermissionKey,
  type BillingDocumentResponse,
  type BillingStatementLedger as Ledger,
  type BillingStatementLedgerRow,
} from '@iwana/shared';
import { Badge, Button, EmptyState, FilterChip, Input, Panel } from '@iwana/ui';
import { Download, Mail } from 'lucide-react';
import { usePermissions } from '@/components/access-control/permissions-context';
import {
  formatBillingDate,
  formatBillingShortDate,
} from '@/components/crm/subscribers/billing-cycle-ui';
import { billingApi } from '@/lib/api-client';
import { BillingEmailLog, BillingEmailSendResult, useBillingEmailSend } from './BillingEmailLog';
import { saveBillingPdf } from './billing-document-pdf';
import {
  documentShortNumber,
  formatBillingMoney,
  formatLedgerBalance,
  LEDGER_ROW_KINDS,
  moneyCents,
  PAYMENT_METHODS,
  WITHHOLDING_TAX_CODES,
} from './billing-copy';
import {
  BillingNotice,
  BillingLoadState,
  BillingTable,
  billingError,
  useBillingLoad,
  useBillingUrl,
} from './billing-ui';
import {
  LEDGER_PERIODS,
  ledgerPeriodId,
  ledgerPeriodQuery,
  type LedgerPeriodId,
} from './ledger-period';

type DocumentRef = Pick<BillingDocumentResponse, 'id' | 'pendingAmount'>;

/** Referencia visible: el código de un impuesto retenido se traduce; nunca un enum crudo. */
function ledgerReference(row: BillingStatementLedgerRow): string {
  if (!row.reference) return '—';
  if (row.kind === 'RETENCION' && Object.hasOwn(WITHHOLDING_TAX_CODES, row.reference))
    return WITHHOLDING_TAX_CODES[row.reference as keyof typeof WITHHOLDING_TAX_CODES];
  return row.reference;
}

/** «Vencido» si el documento aún tiene saldo; «Pagó tarde» si se saldó después del vencimiento. */
export function lateLabel(
  row: Pick<BillingStatementLedgerRow, 'late' | 'documentId'>,
  documents: readonly DocumentRef[],
): 'Vencida' | 'Pagó tarde' | null {
  if (!row.late) return null;
  const pending = documents.find((document) => document.id === row.documentId)?.pendingAmount;
  return pending != null && moneyCents(pending) > 0 ? 'Vencida' : 'Pagó tarde';
}

/** Con filtro, el libro abre con «Saldo anterior»; si la API no la trae, se arma con el saldo inicial. */
export function ledgerRows(ledger: Ledger): BillingStatementLedgerRow[] {
  if (!ledger.from || ledger.rows.some((row) => row.kind === 'SALDO_ANTERIOR')) return ledger.rows;
  return [
    {
      kind: 'SALDO_ANTERIOR',
      date: ledger.from,
      reference: null,
      debit: '0.00',
      credit: '0.00',
      balance: ledger.openingBalance,
      documentId: null,
      paymentId: null,
      dueDate: null,
    },
    ...ledger.rows,
  ];
}

function ConceptCell({
  row,
  documents,
}: {
  row: BillingStatementLedgerRow;
  documents: readonly DocumentRef[];
}) {
  const late = lateLabel(row, documents);
  // La referencia va en el detalle (antes ocupaba su propia columna, casi siempre vacía): número
  // corto de la factura, impuesto de la retención o referencia del pago.
  const reference = ledgerReference(row);
  const details = [
    reference !== '—'
      ? row.kind === 'DOCUMENTO'
        ? (documentShortNumber({ number: reference }) ?? reference)
        : reference
      : null,
    row.method ? PAYMENT_METHODS[row.method] : null,
    row.receiptNumber ? `Recibo N.º ${row.receiptNumber}` : null,
    row.kind === 'DOCUMENTO' && row.dueDate
      ? `Vence el ${formatBillingShortDate(row.dueDate)}`
      : null,
  ].filter(Boolean);
  return (
    <div className="space-y-0.5">
      <p className="font-medium">{LEDGER_ROW_KINDS[row.kind]}</p>
      {details.length ? (
        <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
          {details.join(' · ')}
        </p>
      ) : null}
      {late ? <Badge variant={late === 'Vencida' ? 'warning' : 'info'}>{late}</Badge> : null}
    </div>
  );
}

/** Estado de cuenta como libro cronológico con saldo corrido (spec MOD05↔MOD14 2026-11-13 D4). */
export function BillingStatementLedger({
  subscriberId,
  documents,
  revision = 0,
  today = new Date(),
}: {
  subscriberId: string;
  /** Documentos del estado de cuenta: distinguen «Vencido» de «Pagó tarde». */
  documents: readonly DocumentRef[];
  /** Cambia cuando la ficha registra un pago, desasocia o emite: recarga sin perder el filtro. */
  revision?: number;
  /** Fecha de referencia de los periodos móviles (inyectable en pruebas). */
  today?: Date;
}) {
  const { hasPermission } = usePermissions();
  const canSend = hasPermission(AccessPermissionKey.BILLING_INVOICES_MANAGE);
  const id = useId();
  // El filtro vive en la URL junto a `tab` y `sub` (R1): sobrevive al cambio de subpestaña y a la
  // recarga. El estado local lo refleja para responder sin esperar a la navegación.
  const { params, update } = useBillingUrl();
  const urlPeriod = ledgerPeriodId(params.get('periodo'));
  const urlFrom = urlPeriod === 'rango' ? (params.get('desde') ?? '') : '';
  const urlTo = urlPeriod === 'rango' ? (params.get('hasta') ?? '') : '';
  const [period, setPeriod] = useState<LedgerPeriodId>(urlPeriod);
  const [range, setRange] = useState({ from: urlFrom, to: urlTo });
  useEffect(() => setPeriod(urlPeriod), [urlPeriod]);
  useEffect(() => setRange({ from: urlFrom, to: urlTo }), [urlFrom, urlTo]);

  function selectPeriod(next: LedgerPeriodId) {
    setPeriod(next);
    if (next !== 'rango') setRange({ from: '', to: '' });
    update({
      periodo: next === 'todo' ? '' : next,
      ...(next === 'rango' ? {} : { desde: '', hasta: '' }),
    });
  }

  function changeRange(key: 'from' | 'to', value: string) {
    setRange((current) => ({ ...current, [key]: value }));
    update({ [key === 'from' ? 'desde' : 'hasta']: value });
  }
  const todayKey = today.toDateString();
  const result = useMemo(
    () => ledgerPeriodQuery(period, new Date(todayKey), range),
    [period, range, todayKey],
  );
  const queryKey = result.ok ? JSON.stringify(result.query) : '';
  // El aviso de error solo aparece cuando ya se escribió alguna fecha (no al elegir «Rango»).
  const rangeError = !result.ok && (range.from || range.to) ? result.error : null;
  const rangeDescription = rangeError
    ? `${id}-range-error`
    : result.ok
      ? undefined
      : `${id}-range-hint`;
  const load = useCallback(async () => {
    if (!queryKey) return null;
    return billingApi.statementLedger(subscriberId, JSON.parse(queryKey));
  }, [subscriberId, queryKey]);
  const { data, loading, error, reload, refreshing } = useBillingLoad(load, revision);
  const email = useBillingEmailSend();
  const [downloading, setDownloading] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);

  async function downloadPdf() {
    if (!result.ok || downloading) return;
    setDownloading(true);
    setPdfError(null);
    try {
      saveBillingPdf(
        await billingApi.statementLedgerPdf(subscriberId, result.query),
        'estado-de-cuenta.pdf',
      );
    } catch (cause) {
      setPdfError(billingError(cause));
    } finally {
      setDownloading(false);
    }
  }

  const actions = (
    <div className="flex flex-wrap gap-2">
      <Button
        size="lg"
        type="button"
        variant="secondary"
        disabled={!result.ok || downloading}
        loading={downloading}
        onClick={() => void downloadPdf()}
      >
        {downloading ? null : <Download className="h-4 w-4" aria-hidden />}
        Descargar PDF
      </Button>
      {canSend ? (
        <Button
          size="lg"
          type="button"
          variant="secondary"
          disabled={!result.ok || email.busy !== null}
          loading={email.busy !== null}
          onClick={() => {
            if (result.ok)
              void email.send('estado', () =>
                billingApi.sendStatementEmail(subscriberId, result.query),
              );
          }}
        >
          {email.busy !== null ? null : <Mail className="h-4 w-4" aria-hidden />}
          Enviar al cliente
        </Button>
      ) : null}
    </div>
  );

  const rows = data ? ledgerRows(data) : [];
  return (
    <Panel
      title="Estado de cuenta"
      description="Facturas, pagos, retenciones y cortesías en orden, con el saldo después de cada movimiento."
      actions={actions}
      busy={(loading || refreshing) && !!queryKey}
    >
      <div className="space-y-4">
        <div className="space-y-3">
          <div
            role="group"
            aria-label="Periodo del estado de cuenta"
            className="flex flex-wrap gap-2"
          >
            {LEDGER_PERIODS.map((option) => (
              <FilterChip
                key={option.id}
                pressed={period === option.id}
                onClick={() => selectPeriod(option.id)}
              >
                {option.label}
              </FilterChip>
            ))}
          </div>
          {period === 'rango' ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                type="date"
                label="Desde"
                value={range.from}
                max={range.to || undefined}
                aria-invalid={rangeError ? true : undefined}
                aria-describedby={rangeDescription}
                onChange={(event) => changeRange('from', event.target.value)}
              />
              <Input
                type="date"
                label="Hasta"
                value={range.to}
                min={range.from || undefined}
                aria-invalid={rangeError ? true : undefined}
                aria-describedby={rangeDescription}
                onChange={(event) => changeRange('to', event.target.value)}
              />
            </div>
          ) : null}
          {period === 'rango' && !rangeError && !result.ok ? (
            <p
              id={`${id}-range-hint`}
              className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300"
            >
              {result.error}
            </p>
          ) : null}
          {rangeError ? (
            <p
              id={`${id}-range-error`}
              role="alert"
              className="text-sm text-error-700 dark:text-error-400"
            >
              {rangeError}
            </p>
          ) : null}
        </div>
        {pdfError ? <BillingNotice variant="error" title={pdfError} /> : null}
        <BillingEmailSendResult outcome={email.outcome} />
        {queryKey ? <BillingLoadState loading={loading} error={error} onRetry={reload} /> : null}
        {data ? (
          <>
            <div className="flex flex-col gap-1 rounded-2xl border border-line-subtle bg-iwana-surface-soft px-4 py-3 dark:bg-dark-surface-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
              <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                {data.from
                  ? `Del ${formatBillingDate(data.from)} al ${formatBillingDate(data.to)}`
                  : `Todo el historial hasta el ${formatBillingDate(data.to)}`}
              </p>
              <p className="text-sm font-semibold text-iwana-primary dark:text-white/90">
                Saldo final:{' '}
                <span className="text-base tabular-nums">
                  {formatLedgerBalance(data.closingBalance)}
                </span>
              </p>
            </div>
            {rows.length ? (
              <BillingTable
                key={`${subscriberId}:${queryKey}`}
                paginate
                label="Movimientos del estado de cuenta"
                columns={['Fecha', 'Concepto', 'Cargo', 'Abono', 'Saldo']}
                alignEnd={['Cargo', 'Abono', 'Saldo']}
                cards={{
                  label: 'Movimientos del estado de cuenta',
                  title: 'Concepto',
                  subtitle: 'Fecha',
                }}
                rows={rows.map((row, index) => ({
                  id: `${row.kind}-${row.documentId ?? row.paymentId ?? 'saldo'}-${index}`,
                  cells: [
                    formatBillingShortDate(row.date),
                    <ConceptCell row={row} documents={documents} />,
                    moneyCents(row.debit) > 0 ? formatBillingMoney(row.debit) : '—',
                    moneyCents(row.credit) > 0 ? formatBillingMoney(row.credit) : '—',
                    formatLedgerBalance(row.balance),
                  ],
                }))}
              />
            ) : (
              <EmptyState
                variant="embedded"
                title="No hay movimientos en este periodo"
                message="Elige un periodo más amplio para ver facturas y pagos."
              />
            )}
          </>
        ) : null}
        <div className="border-t border-line-subtle pt-4">
          <BillingEmailLog
            subscriberId={subscriberId}
            target={{ kind: 'ESTADO_CUENTA' }}
            revision={email.sent}
          />
        </div>
      </div>
    </Panel>
  );
}
