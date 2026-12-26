'use client';

import { useCallback, useRef, useState } from 'react';
import {
  AccessPermissionKey,
  VoidPaymentCommandSchema,
  type BillingPaymentResponse,
} from '@iwana/shared';
import Link from 'next/link';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  ListToolbar,
  TablePageSizeSelect,
  PageHeader,
} from '@iwana/ui';
import { Ban, Download, Eye, Mail } from 'lucide-react';
import { usePermissions } from '@/components/access-control/permissions-context';
import {
  formatBillingDate,
  formatBillingShortDate,
} from '@/components/crm/subscribers/billing-cycle-ui';
import { billingApi } from '@/lib/api-client';
import { BillingConfirmation } from './BillingConfirmation';
import { BillingRowEmailResult, useBillingEmailSend } from './BillingEmailLog';
import { downloadPaymentReceipt } from './BillingPaymentDetail';
import { BillingRowCell, BillingRowMenu, type BillingRowAction } from './billing-row-actions';
import { FilterSelect } from './BillingDocumentsClient';
import { BillingPaymentDialog } from './BillingPaymentDialog';
import { BillingSubscriberPicker } from './BillingSubscriberPicker';
import {
  formatBillingMoney,
  PAYMENT_METHODS,
  PAYMENT_VOID_REASONS,
  paymentReceiptLabel,
  PROTECTED_LABEL,
  PROTECTED_NOTICE,
  WITHHOLDING_TAX_CODES,
  withholdingAmountOrNull,
} from './billing-copy';
import {
  BillingNotice,
  BillingLoadState,
  BillingPager,
  BillingTable,
  billingError,
  billingPage,
  useBillingLoad,
  useBillingUrl,
  revealNotice,
  BillingClientName,
  rowTargets,
  useFocusRescue,
} from './billing-ui';

const RESOURCE = { singular: 'pago', plural: 'pagos' };
const EMPTY_FILTERS = { subscriberId: '', method: '', status: '', from: '', to: '', page: '' };
const PAYMENT_STATUS_LABELS: Record<BillingPaymentResponse['status'], string> = {
  REGISTRADO: 'Registrado',
  ANULADO: 'Anulado',
};
const LIMIT_OPTIONS = [10, 20, 50] as const;

