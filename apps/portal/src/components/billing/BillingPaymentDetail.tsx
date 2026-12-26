'use client';

import { useState, type RefObject } from 'react';
import {
  AccessPermissionKey,
  UnlinkAllocationCommandSchema,
  type BillingDocumentResponse,
  type BillingPaymentAllocationResponse,
  type BillingPaymentResponse,
} from '@iwana/shared';
import { Badge, Button, DescriptionItem, DescriptionList, OperationalSidePeek } from '@iwana/ui';
import { usePermissions } from '@/components/access-control/permissions-context';
import { formatBillingDate } from '@/components/crm/subscribers/billing-cycle-ui';
import { billingApi } from '@/lib/api-client';
import { BillingConfirmation } from './BillingConfirmation';
import {
  BillingEmailLog,
  BillingEmailSendResult,
  useBillingEmailSend,
  useClearEmailToast,
} from './BillingEmailLog';
import { billingPdfFilename, saveBillingPdf } from './billing-document-pdf';
import {
  ALLOCATION_UNLINK_REASONS,
  documentReference,
  formatBillingMoney,
  PAYMENT_METHODS,
  paymentReceiptLabel,
  WITHHOLDING_TAX_CODES,
  withholdingAmountOrNull,
} from './billing-copy';
import { BillingNotice, BillingTable, billingError, useStaleLock } from './billing-ui';

type DocumentRef = Pick<
  BillingDocumentResponse,
  'id' | 'status' | 'number' | 'externalNumber' | 'periodStart'
>;

/**
 * Por qué no se puede desasociar una aplicación vigente (spec MOD05↔MOD14 2026-11-13 R5, P3,
 * CA-7), o null si se puede. La API lo vuelve a verificar y su error se muestra si igual ocurre.
 */
export function unlinkBlockReason(
  payment: Pick<BillingPaymentResponse, 'status' | 'withholdings'>,
  allocation: Pick<BillingPaymentAllocationResponse, 'documentId' | 'reversedAt'>,
  document: Pick<BillingDocumentResponse, 'status'> | undefined,
): string | null {
  if (payment.status !== 'REGISTRADO' || allocation.reversedAt)
    return 'Esta aplicación ya no está vigente.';
  if (document?.status === 'ANULADO') return 'No se puede desasociar: la factura está anulada.';
  if (document?.status === 'IMPORTADO')
    return 'No se puede desasociar: es una factura histórica de UISP.';
  const withholding = (payment.withholdings ?? []).some(
    (line) => line.documentId === allocation.documentId && line.voidedAt == null,
  );
  if (withholding)
    return 'No se puede desasociar: este pago tiene una retención sobre la factura. Para corregirlo, anula el pago.';
  return null;
}

/** Descarga el PDF del recibo de un pago nativo (detalle y fila de la tabla de Pagos). */
export async function downloadPaymentReceipt(
  payment: Pick<BillingPaymentResponse, 'id' | 'receiptNumber'>,
): Promise<void> {
  const blob = await billingApi.receiptPdf(payment.id);
  saveBillingPdf(
    blob,
    billingPdfFilename(payment.receiptNumber ? `recibo-${payment.receiptNumber}` : null, 'recibo'),
  );
}

function allocationState(allocation: BillingPaymentAllocationResponse) {
  if (!allocation.reversedAt) return { label: 'Vigente', variant: 'success' as const, note: null };
  if (allocation.reversalReasonCode)
    return {
      label: 'Desasociada',
      variant: 'neutral' as const,
      note: ALLOCATION_UNLINK_REASONS[allocation.reversalReasonCode],
    };
  return {
    label: 'Revertida',
    variant: 'neutral' as const,
    note: 'Al anular el pago o la factura',
  };
}

