'use client';

import { PurchaseRequestStatus } from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Card,
  CardContent,
  DescriptionItem,
  DescriptionList,
  EmptyState,
  Textarea,
} from '@iwana/ui';
import type { PurchaseRequestDetailRecord } from '@/lib/api-client';
import {
  formatInventoryCurrency,
  getApprovalLevelLabel,
  getPurchaseRequestStatusLabel,
  getPurchaseRequestTypeLabel,
} from './inventory-labels';
import { PurchaseSectionHeader } from './PurchaseCreateParts';
import { QuoteComparisonPanel } from './QuoteComparisonPanel';

const SELF_BLOCK_REASONS = {
  requested: 'No puedes aprobar una solicitud que creaste tú mismo: debe hacerlo otra persona.',
  edited: 'No puedes aprobar una solicitud que editaste por última vez: debe hacerlo otra persona.',
};

interface ApprovalDecisionPanelProps {
  detail: PurchaseRequestDetailRecord;
  exceptionReason: string;
  onExceptionReasonChange: (value: string) => void;
  approvalNotes: string;
  onApprovalNotesChange: (value: string) => void;
  approveError?: string | null;
  canApproveNow: boolean;
  /** La persona conectada solicitó o editó la compra: se explica en vez de ofrecer la acción. */
  selfBlock?: keyof typeof SELF_BLOCK_REASONS | null;
  supplierLabels?: Record<string, string>;
}

function isTerminalStatus(status: PurchaseRequestStatus): boolean {
  return [
    PurchaseRequestStatus.APPROVED,
    PurchaseRequestStatus.REJECTED,
    PurchaseRequestStatus.CANCELLED,
    PurchaseRequestStatus.CONVERTED_TO_PO,
  ].includes(status);
}

export function ApprovalDecisionPanel({
  detail,
  exceptionReason,
  onExceptionReasonChange,
  approvalNotes,
  onApprovalNotesChange,
  approveError,
  canApproveNow,
  selfBlock = null,
  supplierLabels,
}: ApprovalDecisionPanelProps) {
  const { request, approvalPolicy, quotes, estimatedAmount } = detail;
  const terminal = isTerminalStatus(request.status);

  return (
    <div className="space-y-4">
      <PurchaseSectionHeader eyebrow="Aprobación" title="Autorizar solicitud" />

      {approveError ? (
        <Alert variant="error">
          <AlertTitle>No se pudo aprobar</AlertTitle>
          <AlertDescription>{approveError}</AlertDescription>
        </Alert>
      ) : null}

      {terminal ? (
        <Card variant="soft">
          <CardContent className="space-y-3">
            <p className="text-sm font-medium text-iwana-primary dark:text-white/90">
              {getPurchaseRequestStatusLabel(request.status)}
            </p>
            {request.approvedByUserId ? (
              <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                Autorizada.
              </p>
            ) : null}
            {request.exceptionReason ? (
              <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                Excepción: {request.exceptionReason}
              </p>
            ) : null}
            {request.resolutionReason ? (
              <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                Motivo: {request.resolutionReason}
              </p>
            ) : null}
            <div className="@container">
              <DescriptionList>
                <DescriptionItem label="Monto estimado (con envío)" numeric>
                  {formatInventoryCurrency(estimatedAmount)}
                </DescriptionItem>
                <DescriptionItem label="Quién debe autorizar">
                  {getApprovalLevelLabel(approvalPolicy.approvalLevel)}
                </DescriptionItem>
              </DescriptionList>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {!terminal && selfBlock ? (
        <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
          {SELF_BLOCK_REASONS[selfBlock]}
        </p>
      ) : null}

      {!terminal && !selfBlock && !canApproveNow ? (
        <EmptyState
          variant="block"
          title="Aún no puedes aprobar"
          message={
            approvalPolicy.blockingReason ??
            'Completa los requisitos pendientes (por ejemplo, registrar una cotización) y vuelve a esta pestaña.'
          }
        />
      ) : null}

      {!terminal && canApproveNow ? (
        <>
          <Card variant="soft">
            <CardContent className="@container">
              <DescriptionList>
                <DescriptionItem label="Tipo">
                  {getPurchaseRequestTypeLabel(request.requestType)}
                </DescriptionItem>
                <DescriptionItem label="Monto estimado (con envío)" numeric>
                  {formatInventoryCurrency(estimatedAmount)}
                </DescriptionItem>
                <DescriptionItem label="Quién debe autorizar">
                  {getApprovalLevelLabel(approvalPolicy.approvalLevel)}
                </DescriptionItem>
                <DescriptionItem label="Estado de autorización">
                  {approvalPolicy.canApprove
                    ? 'Lista para autorizar'
                    : (approvalPolicy.blockingReason ?? 'Pendiente de requisitos')}
                </DescriptionItem>
              </DescriptionList>
            </CardContent>
          </Card>

          {approvalPolicy.requiresException ? (
            <Textarea
              label="Motivo de excepción"
              rows={3}
              placeholder="Explica por qué apruebas fuera de la regla habitual"
              value={exceptionReason}
              onChange={(e) => onExceptionReasonChange(e.target.value)}
            />
          ) : null}

          <Textarea
            label="Notas de aprobación"
            rows={2}
            placeholder="Opcional: contexto de la autorización"
            value={approvalNotes}
            onChange={(e) => onApprovalNotesChange(e.target.value)}
          />

          <section className="space-y-2">
            <h3 className="text-sm font-medium text-iwana-primary dark:text-white/90">
              Cotizaciones de referencia
            </h3>
            <QuoteComparisonPanel quotes={quotes} {...(supplierLabels ? { supplierLabels } : {})} />
          </section>
        </>
      ) : null}

      {terminal && quotes.length > 0 ? (
        <section className="space-y-2">
          <h3 className="text-sm font-medium text-iwana-primary dark:text-white/90">
            Cotizaciones registradas
          </h3>
          <QuoteComparisonPanel quotes={quotes} {...(supplierLabels ? { supplierLabels } : {})} />
        </section>
      ) : null}
    </div>
  );
}
