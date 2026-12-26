'use client';

import { ChevronRight } from 'lucide-react';
import type { BillingAccountStatement } from '@iwana/shared';
import { Badge, Button, cn, MetricCard, MetricGrid, Panel, StackedBar } from '@iwana/ui';
import { formatBillingDate } from '@/components/crm/subscribers/billing-cycle-ui';
import { pendingDocuments } from './BillingPaymentDialog';
import {
  ANONYMIZED_STATEMENT_NOTICE,
  ANONYMIZED_STATEMENT_TITLE,
  formatBillingMoney,
  IMPERSONATION_HOLD_NOTICE,
  IMPERSONATION_HOLD_TITLE,
  moneyCents,
  PAYMENT_STATES,
  PROTECTED_LABEL,
  PROTECTED_NOTICE,
  formatOptionalBillingDate,
  statementCourtesyTotal,
  documentCourtesyAmount,
  withholdingAmountOrNull,
} from './billing-copy';
import { StatementCourtesyList } from './StatementCourtesyList';
import { StatementWithholdingList } from './StatementWithholdingList';
import { BillingNotStartedNotice } from './BillingNotStartedNotice';
import { BillingNotice, BillingLoadState } from './billing-ui';
import type { SubscriberStatementLoad } from './use-subscriber-statement';

const VISIBLE_DOCUMENTS = 3;

/** Estado de cuenta en la Vista general de la ficha (spec 2026-11-09 §3). */
export function SubscriberStatementSummary({
  statement,
  onOpenBilling,
  contracts = [],
  anonymized = false,
}: {
  statement: SubscriberStatementLoad;
  onOpenBilling: () => void;
  /** Contratos de la ficha: dan el nombre del servicio en el aviso de contrato sin cobros. */
  contracts?: readonly { id: string; alias: string }[];
  /** Titular anonimizado: la API ya no entrega el estado de cuenta (404 a propósito). */
  anonymized?: boolean;
}) {
  const { data, loading, error, reload } = statement;
  if (anonymized) {
    return (
      <Panel title="Estado de cuenta">
        <AnonymizedStatementNotice />
      </Panel>
    );
  }
  return (
    <Panel
      density="compact"
      title="Estado de cuenta"
      actions={<OpenBillingLink label="Ver facturación" onClick={onOpenBilling} />}
    >
      <div className="space-y-4">
        {/* Fuera del condicional: el resultado del primer cobro sobrevive a la recarga. */}
        <BillingNotStartedNotice statement={data} contracts={contracts} onGenerated={reload} />
        {data ? (
          <StatementBody statement={data} onOpenBilling={onOpenBilling} />
        ) : (
          <BillingLoadState loading={loading} error={error} onRetry={reload} />
        )}
      </div>
    </Panel>
  );
}

