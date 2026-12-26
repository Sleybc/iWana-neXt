'use client';

import { useCallback, useRef, useState, type RefObject } from 'react';
import {
  AccessPermissionKey,
  VoidCourtesyCommandSchema,
  VoidDocumentCommandSchema,
  type BillingCourtesyResponse,
  type BillingDocumentResponse,
} from '@iwana/shared';
import {
  Badge,
  Button,
  Checkbox,
  DescriptionItem,
  DescriptionList,
  InfoHint,
  OperationalSidePeek,
} from '@iwana/ui';
import { Ban, Download, Eye, Gift, Info, Mail, Send } from 'lucide-react';
import { usePermissions } from '@/components/access-control/permissions-context';
import { DOCUMENT_RESTRICTED_LABEL } from '@/components/crm/subscribers/subscriber-document-access';
import {
  formatBillingDate,
  formatBillingShortDate,
} from '@/components/crm/subscribers/billing-cycle-ui';
import { billingApi } from '@/lib/api-client';
import { BillingConfirmation } from './BillingConfirmation';
import { BillingCourtesyDialog } from './BillingCourtesyDialog';
import {
  BillingEmailLog,
  BillingEmailSendResult,
  BillingRowEmailResult,
  useBillingEmailSend,
  useClearEmailToast,
} from './BillingEmailLog';
import { BillingInstallationBreakdown } from './BillingInstallationBreakdown';
import { downloadBillingDocumentPdf } from './billing-document-pdf';
import {
  additionalNotice,
  BLOCKING_REASONS,
  canReceiveCourtesy,
  documentCourtesyAmount,
  COURTESY_APPLICATIONS,
  COURTESY_REASONS,
  COURTESY_STATUSES,
  COURTESY_VOID_REASONS,
  DOCUMENT_LINE_KINDS,
  documentLineVat,
  DOCUMENT_STATES,
  DOCUMENT_VOID_REASONS,
  formatBillingMoney,
  PAYMENT_STATES,
  PROTECTED_LABEL,
  PROTECTED_NOTICE,
  documentCoveredRange,
  documentIssueDate,
  documentReference,
  documentIssueShortDate,
  documentShortNumber,
  documentStatusBadges,
} from './billing-copy';
import { BillingRowCell, BillingRowMenu, type BillingRowAction } from './billing-row-actions';
import {
  BillingNotice,
  BillingLoadState,
  BillingTable,
  billingError,
  useBillingLoad,
  revealNotice,
  BillingClientName,
  rowTargets,
  useFocusRescue,
  useStaleLock,
} from './billing-ui';

const SELECT_COLUMN = 'Seleccionar';