/** Detalle de un pago de la ficha: facturas cubiertas, retenciones, saldo a favor y recibo. */
export function BillingPaymentDetail({
  payment,
  documents,
  subscriberId,
  returnFocusFallbackRef,
  onChanged,
  stale = false,
  onClose,
}: {
  payment: BillingPaymentResponse;
  /** Documentos del estado de cuenta: dan el número y el estado de cada documento cubierto. */
  documents: readonly DocumentRef[];
  subscriberId: string;
  /** Destino del foco al cerrar si la fila que abrió la capa ya no existe (§3.16, req. 4). */
  returnFocusFallbackRef?: RefObject<HTMLElement | null> | undefined;
  onChanged: () => void;
  /** El estado de cuenta se está releyendo: no se desasocia sobre datos viejos. */
  stale?: boolean;
  onClose: () => void;
}) {
  useClearEmailToast();
  const { hasPermission } = usePermissions();
  const canRegister = hasPermission(AccessPermissionKey.BILLING_PAYMENTS_REGISTER);
  const canReadPayments = hasPermission(AccessPermissionKey.BILLING_PAYMENTS_READ);
  // El registro de correos exige la lectura de documentos; los recibos, además, la de pagos.
  const canReadEmailLog =
    canReadPayments && hasPermission(AccessPermissionKey.BILLING_INVOICES_READ);
  const [unlinking, setUnlinking] = useState<BillingPaymentAllocationResponse>();
  const [downloading, setDownloading] = useState(false);
  const [receiptError, setReceiptError] = useState<string | null>(null);
  const email = useBillingEmailSend();
  const { lock, staleHint } = useStaleLock();
  const native = !payment.imported;
  const receipt = paymentReceiptLabel(payment);
  const withholdingTotal = withholdingAmountOrNull(payment.withholdingAmount);
  const allocations = payment.allocations ?? [];
  const withholdings = payment.withholdings ?? [];
  const documentFor = (id: string) => documents.find((document) => document.id === id);
  const documentLabel = (id: string) => {
    const document = documentFor(id);
    return document ? documentReference(document) : 'Factura';
  };

  async function downloadReceipt() {
    if (downloading) return;
    setDownloading(true);
    setReceiptError(null);
    try {
      await downloadPaymentReceipt(payment);
    } catch (cause) {
      setReceiptError(billingError(cause));
    } finally {
      setDownloading(false);
    }
  }

  return (
    <>
      <OperationalSidePeek
        open
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
        {...(returnFocusFallbackRef ? { returnFocusFallbackRef } : {})}
        eyebrow="Pago"
        title={native ? `Recibo ${receipt}` : 'Pago importado'}
      >
        <div className="space-y-4">
          {native ? null : (
            <BillingNotice
              variant="primary"
              title="Pago traído de otro sistema"
              description={`Se identifica por su referencia de origen${payment.externalId ? ` (${payment.externalId})` : ''} y no tiene recibo de iWana.`}
            />
          )}
          {payment.status === 'ANULADO' ? (
            <BillingNotice
              variant="warning"
              title="Pago anulado"
              description="Sus aplicaciones y retenciones se revirtieron."
            />
          ) : null}
          <DescriptionList columns={1}>
            <DescriptionItem label="Recibo" numeric>
              {receipt}
            </DescriptionItem>
            <DescriptionItem label="Fecha de pago" numeric>
              {formatBillingDate(payment.paidAt)}
            </DescriptionItem>
            <DescriptionItem label="Método">{PAYMENT_METHODS[payment.method]}</DescriptionItem>
            <DescriptionItem label="Referencia">{payment.reference ?? '—'}</DescriptionItem>
            <DescriptionItem label="Monto recibido" numeric>
              {formatBillingMoney(payment.amount)}
            </DescriptionItem>
            {withholdingTotal ? (
              <DescriptionItem label="Retenciones" numeric>
                {formatBillingMoney(withholdingTotal)}
              </DescriptionItem>
            ) : null}
            <DescriptionItem label="Aplicado a facturas" numeric>
              {payment.allocatedAmount == null ? '—' : formatBillingMoney(payment.allocatedAmount)}
            </DescriptionItem>
            <DescriptionItem label="Saldo a favor" numeric>
              {payment.unallocatedAmount == null
                ? '—'
                : formatBillingMoney(payment.unallocatedAmount)}
            </DescriptionItem>
          </DescriptionList>
          {native && (canReadPayments || canRegister) ? (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-2">
                {canReadPayments ? (
                  <Button
                    size="lg"
                    type="button"
                    variant="secondary"
                    loading={downloading}
                    disabled={downloading}
                    onClick={() => void downloadReceipt()}
                  >
                    Descargar recibo
                  </Button>
                ) : null}
                {canRegister && payment.status === 'REGISTRADO' ? (
                  <Button
                    size="lg"
                    type="button"
                    variant="secondary"
                    loading={email.busy !== null}
                    disabled={email.busy !== null}
                    onClick={() =>
                      void email.send(payment.id, () => billingApi.sendReceiptEmail(payment.id))
                    }
                  >
                    Enviar recibo
                  </Button>
                ) : null}
              </div>
              {receiptError ? <BillingNotice variant="error" title={receiptError} /> : null}
              <BillingEmailSendResult outcome={email.outcome} />
            </div>
          ) : null}
          <section className="space-y-2" aria-label="Facturas cubiertas">
            <h3 className="text-sm font-semibold text-iwana-primary dark:text-white/90">
              Facturas cubiertas
            </h3>
            {stale ? staleHint : null}
            {allocations.length ? (
              <BillingTable
                paginate
                label="Facturas cubiertas por el pago"
                columns={['Factura', 'Valor aplicado', 'Estado', 'Acciones']}
                rows={allocations.map((allocation) => {
                  const state = allocationState(allocation);
                  const blocked = unlinkBlockReason(
                    payment,
                    allocation,
                    documentFor(allocation.documentId),
                  );
                  const vigente = !allocation.reversedAt && payment.status === 'REGISTRADO';
                  const noteId = `desasociar-${allocation.id}`;
                  return {
                    id: allocation.id,
                    cells: [
                      documentLabel(allocation.documentId),
                      formatBillingMoney(allocation.amount),
                      <div className="space-y-0.5">
                        <Badge variant={state.variant}>{state.label}</Badge>
                        {state.note ? (
                          <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                            {state.note}
                          </p>
                        ) : null}
                      </div>,
                      canRegister && vigente ? (
                        <div className="max-w-xs space-y-1">
                          <Button
                            size="lg"
                            type="button"
                            variant="ghost"
                            disabled={blocked !== null}
                            aria-label={`Desasociar de la factura ${documentLabel(allocation.documentId)}`}
                            {...(blocked ? { 'aria-describedby': noteId } : {})}
                            {...lock(stale, () => setUnlinking(allocation))}
                          >
                            Desasociar
                          </Button>
                          {blocked ? (
                            <p
                              id={noteId}
                              className="whitespace-normal text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400"
                            >
                              {blocked}
                            </p>
                          ) : null}
                        </div>
                      ) : (
                        '—'
                      ),
                    ],
                  };
                })}
              />
            ) : (
              <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                Este pago no está aplicado a ninguna factura.
              </p>
            )}
          </section>
          {withholdings.length ? (
            <section className="space-y-2" aria-label="Retenciones del pago">
              <h3 className="text-sm font-semibold text-iwana-primary dark:text-white/90">
                Retenciones
              </h3>
              <BillingTable
                paginate
                label="Retenciones del pago"
                columns={['Tipo', 'Factura', 'Valor', 'Estado']}
                rows={withholdings.map((line) => ({
                  id: line.id,
                  cells: [
                    WITHHOLDING_TAX_CODES[line.taxCode],
                    documentLabel(line.documentId),
                    formatBillingMoney(line.amount),
                    <Badge variant={line.voidedAt ? 'neutral' : 'success'}>
                      {line.voidedAt ? 'Anulada' : 'Vigente'}
                    </Badge>,
                  ],
                }))}
              />
            </section>
          ) : null}
          {native && canReadEmailLog ? (
            <BillingEmailLog
              subscriberId={subscriberId}
              target={{ kind: 'RECIBO', paymentId: payment.id }}
              revision={email.sent}
            />
          ) : null}
        </div>
      </OperationalSidePeek>
      {unlinking ? (
        <BillingConfirmation
          key={unlinking.id}
          title={`Desasociar de la factura ${documentLabel(unlinking.documentId)}`}
          description={`El valor de ${formatBillingMoney(unlinking.amount)} vuelve al saldo a favor del pago y la factura queda con ese saldo pendiente. Puedes aplicarlo de nuevo con «Aplicar saldo a favor».`}
          confirm="Desasociar"
          reasons={ALLOCATION_UNLINK_REASONS}
          reasonLabel="Motivo"
          withNote={false}
          onClose={() => setUnlinking(undefined)}
          onConfirm={async (_key, reasonCode) => {
            await billingApi.unlinkAllocation(
              payment.id,
              unlinking.id,
              UnlinkAllocationCommandSchema.parse({ reasonCode }),
            );
            onChanged();
          }}
        />
      ) : null}
    </>
  );
}