function StatementBody({
  statement,
  onOpenBilling,
}: {
  statement: BillingAccountStatement;
  onOpenBilling: () => void;
}) {
  const pending = pendingDocuments(statement.documents);
  const overdue = PAYMENT_STATES.VENCIDO;
  return (
    <>
      {statement.buyerProtected ? (
        <BillingNotice variant="primary" title={PROTECTED_LABEL} description={PROTECTED_NOTICE} />
      ) : null}
      {statement.impersonationHold ? (
        <BillingNotice
          variant="primary"
          title={IMPERSONATION_HOLD_TITLE}
          description={IMPERSONATION_HOLD_NOTICE}
        />
      ) : null}
      <StatementMetrics statement={statement} summary />
      <StatementCourtesyList statement={statement} limit={VISIBLE_DOCUMENTS} framed={false} />
      <StatementWithholdingList statement={statement} limit={VISIBLE_DOCUMENTS} framed={false} />
      {pending.length ? (
        <ul className="divide-y divide-line-subtle">
          {pending.slice(0, VISIBLE_DOCUMENTS).map((document) => (
            <li
              key={document.id}
              className="flex flex-wrap items-center justify-between gap-3 py-3"
            >
              <div>
                <p className="text-sm font-semibold">
                  {document.number ?? document.externalNumber ?? 'Factura sin número'}
                </p>
                <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                  {document.periodStart && document.periodEnd
                    ? `Periodo ${formatOptionalBillingDate(document.periodStart)} – ${formatOptionalBillingDate(document.periodEnd)}`
                    : 'Sin periodo'}{' '}
                  · Vence {formatBillingDate(document.dueDate)}
                </p>
                {documentCourtesyAmount(document) ? (
                  <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    Cortesía −{formatBillingMoney(documentCourtesyAmount(document) ?? '0')}
                  </p>
                ) : null}
                {withholdingAmountOrNull(document.withholdingAmount) ? (
                  <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    Retenciones {formatBillingMoney(document.withholdingAmount ?? '0')}
                  </p>
                ) : null}
              </div>
              <div className="flex items-center gap-2">
                {document.paymentState === 'VENCIDO' ? (
                  <Badge variant={overdue.variant}>{overdue.label}</Badge>
                ) : null}
                <span className="text-sm font-semibold tabular-nums">
                  {formatBillingMoney(document.pendingAmount ?? '0')}
                </span>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
          No hay facturas pendientes
        </p>
      )}
      {pending.length > VISIBLE_DOCUMENTS ? (
        <OpenBillingLink
          label={`Ver las ${pending.length} facturas pendientes`}
          onClick={onOpenBilling}
        />
      ) : null}
    </>
  );
}

/** Series de las franjas, en el orden de los tramos. */
const SEGMENT_SERIES = ['chart-1', 'chart-3', 'chart-1-alt'] as const;

const counted = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

/** Franja de una tarjeta, en centavos. `null` si los tramos no suman la cifra: no se inventa. */
function splitBar(label: string, total: number, parts: readonly (readonly [string, number])[]) {
  const sum = parts.reduce((acc, [, value]) => acc + value, 0);
  if (sum !== total || parts.some(([, value]) => value < 0)) return null;
  return (
    <StackedBar
      size="kpi"
      ariaLabel={label}
      formatValue={(value) => formatBillingMoney(value / 100)}
      segments={parts.map(([name, value], index) => ({
        key: name,
        label: name,
        value,
        series: SEGMENT_SERIES[index]!,
      }))}
    />
  );
}

/**
 * Tarjetas del estado de cuenta (contrato DS v2.64). Un solo lugar para la pestaña Facturación
 * (las cuatro) y la Vista general (`summary`: las dos primeras), con las mismas cifras.
 */
export function StatementMetrics({
  statement,
  summary = false,
}: {
  statement: BillingAccountStatement;
  summary?: boolean;
}) {
  const pending = pendingDocuments(statement.documents);
  const overdue = pending.filter((document) => document.paymentState === 'VENCIDO');
  const upcoming = pending.filter((document) => document.paymentState !== 'VENCIDO');
  const sumPending = (documents: typeof pending) =>
    documents.reduce((acc, document) => acc + moneyCents(document.pendingAmount ?? '0'), 0);
  const issued = statement.documents.filter(
    (document) => document.status === 'EMITIDO' || document.status === 'IMPORTADO',
  ).length;
  const invoiced = moneyCents(statement.totalInvoiced);
  const paid = moneyCents(statement.totalPaid);
  const due = moneyCents(statement.totalPending);
  const credit = moneyCents(statement.creditBalance);
  const withheld = moneyCents(statement.totalWithholding ?? '0');
  const withholdingTotal = withholdingAmountOrNull(statement.totalWithholding);
  const courtesyTotal = statementCourtesyTotal(statement);

  let dueLine: string | undefined;
  if (overdue.length) dueLine = counted(overdue.length, 'factura vencida', 'facturas vencidas');
  else if (upcoming.length)
    dueLine = counted(upcoming.length, 'factura por vencer', 'facturas por vencer');
  // Con deuda y sin facturas que la expliquen no se afirma que no hay nada pendiente.
  else if (due === 0) dueLine = 'Nada pendiente';

  const cards = [
    {
      label: 'Deuda pendiente',
      amount: statement.totalPending,
      line: dueLine,
      bar: splitBar('Deuda pendiente', due, [
        ['Vencida', sumPending(overdue)],
        ['Por vencer', sumPending(upcoming)],
      ]),
    },
    {
      label: 'Saldo a favor',
      amount: statement.creditBalance,
      line: credit > 0 ? 'Disponible' : 'Sin saldo disponible',
      bar: splitBar('Saldo a favor', credit, [['Disponible', credit]]),
    },
    {
      label: 'Total facturado',
      amount: statement.totalInvoiced,
      line: issued ? `En ${counted(issued, 'factura', 'facturas')}` : 'Sin facturas emitidas',
      // La cortesía del tramo es la que queda por explicar, no `totalCourtesy`: esta suma además
      // las líneas de cortesía, que ya bajaron lo facturado.
      bar: splitBar('Total facturado', invoiced, [
        ['Pagado', paid],
        ['Pendiente', due],
        ['Descontado por cortesías', invoiced - paid - due],
      ]),
    },
    {
      label: 'Total pagado',
      amount: statement.totalPaid,
      line: paid > 0 ? 'Aplicado a facturas' : 'Sin pagos aplicados',
      bar: splitBar('Total pagado', paid, [
        ['Pagos', paid - withheld],
        ['Retenciones', withheld],
      ]),
    },
  ];

  const shown = cards
    .slice(0, summary ? 2 : cards.length)
    .map((card) => ({ ...card, value: formatBillingMoney(card.amount) }));
  // Todas las cifras de la rejilla van en la talla de la más larga.
  const longestValueLength = Math.max(...shown.map((card) => card.value.length));

  return (
    <div className="space-y-2">
      <MetricGrid
        aria-label={summary ? 'Indicadores del estado de cuenta' : 'Indicadores de facturación'}
        // Una por fila bajo 18.25rem; cuatro solo desde 44rem, antes un importe largo toca el borde.
        className={cn(
          'grid-cols-1 @min-[18.25rem]:grid-cols-2 @min-[40rem]:grid-cols-2',
          !summary && '@min-[44rem]:grid-cols-4',
        )}
      >
        {shown.map((card) => (
          <MetricCard
            key={card.label}
            size="kpi"
            label={card.label}
            value={card.value}
            longestValueLength={longestValueLength}
            description={card.line}
            visual={card.bar}
          />
        ))}
      </MetricGrid>
      {withholdingTotal || courtesyTotal ? (
        <p className="flex flex-wrap gap-x-5 gap-y-0.5 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
          {withholdingTotal ? (
            <span>
              Retenciones{' '}
              <span className="font-semibold tabular-nums">
                {formatBillingMoney(withholdingTotal)}
              </span>
              , ya incluidas en lo pagado
            </span>
          ) : null}
          {courtesyTotal ? (
            <span>
              Cortesías{' '}
              <span className="font-semibold tabular-nums">
                {formatBillingMoney(courtesyTotal)}
              </span>
              , ya descontadas
            </span>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}

export function AnonymizedStatementNotice() {
  return (
    <BillingNotice
      variant="primary"
      title={ANONYMIZED_STATEMENT_TITLE}
      description={ANONYMIZED_STATEMENT_NOTICE}
    />
  );
}

function OpenBillingLink({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button type="button" variant="link" onClick={onClick}>
      {label}
      <ChevronRight aria-hidden="true" />
    </Button>
  );
}