export function BillingDocumentTable({
  documents,
  onChanged,
  selection,
  onSelectionChange,
  subscriberId,
  returnFocusFallbackRef,
  stale = false,
}: {
  documents: BillingDocumentResponse[];
  onChanged: () => void;
  selection?: ReadonlySet<string>;
  onSelectionChange?: (documentId: string, selected: boolean) => void;
  /**
   * Ficha del suscriptor (Facturación → Facturas): habilita «Enviar por correo» y el registro de
   * envíos del detalle (spec MOD05↔MOD14 2026-11-13 D5).
   */
  subscriberId?: string;
  /** Destino del foco al cerrar si la fila que abrió la capa ya no existe (§3.16, req. 4). */
  returnFocusFallbackRef?: RefObject<HTMLElement | null> | undefined;
  /** La lista se está releyendo: no se cambia nada sobre filas que pueden ser viejas. */
  stale?: boolean;
}) {
  const { hasPermission } = usePermissions();
  const canManage = hasPermission(AccessPermissionKey.BILLING_INVOICES_MANAGE);
  const canCourtesy = hasPermission(AccessPermissionKey.BILLING_COURTESIES_MANAGE);
  const [detail, setDetail] = useState<string | null>(null);
  const [courtesyFor, setCourtesyFor] = useState<string | null>(null);
  const [action, setAction] = useState<{
    kind: 'issue' | 'void';
    document: BillingDocumentResponse;
  }>();
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);
  const email = useBillingEmailSend();
  const tableRef = useRef<HTMLDivElement | null>(null);
  const armRescue = useFocusRescue(documents);
  /** Al releer tras cambiar una factura, el foco perdido vuelve a su fila. */
  function rescueRow(id: string) {
    const row = documents.find((document) => document.id === id);
    if (!row) return;
    const reference = documentReference(row);
    armRescue(() =>
      rowTargets(
        tableRef.current,
        `Ver detalle de la factura ${reference}`,
        `Más acciones de la factura ${reference}`,
      ),
    );
  }
  // La columna de casillas solo aparece si en la página hay algún borrador que se pueda emitir:
  // en la ficha, con facturas ya emitidas, era una columna de casillas deshabilitadas.
  const showSelection =
    Boolean(selection) &&
    documents.some((document) => document.status === 'BORRADOR' && !document.blockingReason);
  const canSend = Boolean(subscriberId) && canManage;
  // D11: el registro se ve con la lectura de documentos; enviar exige la gestión.
  const canReadEmailLog =
    Boolean(subscriberId) && hasPermission(AccessPermissionKey.BILLING_INVOICES_READ);

  async function download(document: BillingDocumentResponse) {
    if (downloading) return;
    setPdfError(null);
    setDownloading(document.id);
    try {
      await downloadBillingDocumentPdf(document);
    } catch (error) {
      setPdfError(billingError(error));
    } finally {
      setDownloading(null);
    }
  }

  /** Acciones de la factura, en el orden del menú móvil, con sus condiciones y permisos. */
  function documentActions(
    document: BillingDocumentResponse,
    blocking: string | null,
  ): BillingRowAction[] {
    const reference = documentReference(document);
    const actions: BillingRowAction[] = [
      {
        text: 'Ver detalle',
        label: `Ver detalle de la factura ${reference}`,
        icon: Eye,
        run: () => setDetail(document.id),
      },
    ];
    if (canManage && document.status === 'BORRADOR')
      actions.push({
        text: 'Emitir',
        label: 'Emitir',
        icon: Send,
        run: () => setAction({ kind: 'issue', document }),
        locked: stale,
        primary: {
          blockedReason: blocking,
          hintLabel: `Por qué no se puede emitir la factura ${reference}`,
        },
      });
    if (document.status === 'EMITIDO' || document.status === 'IMPORTADO')
      actions.push({
        text: 'Descargar PDF',
        label: `Descargar PDF de la factura ${reference}`,
        icon: Download,
        busy: downloading === document.id,
        disabled: downloading !== null,
        run: () => void download(document),
      });
    if (canSend && document.status === 'EMITIDO')
      actions.push({
        text: 'Enviar por correo',
        label: `Enviar por correo la factura ${reference}`,
        icon: Mail,
        busy: email.busy === document.id,
        disabled: email.busy !== null,
        run: () => void email.send(document.id, () => billingApi.sendDocumentEmail(document.id)),
      });
    if (canCourtesy && canReceiveCourtesy(document))
      actions.push({
        text: 'Otorgar cortesía',
        label: `Otorgar cortesía en la factura ${reference}`,
        icon: Gift,
        run: () => setCourtesyFor(document.id),
        locked: stale,
      });
    if (canManage && document.status === 'EMITIDO')
      actions.push({
        text: 'Anular factura',
        label: `Anular la factura ${reference}`,
        icon: Ban,
        danger: true,
        run: () => setAction({ kind: 'void', document }),
        locked: stale,
      });
    return actions;
  }

  return (
    <>
      {pdfError ? (
        <div ref={revealNotice}>
          <BillingNotice variant="error" title={pdfError} />
        </div>
      ) : null}
      <BillingRowEmailResult outcome={email.outcome} />
      <div
        ref={tableRef}
        tabIndex={-1}
        role="group"
        aria-label="Listado de facturas"
        className="space-y-4 rounded-2xl focus:outline-none focus-visible:ring-2 focus-visible:ring-iwana-primary dark:focus-visible:ring-iwana-primary-300"
      >
        <BillingTable
          label="Facturas"
          columns={[
            ...(showSelection ? [SELECT_COLUMN] : []),
            'Número',
            ...(subscriberId ? [] : ['Cliente']),
            'Emisión',
            'Vence',
            'Total',
            'Saldo',
            'Estado',
            'Acciones',
          ]}
          srOnlyColumns={[SELECT_COLUMN]}
          alignEnd={['Total', 'Saldo']}
          cards={{
            label: 'Facturas',
            title: 'Número',
            ...(subscriberId ? {} : { subtitle: 'Cliente' }),
            meta: ['Estado'],
            actions: 'Acciones',
            ...(showSelection ? { select: SELECT_COLUMN } : {}),
          }}
          rows={documents.map((document) => {
            const shortNumber = documentShortNumber(document);
            const officialNumber = documentReference(document);
            const blocking = document.blockingReason
              ? BLOCKING_REASONS[document.blockingReason]
              : null;
            const canIssue = document.status === 'BORRADOR' && !blocking;
            const actions = documentActions(document, blocking);
            return {
              id: document.id,
              cells: [
                ...(showSelection && selection
                  ? [
                      <Checkbox
                        aria-label={`Seleccionar factura ${documentReference(document)}`}
                        checked={selection.has(document.id)}
                        disabled={
                          !canIssue || (!selection.has(document.id) && selection.size >= 100)
                        }
                        onChange={(event) => onSelectionChange?.(document.id, event.target.checked)}
                      />,
                    ]
                  : []),
                shortNumber && shortNumber === officialNumber ? (
                  <span className="font-mono max-md:break-all max-md:whitespace-normal">
                    {shortNumber}
                  </span>
                ) : shortNumber ? (
                  <InfoHint
                    label={`Consultar número oficial de factura ${officialNumber}`}
                    trigger={
                      // En la tarjeta móvil el número no se recorta: baja de línea si no cabe.
                      <Button
                        type="button"
                        variant="ghost"
                        size="lg"
                        className="@max-[64rem]/billing-table:px-1 max-md:h-auto max-md:min-h-11 max-md:max-w-full max-md:flex-wrap max-md:justify-start max-md:gap-x-1 max-md:gap-y-0 max-md:px-1 max-md:whitespace-normal"
                      >
                        <span className="font-mono max-md:min-w-0 max-md:break-all max-md:text-left">
                          {shortNumber}
                        </span>
                        <Info aria-hidden="true" />
                      </Button>
                    }
                  >
                    <p className="font-semibold">Número oficial de factura</p>
                    <p className="font-mono">{officialNumber}</p>
                  </InfoHint>
                ) : (
                  <span className="text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    Sin número
                  </span>
                ),
                ...(subscriberId
                  ? []
                  : [
                      <BillingClientName
                        name={
                          document.buyerProtected
                            ? PROTECTED_LABEL
                            : (document.buyerSnapshot?.displayName ?? 'No disponible')
                        }
                      />,
                    ]),
                <span className="whitespace-nowrap">{documentIssueShortDate(document)}</span>,
                <span className="whitespace-nowrap">
                  {formatBillingShortDate(document.dueDate)}
                </span>,
                <DocumentTotalCell document={document} />,
                document.pendingAmount == null ? '—' : formatBillingMoney(document.pendingAmount),
                <div className="flex flex-wrap items-center gap-1">
                  {documentStatusBadges(document).map((badge) => (
                    <Badge key={badge.label} variant={badge.variant}>
                      {badge.label}
                    </Badge>
                  ))}
                  {blocking ? (
                    <Badge
                      variant="warning"
                      className="h-auto max-w-40 whitespace-normal max-md:max-w-none"
                    >
                      {blocking}
                    </Badge>
                  ) : null}
                </div>,
                <BillingRowCell
                  fit={subscriberId ? 'subscriberDocuments' : 'documents'}
                  moreLabel={`Más acciones de la factura ${documentReference(document)}`}
                  actions={actions}
                />,
              ],
              cardActions: (
                <BillingRowMenu
                  moreLabel={`Más acciones de la factura ${officialNumber}`}
                  actions={actions}
                />
              ),
            };
          })}
        />
      </div>
      {detail ? (
        <BillingDocumentDetail
          id={detail}
          returnFocusFallbackRef={returnFocusFallbackRef}
          canCourtesy={canCourtesy}
          canSend={canSend}
          canReadEmailLog={canReadEmailLog}
          emailRevision={email.sent}
          onChanged={onChanged}
          onClose={() => setDetail(null)}
        />
      ) : null}
      {courtesyFor ? (
        <BillingCourtesyDialog
          documentId={courtesyFor}
          onClose={() => setCourtesyFor(null)}
          onSaved={() => {
            setCourtesyFor(null);
            rescueRow(courtesyFor);
            onChanged();
          }}
        />
      ) : null}
      {action ? (
        <BillingConfirmation
          key={`${action.kind}-${action.document.id}`}
          title={
            action.kind === 'issue'
              ? 'Emitir factura'
              : `Anular factura ${action.document.number ?? ''}`
          }
          description={
            action.kind === 'issue'
              ? `Se asignará un número consecutivo definitivo a la factura de ${formatBillingMoney(action.document.total)}.`
              : 'El número consecutivo quedará en el historial contable. Cualquier pago aplicado volverá al saldo a favor del cliente.'
          }
          confirm={action.kind === 'issue' ? 'Confirmar emisión' : 'Confirmar anulación'}
          {...(action.kind === 'void' ? { reasons: DOCUMENT_VOID_REASONS } : {})}
          onClose={() => setAction(undefined)}
          onConfirm={async (key, reasonCode, note) => {
            if (action.kind === 'issue')
              await billingApi.issue({ documentIds: [action.document.id] }, key);
            else
              await billingApi.voidDocument(
                action.document.id,
                VoidDocumentCommandSchema.parse({ reasonCode, ...(note ? { note } : {}) }),
                key,
              );
            rescueRow(action.document.id);
            onChanged();
          }}
        />
      ) : null}
    </>
  );
}

