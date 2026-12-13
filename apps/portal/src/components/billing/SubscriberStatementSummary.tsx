'use client';

import { ChevronRight } from 'lucide-react';
import type { BillingAccountStatement } from '@iwana/shared';
import { Badge, Button, MetricCard, Panel } from '@iwana/ui';
import { formatBillingDate } from '@/components/crm/subscribers/billing-cycle-ui';
import { pendingDocuments } from './BillingPaymentDialog';
import {
  ANONYMIZED_STATEMENT_NOTICE,
  ANONYMIZED_STATEMENT_TITLE,
  formatBillingMoney,
  IMPERSONATION_HOLD_NOTICE,
  IMPERSONATION_HOLD_TITLE,
  PAYMENT_STATES,
  PROTECTED_LABEL,
  PROTECTED_NOTICE,
  formatOptionalBillingDate,
  statementCourtesyTotal,
  documentCourtesyAmount,
  WITHHOLDING_INCLUDED_NOTE,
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
  const courtesyTotal = statementCourtesyTotal(statement);
  const withholdingTotal = withholdingAmountOrNull(statement.totalWithholding);
  const hasOverdue = statement.documents.some((document) => document.paymentState === 'VENCIDO');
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
      <div className="grid gap-3 sm:grid-cols-2">
        <MetricCard
          eyebrow="Cartera"
          label="Deuda pendiente"
          value={formatBillingMoney(statement.totalPending)}
          tone={hasOverdue ? 'warning' : 'neutral'}
          description={
            hasOverdue ? (
              <Badge variant={overdue.variant}>Tiene facturas vencidas</Badge>
            ) : undefined
          }
        />
        <MetricCard
          eyebrow="Crédito"
          label="Saldo a favor"
          value={formatBillingMoney(statement.creditBalance)}
        />
      </div>
      {courtesyTotal ? (
        <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
          Cortesías otorgadas:{' '}
          <span className="font-semibold tabular-nums">{formatBillingMoney(courtesyTotal)}</span>,
          ya descontadas de la deuda pendiente.
        </p>
      ) : null}
      <StatementCourtesyList statement={statement} limit={VISIBLE_DOCUMENTS} framed={false} />
      {withholdingTotal ? (
        <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
          Retenciones del cliente:{' '}
          <span className="font-semibold tabular-nums">{formatBillingMoney(withholdingTotal)}</span>
          . {WITHHOLDING_INCLUDED_NOTE}
        </p>
      ) : null}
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