export function BillingPaymentsClient() {
  const { hasPermission } = usePermissions();
  const canRegister = hasPermission(AccessPermissionKey.BILLING_PAYMENTS_REGISTER);
  const [register, setRegister] = useState(false);
  const { params, update } = useBillingUrl();
  const page = billingPage(params.get('page'));
  const requestedLimit = Number(params.get('pageSize'));
  const limit = LIMIT_OPTIONS.find((value) => value === requestedLimit) ?? 20;
  // Filtros en la URL (como en Facturas): sobreviven a la recarga y al botón Atrás.
  const subscriberId = params.get('subscriberId') ?? '';
  const method = params.get('method') ?? '';
  const status = params.get('status') ?? '';
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const filtered = Boolean(subscriberId || method || status || from || to);
  const [subscriberOption, setSubscriberOption] = useState<{ id: string; label: string } | null>(
    null,
  );
  const load = useCallback(
    () =>
      billingApi.payments({
        page,
        limit,
        ...(subscriberId ? { subscriberId } : {}),
        ...(Object.hasOwn(PAYMENT_METHODS, method)
          ? { method: method as BillingPaymentResponse['method'] }
          : {}),
        ...(Object.hasOwn(PAYMENT_STATUS_LABELS, status)
          ? { status: status as BillingPaymentResponse['status'] }
          : {}),
        ...(/^\d{4}-\d{2}-\d{2}$/u.test(from) ? { from } : {}),
        ...(/^\d{4}-\d{2}-\d{2}$/u.test(to) ? { to } : {}),
      }),
    [page, limit, subscriberId, method, status, from, to],
  );
  const filter = (key: string, value: string) => update({ [key]: value, page: '' });
  const { data, loading, error, reload, refreshing } = useBillingLoad(load);
  const registerAction = canRegister ? (
    <Button size="lg" onClick={() => setRegister(true)}>
      Registrar pago
    </Button>
  ) : undefined;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Pagos"
        description="Consulta los pagos registrados y su aplicación a facturas."
        actions={registerAction}
      />
      {/* Sin título propio: el encabezado de la página ya dice «Pagos». */}
      <Card padding="none" busy={loading || refreshing}>
        <ListToolbar
          statusFilter={{
            label: 'Filtrar por estado del pago',
            value: status,
            onValueChange: (value) => filter('status', value),
            options: [
              { value: '', label: 'Todos' },
              ...Object.entries(PAYMENT_STATUS_LABELS).map(([value, label]) => ({
                value,
                label: `${label}s`,
              })),
            ],
          }}
        />
        <div className="space-y-4 px-4 pb-4 md:px-5">
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <BillingSubscriberPicker
                selected={
                  subscriberId
                    ? subscriberOption?.id === subscriberId
                      ? subscriberOption
                      : { id: subscriberId, label: 'Cliente seleccionado' }
                    : null
                }
                onChange={(option) => {
                  setSubscriberOption(option);
                  filter('subscriberId', option?.id ?? '');
                }}
              />
              <FilterSelect
                id="payments-method"
                label="Método"
                value={method}
                onChange={(value) => filter('method', value)}
                options={Object.entries(PAYMENT_METHODS)}
              />
              <Input
                type="date"
                label="Desde"
                value={from}
                max={to || undefined}
                onChange={(event) => filter('from', event.target.value)}
              />
              <Input
                type="date"
                label="Hasta"
                value={to}
                min={from || undefined}
                onChange={(event) => filter('to', event.target.value)}
              />
            </div>
            {/* Sin resultados, el mensaje vacío ya ofrece «Limpiar filtros»: no se duplica. */}
            {filtered && data?.data.length ? (
              <Button size="lg" type="button" variant="ghost" onClick={() => update(EMPTY_FILTERS)}>
                Limpiar filtros
              </Button>
            ) : null}
          </div>
          <BillingLoadState loading={loading} error={error} onRetry={reload} />
          {data?.data.length ? (
            <>
              <div className="flex justify-end">
                <TablePageSizeSelect
                  value={limit}
                  options={LIMIT_OPTIONS}
                  onChange={(size) => update({ pageSize: String(size), page: '' })}
                />
              </div>
              <BillingPaymentTable
                payments={data.data}
                onChanged={reload}
                showSubscriber
                stale={refreshing}
              />
              <BillingPager
                meta={data.meta}
                resource={RESOURCE}
                onPage={(next) => update({ page: String(next) }, false)}
              />
            </>
          ) : data ? (
            <EmptyState
              variant="embedded"
              title={
                filtered ? 'No encontramos pagos con estos filtros' : 'Aún no hay pagos registrados'
              }
              message={
                filtered
                  ? 'Ajusta los filtros para ampliar la búsqueda.'
                  : 'Los pagos recibidos aparecerán en esta lista.'
              }
              action={
                filtered ? (
                  <Button size="lg" variant="secondary" onClick={() => update(EMPTY_FILTERS)}>
                    Limpiar filtros
                  </Button>
                ) : (
                  registerAction
                )
              }
            />
          ) : null}
        </div>
      </Card>
      {register ? (
        <BillingPaymentDialog
          onClose={() => setRegister(false)}
          onSaved={() => {
            setRegister(false);
            reload();
          }}
        />
      ) : null}
    </div>
  );
}

