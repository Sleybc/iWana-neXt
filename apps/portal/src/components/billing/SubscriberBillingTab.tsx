'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  AccessPermissionKey,
  AllocateCreditCommandSchema,
  suggestFifoAllocations,
  type BillingAccountStatement,
} from '@iwana/shared';
import {
  Badge,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  MetricCard,
  Panel,
  Select,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@iwana/ui';
import { usePermissions } from '@/components/access-control/permissions-context';
import { billingApi, type Contract } from '@/lib/api-client';
import { formatBillingDate } from '@/components/crm/subscribers/billing-cycle-ui';
import { BillingContractPolicy } from './BillingContractPolicy';
import { BillingNotStartedNotice } from './BillingNotStartedNotice';
import { BillingDocumentList } from './BillingDocumentsClient';
import { BillingPaymentDialog, pendingDocuments } from './BillingPaymentDialog';
import { BillingPaymentDetail } from './BillingPaymentDetail';
import { BillingPaymentTable } from './BillingPaymentsClient';
import { BillingStatementLedger } from './BillingStatementLedger';
import {
  additionalNotice,
  formatBillingMoney,
  IMPERSONATION_HOLD_NOTICE,
  IMPERSONATION_HOLD_TITLE,
  moneyCents,
  PAYMENT_STATES,
  PROTECTED_LABEL,
  PROTECTED_NOTICE,
  COURTESY_PENDING_NOTE,
  documentReference,
  statementCourtesyTotal,
  WITHHOLDING_INCLUDED_NOTE,
  withholdingAmountOrNull,
} from './billing-copy';
import { StatementCourtesyList } from './StatementCourtesyList';
import { StatementWithholdingList } from './StatementWithholdingList';
import { BillingNotice, BillingLoadState, useBillingMutation, useBillingUrl } from './billing-ui';
import type { SubscriberStatementLoad } from './use-subscriber-statement';

/** Subpestañas de Facturación (spec MOD05↔MOD14 2026-11-13 D2, R1), en el orden de UISP. */
export const BILLING_SUBTABS = [
  { id: 'facturas', label: 'Facturas' },
  { id: 'pagos', label: 'Pagos' },
  { id: 'estado', label: 'Estado de cuenta' },
] as const;

export type BillingSubtabId = (typeof BILLING_SUBTABS)[number]['id'];

/** `?sub=` de la URL; vacío o desconocido abre Facturas. */
export function billingSubtab(value: string | null | undefined): BillingSubtabId {
  return BILLING_SUBTABS.find((tab) => tab.id === value)?.id ?? 'facturas';
}

const NOT_STARTED_BADGE = { label: 'Sin facturas emitidas', variant: 'warning' } as const;

/** Columnas de las tarjetas según cuántas haya (cortesías y retenciones son opcionales). */
const METRIC_GRID_COLUMNS: Record<number, string> = {
  4: 'xl:grid-cols-4',
  5: 'xl:grid-cols-5',
  6: 'xl:grid-cols-3',
};

export function SubscriberBillingTab({
  subscriberId,
  contracts,
  statement,
}: {
  subscriberId: string;
  contracts: Contract[];
  statement: SubscriberStatementLoad;
}) {
  const { hasPermission } = usePermissions();
  const canRegister = hasPermission(AccessPermissionKey.BILLING_PAYMENTS_REGISTER);
  const canManagePolicy = hasPermission(AccessPermissionKey.BILLING_POLICY_MANAGE);
  const { data, loading, error, reload } = statement;
  const [revision, setRevision] = useState(0);
  const [pay, setPay] = useState(false);
  const [credit, setCredit] = useState(false);
  const [contract, setContract] = useState<Contract>();
  const [paymentId, setPaymentId] = useState<string | null>(null);
  // Destinos del foco al cerrar una capa cuya fila de origen ya se volvió a pintar (§3.16, req. 4).
  const servicesTitleRef = useRef<HTMLHeadingElement | null>(null);
  const paymentsTitleRef = useRef<HTMLHeadingElement | null>(null);
  const { params, update } = useBillingUrl();
  const urlSub = billingSubtab(params.get('sub'));
  const [sub, setSub] = useState<BillingSubtabId>(urlSub);
  useEffect(() => setSub(urlSub), [urlSub]);

  function selectSub(next: BillingSubtabId) {
    setSub(next);
    // Conserva `tab` y el resto de parámetros (p. ej. la página de documentos).
    update({ sub: next });
  }

  function changed() {
    setRevision((value) => value + 1);
    reload();
  }

  // Primer hijo en ambas ramas: el resultado del primer cobro sobrevive a la recarga.
  const notStarted = (
    <BillingNotStartedNotice statement={data} contracts={contracts} onGenerated={changed} />
  );
  if (!data)
    return (
      <div className="space-y-4">
        {notStarted}
        <BillingLoadState loading={loading} error={error} onRetry={reload} />
      </div>
    );

  const courtesyTotal = statementCourtesyTotal(data);
  const withholdingTotal = withholdingAmountOrNull(data.totalWithholding);
  const metricCount = 4 + (courtesyTotal ? 1 : 0) + (withholdingTotal ? 1 : 0);
  const selectedPayment = paymentId
    ? data.payments.find((payment) => payment.id === paymentId)
    : undefined;
  const canApply =
    moneyCents(data.creditBalance) > 0 && pendingDocuments(data.documents).length > 0;
  return (
    <div className="space-y-4">
      {notStarted}
      {data.buyerProtected ? (
        <BillingNotice variant="primary" title={PROTECTED_LABEL} description={PROTECTED_NOTICE} />
      ) : null}
      {data.impersonationHold ? (
        <BillingNotice
          variant="primary"
          title={IMPERSONATION_HOLD_TITLE}
          description={IMPERSONATION_HOLD_NOTICE}
        />
      ) : null}
      <div className={`grid gap-3 sm:grid-cols-2 ${METRIC_GRID_COLUMNS[metricCount]}`}>
        <MetricCard
          eyebrow="Histórico"
          label="Total facturado"
          value={formatBillingMoney(data.totalInvoiced)}
        />
        <MetricCard
          eyebrow="Histórico"
          label="Total pagado"
          value={formatBillingMoney(data.totalPaid)}
        />
        {withholdingTotal ? (
          <MetricCard
            eyebrow="Histórico"
            label="Retenciones"
            value={formatBillingMoney(withholdingTotal)}
            description={WITHHOLDING_INCLUDED_NOTE}
          />
        ) : null}
        {courtesyTotal ? (
          <MetricCard
            eyebrow="Histórico"
            label="Cortesías otorgadas"
            value={formatBillingMoney(courtesyTotal)}
            description="No son pagos: bajan el saldo de las facturas."
          />
        ) : null}
        <MetricCard
          eyebrow="Cartera"
          label="Deuda pendiente actual"
          value={formatBillingMoney(data.totalPending)}
          {...(courtesyTotal ? { description: COURTESY_PENDING_NOTE } : {})}
          tone={
            data.documents.some((document) => document.paymentState === 'VENCIDO')
              ? 'warning'
              : 'neutral'
          }
        />
        <MetricCard
          eyebrow="Crédito"
          label="Saldo a favor disponible"
          value={formatBillingMoney(data.creditBalance)}
          description={
            moneyCents(data.creditBalance) > 0 ? (
              <Badge variant="lime">Disponible</Badge>
            ) : undefined
          }
        />
      </div>
      {canRegister ? (
        <div className="flex flex-wrap gap-2">
          <Button size="lg" onClick={() => setPay(true)}>
            Registrar pago
          </Button>
          <Button
            size="lg"
            variant="secondary"
            disabled={!canApply}
            onClick={() => setCredit(true)}
          >
            Aplicar saldo a favor
          </Button>
        </div>
      ) : null}
      <Tabs
        variant="underline"
        value={sub}
        onValueChange={(value) => selectSub(billingSubtab(value))}
      >
        <TabsList aria-label="Secciones de facturación">
          {/* Activación manual de la primitive: flechas, Inicio y Fin mueven el foco; Enter o Espacio activan. */}
          {BILLING_SUBTABS.map((tab) => (
            <TabsTrigger key={tab.id} value={tab.id}>
              {tab.label}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="facturas" className="space-y-4" tabIndex={0}>
          {data.documents
            .filter((document) => document.unbilledAdditionalCount > 0)
            .map((document) => (
              <BillingNotice
                key={document.id}
                variant="primary"
                title={additionalNotice(document.unbilledAdditionalCount)}
                description={documentReference(document)}
              />
            ))}
          <StatementCourtesyList statement={data} />
          <BillingDocumentList
            subscriberId={subscriberId}
            revision={revision}
            onDocumentsChanged={changed}
          />
          {contracts.length ? (
            <Panel titleRef={servicesTitleRef} title="Facturación por servicio">
              <ul className="divide-y divide-line-subtle">
                {contracts.map((item) => {
                  const summary = data.contractSummaries.find(
                    (entry) => entry.contractId === item.id,
                  );
                  // Sin cobros emitidos no es «al día»: la insignia lo dice en vez del estado (R2).
                  const state = summary?.billingNotStarted
                    ? NOT_STARTED_BADGE
                    : summary?.periodState
                      ? PAYMENT_STATES[summary.periodState]
                      : null;
                  return (
                    <li
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-3 py-3"
                    >
                      <div>
                        <p className="text-sm font-semibold">{item.alias}</p>
                        <p className="text-sm">
                          {item.billingCycleDay
                            ? `Ciclo: día ${item.billingCycleDay}`
                            : 'Sin ciclo de facturación'}
                          {summary
                            ? ` · Pendiente: ${formatBillingMoney(summary.totalPending)}`
                            : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {state ? <Badge variant={state.variant}>{state.label}</Badge> : null}
                        <Button size="lg" variant="secondary" onClick={() => setContract(item)}>
                          Ver política
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Panel>
          ) : null}
        </TabsContent>
        <TabsContent value="pagos" className="space-y-4" tabIndex={0}>
          <Panel titleRef={paymentsTitleRef} title="Pagos recibidos">
            {data.payments.length ? (
              <BillingPaymentTable
                payments={data.payments}
                onChanged={changed}
                paginate
                showReceipt
                onOpenDetail={(payment) => setPaymentId(payment.id)}
              />
            ) : (
              <EmptyState
                variant="embedded"
                title="Aún no hay pagos registrados"
                message="Los pagos recibidos aparecerán en esta sección."
              />
            )}
          </Panel>
          <StatementWithholdingList statement={data} />
        </TabsContent>
        <TabsContent value="estado" className="space-y-4" tabIndex={0}>
          <BillingStatementLedger
            subscriberId={subscriberId}
            documents={data.documents}
            revision={revision}
          />
        </TabsContent>
      </Tabs>
      {pay ? (
        <BillingPaymentDialog
          subscriberId={subscriberId}
          statement={data}
          onClose={() => setPay(false)}
          onSaved={() => {
            setPay(false);
            changed();
          }}
        />
      ) : null}
      {credit ? (
        <ApplyCreditDialog
          statement={data}
          onClose={() => setCredit(false)}
          onSaved={() => {
            setCredit(false);
            changed();
          }}
        />
      ) : null}
      {selectedPayment ? (
        <BillingPaymentDetail
          payment={selectedPayment}
          documents={data.documents}
          subscriberId={subscriberId}
          returnFocusFallbackRef={paymentsTitleRef}
          onChanged={changed}
          onClose={() => setPaymentId(null)}
        />
      ) : null}
      {contract ? (
        <BillingContractPolicy
          contractId={contract.id}
          contractLabel={contract.alias}
          canManage={canManagePolicy}
          returnFocusFallbackRef={servicesTitleRef}
          onClose={() => setContract(undefined)}
        />
      ) : null}
    </div>
  );
}

function ApplyCreditDialog({
  statement,
  onClose,
  onSaved,
}: {
  statement: BillingAccountStatement;
  onClose: () => void;
  onSaved: () => void;
}) {
  const credits = statement.payments.filter(
    (payment) =>
      payment.status === 'REGISTRADO' && moneyCents(payment.unallocatedAmount ?? '0') > 0,
  );
  const [paymentId, setPaymentId] = useState(credits[0]?.id ?? '');
  const selected = credits.find((payment) => payment.id === paymentId);
  const suggested = selected
    ? suggestFifoAllocations(
        selected.unallocatedAmount ?? '0',
        pendingDocuments(statement.documents).map((document) => ({
          documentId: document.id,
          dueDate: document.dueDate,
          pendingAmount: document.pendingAmount ?? '0',
        })),
      )
    : [];
  const mutation = useBillingMutation();

  function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = AllocateCreditCommandSchema.safeParse({
      subscriberId: statement.subscriberId,
      allocations: suggested.map((item) => ({ ...item, paymentId })),
    });
    if (!parsed.success) return;
    void mutation.run(
      parsed.data,
      (key) => billingApi.allocateCredit(paymentId, parsed.data, key),
      onSaved,
    );
  }

  const formId = useId();
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !mutation.busy) onClose();
      }}
    >
      <DialogContent size="md" busy={mutation.busy}>
        <DialogHeader>
          <DialogTitle>Aplicar saldo a favor</DialogTitle>
          <DialogDescription>
            El saldo del pago seleccionado se aplicará a las facturas pendientes más antiguas.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <form id={formId} className="space-y-4" onSubmit={submit}>
            <Select
              label="Pago con saldo a favor"
              value={paymentId}
              disabled={mutation.busy}
              onChange={(event) => setPaymentId(event.target.value)}
            >
              {credits.map((payment) => (
                <option key={payment.id} value={payment.id}>
                  {formatBillingDate(payment.paidAt)} ·{' '}
                  {formatBillingMoney(payment.unallocatedAmount ?? '0')}
                </option>
              ))}
            </Select>
            <ul className="space-y-1 text-sm">
              {suggested.map((item) => (
                <li key={item.documentId}>
                  {statement.documents.find((document) => document.id === item.documentId)
                    ?.number ?? 'Factura'}{' '}
                  · {formatBillingMoney(item.amount)}
                </li>
              ))}
            </ul>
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
          <Button
            size="lg"
            type="submit"
            form={formId}
            disabled={!suggested.length || mutation.busy}
            loading={mutation.busy}
          >
            Aplicar saldo a favor
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