function BillingDocumentDetail({
  id,
  returnFocusFallbackRef,
  canCourtesy,
  canSend,
  canReadEmailLog,
  emailRevision,
  onChanged,
  onClose,
}: {
  id: string;
  /** Destino del foco al cerrar si la fila que abrió la capa ya no existe (§3.16, req. 4). */
  returnFocusFallbackRef?: RefObject<HTMLElement | null> | undefined;
  canCourtesy: boolean;
  /** Solo en la ficha: envío por correo y registro de envíos del documento. */
  canSend: boolean;
  /** Solo en la ficha y con lectura de documentos: registro de envíos del documento. */
  canReadEmailLog: boolean;
  emailRevision: number;
  onChanged: () => void;
  onClose: () => void;
}) {
  useClearEmailToast();
  // Sin `crm.subscribers.document.read` la API entrega el documento del adquirente enmascarado.
  const documentRestricted = !usePermissions().hasPermission(
    AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_READ,
  );
  const { lock, staleHint } = useStaleLock();
  const load = useCallback(() => billingApi.document(id), [id]);
  const { data, error, loading, reload, refreshing } = useBillingLoad(load);
  const [granting, setGranting] = useState(false);
  const [voiding, setVoiding] = useState<BillingCourtesyResponse>();
  const email = useBillingEmailSend();
  // Otorgar o anular puede quitar el botón usado: el foco queda en el historial de cortesías.
  const armRescue = useFocusRescue(data);
  const courtesiesRef = useRef<HTMLHeadingElement | null>(null);
  const buyer = data?.buyerProtected ? null : data?.buyerSnapshot;
  function changed() {
    armRescue(() => (courtesiesRef.current ? [courtesiesRef.current] : []));
    reload();
    onChanged();
  }
  return (
    <>
      <OperationalSidePeek
        open
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
        {...(returnFocusFallbackRef ? { returnFocusFallbackRef } : {})}
        title={data?.number ?? 'Factura'}
      >
        <BillingLoadState loading={loading} error={error} onRetry={reload} />
        {data ? (
          <div className="space-y-4">
            {refreshing ? staleHint : null}
            {data.buyerProtected ? (
              <BillingNotice
                variant="primary"
                title={PROTECTED_LABEL}
                description={PROTECTED_NOTICE}
              />
            ) : null}
            {data.unbilledAdditionalCount > 0 ? (
              <BillingNotice
                variant="primary"
                title={additionalNotice(data.unbilledAdditionalCount)}
              />
            ) : null}
            <DescriptionList columns={1}>
              <DescriptionItem label="Cliente">
                {data.buyerProtected ? PROTECTED_LABEL : (buyer?.displayName ?? 'No disponible')}
              </DescriptionItem>
              {buyer?.documentNumber ? (
                <DescriptionItem label="Identificación">
                  {documentRestricted ? DOCUMENT_RESTRICTED_LABEL : buyer.documentNumber}
                </DescriptionItem>
              ) : null}
              {buyer?.address ? (
                <DescriptionItem label="Dirección">{buyer.address}</DescriptionItem>
              ) : null}
              <DescriptionItem label="Fecha de emisión">{documentIssueDate(data)}</DescriptionItem>
              <DescriptionItem label="Periodo cubierto">
                {documentCoveredRange(data)}
              </DescriptionItem>
              <DescriptionItem label="Total" numeric>
                {formatBillingMoney(data.total)}
              </DescriptionItem>
              {data.courtesyAmount && Number(data.courtesyAmount) > 0 ? (
                <DescriptionItem label="Cortesías aplicadas" numeric>
                  −{formatBillingMoney(data.courtesyAmount)}
                </DescriptionItem>
              ) : null}
              {data.pendingAmount != null ? (
                <DescriptionItem label="Saldo pendiente" numeric>
                  {formatBillingMoney(data.pendingAmount)}
                </DescriptionItem>
              ) : null}
            </DescriptionList>
            {canCourtesy && canReceiveCourtesy(data) ? (
              <Button
                size="lg"
                type="button"
                variant="secondary"
                {...lock(refreshing, () => setGranting(true))}
              >
                Otorgar cortesía
              </Button>
            ) : null}
            {canSend && data.status === 'EMITIDO' ? (
              <div className="space-y-2">
                <Button
                  size="lg"
                  type="button"
                  variant="secondary"
                  disabled={email.busy !== null}
                  loading={email.busy === data.id}
                  onClick={() =>
                    void email.send(data.id, () => billingApi.sendDocumentEmail(data.id))
                  }
                >
                  Enviar por correo
                </Button>
                <BillingEmailSendResult outcome={email.outcome} />
              </div>
            ) : null}
            {data.lines?.length ? (
              <BillingTable
                paginate
                label="Conceptos de la factura"
                columns={['Tipo', 'Concepto', 'IVA', 'Total']}
                rows={data.lines.map((line) => ({
                  id: line.id,
                  cells: [
                    DOCUMENT_LINE_KINDS[line.kind],
                    line.description,
                    documentLineVat(line),
                    formatBillingMoney(line.total),
                  ],
                }))}
              />
            ) : null}
            {data.installationBreakdown ? (
              <BillingInstallationBreakdown breakdown={data.installationBreakdown} />
            ) : null}
            {data.courtesies?.length ? (
              <section aria-labelledby={`courtesies-${data.id}`} className="space-y-2">
                <h3
                  ref={courtesiesRef}
                  id={`courtesies-${data.id}`}
                  tabIndex={-1}
                  className="text-sm font-semibold"
                >
                  Cortesías
                </h3>
                <BillingTable
                  paginate
                  label="Cortesías de la factura"
                  columns={['Fecha', 'Motivo', 'Valor', 'Estado', 'Acciones']}
                  rows={data.courtesies.map((courtesy) => {
                    const status = COURTESY_STATUSES[courtesy.status];
                    return {
                      id: courtesy.id,
                      cells: [
                        formatBillingDate(courtesy.createdAt),
                        <div className="space-y-0.5">
                          <p>{COURTESY_REASONS[courtesy.reasonCode]}</p>
                          <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                            {COURTESY_APPLICATIONS[courtesy.application]}
                          </p>
                          {courtesy.note ? (
                            <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                              {courtesy.note}
                            </p>
                          ) : null}
                        </div>,
                        `−${formatBillingMoney(courtesy.amount)}`,
                        <div className="space-y-0.5">
                          <Badge variant={status.variant}>{status.label}</Badge>
                          {courtesy.voidReasonCode ? (
                            <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                              {COURTESY_VOID_REASONS[courtesy.voidReasonCode]}
                            </p>
                          ) : null}
                        </div>,
                        canCourtesy && courtesyVoidable(courtesy, data) ? (
                          <Button
                            size="lg"
                            type="button"
                            variant="ghost"
                            {...lock(refreshing, () => setVoiding(courtesy))}
                          >
                            Anular cortesía
                          </Button>
                        ) : (
                          '—'
                        ),
                      ],
                    };
                  })}
                />
              </section>
            ) : null}
            {canReadEmailLog && (data.status === 'EMITIDO' || data.status === 'ANULADO') ? (
              <BillingEmailLog
                subscriberId={data.subscriberId}
                target={{ kind: 'FACTURA', documentId: data.id }}
                revision={emailRevision + email.sent}
              />
            ) : null}
          </div>
        ) : null}
      </OperationalSidePeek>
      {granting && data ? (
        <BillingCourtesyDialog
          documentId={data.id}
          onClose={() => setGranting(false)}
          onSaved={() => {
            setGranting(false);
            changed();
          }}
        />
      ) : null}
      {voiding ? (
        <BillingConfirmation
          key={voiding.id}
          title="Anular cortesía"
          description={`El valor de ${formatBillingMoney(voiding.amount)} vuelve al saldo de la factura.`}
          confirm="Confirmar anulación"
          reasons={COURTESY_VOID_REASONS}
          onClose={() => setVoiding(undefined)}
          onConfirm={async (key, reasonCode, note) => {
            await billingApi.voidCourtesy(
              voiding.id,
              VoidCourtesyCommandSchema.parse({
                reasonCode,
                ...(note.trim() ? { note: note.trim() } : {}),
              }),
              key,
            );
            changed();
          }}
        />
      ) : null}
    </>
  );
}

/** La línea de cortesía de un borrador ya emitido no se anula (R5); el ajuste sí. */
function courtesyVoidable(
  courtesy: BillingCourtesyResponse,
  document: BillingDocumentResponse,
): boolean {
  if (courtesy.status !== 'ACTIVA' || document.status === 'ANULADO') return false;
  return courtesy.application === 'AJUSTE_SOBRE_EMITIDO' || document.status === 'BORRADOR';
}

/** Total del documento y, si la tiene, la cortesía activa que ya bajó su saldo. */
export function DocumentTotalCell({
  document,
}: {
  document: { total: string; courtesyAmount?: string | undefined };
}) {
  const courtesy = documentCourtesyAmount(document);
  if (!courtesy) return <>{formatBillingMoney(document.total)}</>;
  return (
    <div className="space-y-0.5">
      <p>{formatBillingMoney(document.total)}</p>
      <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
        Cortesía −{formatBillingMoney(courtesy)}
      </p>
    </div>
  );
}