export function BillingPaymentTable({
  payments,
  onChanged,
  showSubscriber = false,
  showReceipt = false,
  paginate = false,
  onOpenDetail,
  stale = false,
}: {
  payments: BillingPaymentResponse[];
  onChanged: () => void;
  showSubscriber?: boolean;
  /** Columna «Recibo»: consecutivo o referencia de origen del importado (spec 2026-11-13 D8). */
  showReceipt?: boolean;
  paginate?: boolean;
  /** Abre el detalle del pago (facturas cubiertas, retenciones, recibo y desasociar). */
  onOpenDetail?: (payment: BillingPaymentResponse) => void;
  /** La lista se está releyendo: no se anula sobre filas que pueden ser viejas. */
  stale?: boolean;
}) {
  const { hasPermission } = usePermissions();
  const canRegister = hasPermission(AccessPermissionKey.BILLING_PAYMENTS_REGISTER);
  const canReadPayments = hasPermission(AccessPermissionKey.BILLING_PAYMENTS_READ);
  const [voiding, setVoiding] = useState<BillingPaymentResponse>();
  const [downloading, setDownloading] = useState<string | null>(null);
  const [receiptError, setReceiptError] = useState<string | null>(null);
  const email = useBillingEmailSend();
  const tableRef = useRef<HTMLDivElement | null>(null);
  const armRescue = useFocusRescue(payments);

  async function downloadReceipt(payment: BillingPaymentResponse) {
    if (downloading) return;
    setReceiptError(null);
    setDownloading(payment.id);
    try {
      await downloadPaymentReceipt(payment);
    } catch (cause) {
      setReceiptError(billingError(cause));
    } finally {
      setDownloading(null);
    }
  }
  // La columna solo aparece si algún pago tiene retenciones (spec MOD14 2026-11-13 R8).
  const showWithholdings = payments.some((payment) => payment.withholdings?.length);
  // La referencia solo ocupa columna si algún pago la tiene (en efectivo casi nunca hay).
  const showReference = payments.some((payment) => payment.reference?.trim());
  /**
   * Acciones del pago: detalle, recibo (descargar y enviar, solo en la ficha y para pagos
   * nativos) y anular, con sus condiciones y permisos.
   */
  function paymentActions(payment: BillingPaymentResponse): BillingRowAction[] {
    const name = paymentRowName(payment);
    const actions: BillingRowAction[] = [];
    if (onOpenDetail)
      actions.push({
        text: 'Ver detalle',
        label: `Ver detalle del pago del ${name}`,
        icon: Eye,
        run: () => onOpenDetail(payment),
      });
    if (showReceipt && !payment.imported && canReadPayments)
      actions.push({
        text: 'Descargar recibo',
        label: `Descargar recibo del pago del ${name}`,
        icon: Download,
        busy: downloading === payment.id,
        disabled: downloading !== null,
        run: () => void downloadReceipt(payment),
      });
    if (showReceipt && !payment.imported && canRegister && payment.status === 'REGISTRADO')
      actions.push({
        text: 'Enviar recibo',
        label: `Enviar por correo el recibo del pago del ${name}`,
        icon: Mail,
        busy: email.busy === payment.id,
        disabled: email.busy !== null,
        run: () => void email.send(payment.id, () => billingApi.sendReceiptEmail(payment.id)),
      });
    if (canRegister && payment.status === 'REGISTRADO')
      actions.push({
        text: 'Anular pago',
        label: `Anular el pago del ${name}`,
        icon: Ban,
        danger: true,
        run: () => setVoiding(payment),
        locked: stale,
      });
    return actions;
  }

  return (
    <>
      {showSubscriber && payments.some((payment) => payment.subscriberProtected) ? (
        <BillingNotice variant="primary" title="Datos protegidos" description={PROTECTED_NOTICE} />
      ) : null}
      {receiptError ? (
        <div ref={revealNotice}>
          <BillingNotice variant="error" title={receiptError} />
        </div>
      ) : null}
      <BillingRowEmailResult outcome={email.outcome} />
      <div
        ref={tableRef}
        tabIndex={-1}
        role="group"
        aria-label="Listado de pagos"
        className="space-y-4 rounded-2xl focus:outline-none focus-visible:ring-2 focus-visible:ring-iwana-primary dark:focus-visible:ring-iwana-primary-300"
      >
        <BillingTable
          paginate={paginate}
          label="Pagos registrados"
          columns={[
            ...(showSubscriber ? ['Cliente'] : []),
            ...(showReceipt ? ['Recibo'] : []),
            'Fecha',
            'Método',
            ...(showReference ? ['Referencia'] : []),
            'Recibido',
            ...(showWithholdings ? ['Retenciones'] : []),
            'Aplicado',
            'Saldo a favor',
            'Estado',
            'Acciones',
          ]}
          alignEnd={['Recibido', 'Retenciones', 'Aplicado', 'Saldo a favor']}
          cards={{
            label: 'Pagos registrados',
            title: showSubscriber ? 'Cliente' : 'Fecha',
            meta: ['Estado'],
            actions: 'Acciones',
          }}
          rows={payments.map((payment) => {
            const actions = paymentActions(payment);
            return {
              id: payment.id,
              cells: [
                ...(showSubscriber
                  ? [
                      // El detalle, el recibo y su envío viven en la ficha del cliente (pestaña Pagos).
                      <BillingClientName
                        name={
                          payment.subscriberProtected
                            ? PROTECTED_LABEL
                            : (payment.subscriberDisplayName ?? 'No disponible')
                        }
                        href={
                          payment.subscriberProtected
                            ? null
                            : `/dashboard/crm/subscribers/${encodeURIComponent(payment.subscriberId)}?tab=facturacion&sub=pagos`
                        }
                      />,
                    ]
                  : []),
                ...(showReceipt
                  ? [<span className="block md:min-w-24">{paymentReceiptLabel(payment)}</span>]
                  : []),
                formatBillingShortDate(payment.paidAt),
                PAYMENT_METHODS[payment.method],
                ...(showReference ? [payment.reference?.trim() || '—'] : []),
                formatBillingMoney(payment.amount),
                ...(showWithholdings ? [<PaymentWithholdingsCell payment={payment} />] : []),
                payment.allocatedAmount == null ? '—' : formatBillingMoney(payment.allocatedAmount),
                payment.unallocatedAmount == null
                  ? '—'
                  : formatBillingMoney(payment.unallocatedAmount),
                <Badge variant={payment.status === 'ANULADO' ? 'error' : 'success'}>
                  {payment.status === 'ANULADO' ? 'Anulado' : 'Registrado'}
                </Badge>,
                actions.length ? (
                  <BillingRowCell
                    fit="payments"
                    moreLabel={`Más acciones del pago del ${paymentRowName(payment)}`}
                    actions={actions}
                  />
                ) : (
                  '—'
                ),
              ],
              ...(actions.length
                ? {
                    cardActions: (
                      <BillingRowMenu
                        moreLabel={`Más acciones del pago del ${paymentRowName(payment)}`}
                        actions={actions}
                      />
                    ),
                  }
                : {}),
            };
          })}
        />
      </div>
      {voiding ? (
        <BillingConfirmation
          title="Anular pago"
          description={`Las aplicaciones sobre facturas se revertirán y el saldo de esas facturas volverá a quedar pendiente o vencido.${
            withholdingAmountOrNull(voiding.withholdingAmount)
              ? ' Sus retenciones también se anularán.'
              : ''
          }`}
          confirm="Confirmar anulación"
          reasons={PAYMENT_VOID_REASONS}
          onClose={() => setVoiding(undefined)}
          onConfirm={async (key, reasonCode, note) => {
            await billingApi.voidPayment(
              voiding.id,
              VoidPaymentCommandSchema.parse({ reasonCode, ...(note ? { note } : {}) }),
              key,
            );
            const name = paymentRowName(voiding);
            armRescue(() =>
              rowTargets(
                tableRef.current,
                `Ver detalle del pago del ${name}`,
                `Más acciones del pago del ${name}`,
              ),
            );
            onChanged();
          }}
        />
      ) : null}
    </>
  );
}

/** «6 de noviembre de 2026 por $ 45.000»: nombra la fila de un pago en sus acciones. */
function paymentRowName(payment: BillingPaymentResponse): string {
  return `${formatBillingDate(payment.paidAt)} por ${formatBillingMoney(payment.amount)}`;
}

/** Retenciones del pago: valor vigente y tipos; las de un pago anulado se ven como anuladas. */
function PaymentWithholdingsCell({ payment }: { payment: BillingPaymentResponse }) {
  const lines = payment.withholdings ?? [];
  if (!lines.length) return <>—</>;
  const voided = lines.every((line) => line.voidedAt != null);
  const total = withholdingAmountOrNull(payment.withholdingAmount);
  const types = [...new Set(lines.map((line) => WITHHOLDING_TAX_CODES[line.taxCode]))];
  return (
    <div className="space-y-0.5">
      <p>{voided || !total ? 'Anuladas' : formatBillingMoney(total)}</p>
      <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
        {types.join(' · ')}
      </p>
    </div>
  );
}
