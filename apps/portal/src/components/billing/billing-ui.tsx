'use client';

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { CheckCircle2, CircleAlert, Info, TriangleAlert } from 'lucide-react';
import type { BillingErrorCode, ListMeta } from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  DataList,
  DataListItem,
  SkeletonBlock,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TablePager,
  TableRow,
  type AlertProps,
  cn,
} from '@iwana/ui';
import Link from 'next/link';
import { ApiError } from '@/lib/api-client';
import { ensureIdempotencyKey } from '@/lib/idempotency-key';

const ALERT_ICONS = {
  success: CheckCircle2,
  warning: TriangleAlert,
  error: CircleAlert,
  primary: Info,
} as const;

/**
 * Aviso de facturación: composición de `Alert` con título, descripción y acción. Sin clases
 * propias; el anuncio (`live`) es el del DS salvo que la pantalla lo fije.
 */
export function BillingNotice({
  variant,
  title,
  description,
  action,
  live,
  density,
}: {
  variant: keyof typeof ALERT_ICONS;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  live?: AlertProps['live'];
  density?: AlertProps['density'];
}) {
  const Icon = ALERT_ICONS[variant];
  return (
    <Alert
      variant={variant}
      icon={<Icon />}
      {...(live ? { live } : {})}
      {...(density ? { density } : {})}
      {...(action ? { action } : {})}
    >
      <AlertTitle>{title}</AlertTitle>
      {description ? <AlertDescription>{description}</AlertDescription> : null}
    </Alert>
  );
}

/** Errores de cortesías (spec MOD14 2026-11-12 R4, R5). */
const COURTESY_ERRORS: Record<string, string> = {
  BILLING_COURTESY_EXCEEDS_BALANCE:
    'La cortesía supera el saldo pendiente de la factura. Usa un valor menor o igual al saldo.',
  BILLING_COURTESY_MIXED_VAT:
    'Esta factura tiene conceptos con IVA distinto. Otorga la cortesía con «Regalar una línea».',
  BILLING_COURTESY_LINE_NOT_ELIGIBLE:
    'Esa línea ya no se puede regalar: no tiene valor o ya tiene una cortesía. Actualiza la factura.',
  BILLING_COURTESY_DOCUMENT_NOT_ELIGIBLE: 'Una factura anulada no admite cortesías.',
  BILLING_COURTESY_NOT_FOUND: 'No encontramos esta cortesía. Actualiza la factura.',
  BILLING_COURTESY_ALREADY_VOIDED: 'Esta cortesía ya estaba anulada.',
  BILLING_COURTESY_NOT_VOIDABLE:
    'Esta cortesía ya forma parte de una factura emitida y no se puede anular.',
};

const ANONYMIZED_CLIENT_ERROR =
  'Los datos de este cliente fueron anonimizados: su facturación ya no admite cambios ni envíos por correo.';

/** Recibos, desasociar y envíos por correo (spec MOD05↔MOD14 2026-11-13 D3–D6, CA-6, CA-7). */
const RECEIPT_AND_EMAIL_ERRORS: Record<string, string> = {
  BILLING_ALLOCATION_NOT_UNLINKABLE:
    'No se puede desasociar: la factura está anulada o es una factura histórica de UISP.',
  BILLING_ALLOCATION_HAS_WITHHOLDING:
    'Este pago tiene una retención sobre la factura. Para corregirlo, anula el pago.',
  BILLING_ALLOCATION_NOT_FOUND:
    'Esta aplicación ya no está vigente. Actualiza el detalle del pago.',
  BILLING_PAYMENT_VOIDED: 'El pago está anulado.',
  BILLING_PAYMENT_NOT_FOUND: 'No se encontró el pago. Actualiza la información de facturación.',
  BILLING_RECEIPT_NOT_AVAILABLE: 'Este pago se importó de otro sistema y no tiene recibo de iWana.',
  BILLING_RECEIPT_UNAVAILABLE: 'El recibo no está disponible en este momento. Intenta más tarde.',
  BILLING_DOCUMENT_NOT_ISSUED: 'Solo se pueden enviar facturas emitidas.',
  BILLING_EMAIL_IMPORTED_NOT_SENDABLE: 'Una factura histórica de UISP no se envía por correo.',
  BILLING_EMAIL_QUEUE_UNAVAILABLE:
    'El envío de correos no está disponible en este momento. Intenta en unos minutos.',
  BILLING_EMAIL_RATE_LIMITED:
    'Se alcanzó el máximo de envíos por correo por hora para este cliente. Intenta más tarde.',
  BILLING_PRIVACY_UNAVAILABLE:
    'No fue posible verificar los datos protegidos del titular. Intenta en unos minutos.',
};

/** Emisión, aplicación de pagos, PDF histórico y reintentos: nunca el código crudo. */
const DOCUMENT_ERRORS: Record<string, string> = {
  BILLING_ISSUER_INCOMPLETE:
    'Faltan la razón social o el NIT de la empresa. Complétalos en la configuración de la empresa antes de emitir.',
  BILLING_DOCUMENT_BLOCKED:
    'Esta factura tiene datos pendientes y no se puede emitir. Completa los datos del cliente e inténtalo de nuevo.',
  BILLING_DOCUMENT_NOT_DRAFT: 'Esta factura ya no está en borrador. Actualiza la lista.',
  BILLING_POLICY_INCOMPATIBLE:
    'El momento del cobro y el modo de corte elegidos no son compatibles. Revisa la política.',
  BILLING_ALLOCATION_EXCEEDS_BALANCE:
    'El valor aplicado supera el saldo pendiente de la factura. Revisa la distribución del pago.',
  BILLING_IMPORTED_PDF_RESTRICTED:
    'El PDF de esta factura histórica no se muestra porque los datos del titular están protegidos.',
  BILLING_IMPORTED_PDF_UNREADABLE:
    'No pudimos abrir el PDF de esta factura histórica. Intenta de nuevo más tarde.',
  IDEMPOTENCY_KEY_REUSED:
    'Esta operación ya se envió con otros datos. Actualiza la página e inténtalo de nuevo.',
};

/** Códigos de retención del contrato compartido (`BILLING_ERROR_CODES`). */
type WithholdingErrorCode = Extract<BillingErrorCode, `BILLING_WITHHOLDING_${string}`>;

const WITHHOLDING_RATE_ERROR =
  'La tarifa de una retención supera la sugerida por Tributación más el margen permitido. Para registrarla necesitas el permiso de cortesías; si no, usa la tarifa sugerida.';
const WITHHOLDING_DUPLICATE_ERROR =
  'Una factura ya tiene una retención vigente de ese tipo. Registra una sola por factura y tipo.';
const WITHHOLDING_BASE_ERROR =
  'La base de una retención supera el subtotal antes de IVA de su factura. Revisa la base de cada retención.';

/**
 * Retenciones del registro de pago (spec MOD14 2026-11-13 R6, R7, H-1; 422). Guarda de
 * exhaustividad: un código `BILLING_WITHHOLDING_*` nuevo en `@iwana/shared` rompe la compilación
 * hasta traducirlo aquí.
 */
const WITHHOLDING_ERRORS: Readonly<Record<WithholdingErrorCode, string>> = {
  BILLING_WITHHOLDING_NOT_ALLOWED:
    'Este cliente no puede practicar retenciones: solo puede hacerlo un agente de retención según su RUT. Quita las retenciones y registra el valor recibido.',
  BILLING_WITHHOLDING_NOT_ATTRIBUTABLE:
    'Cada retención debe corresponder a una factura que este pago salda. Revisa la factura de cada retención o la distribución del pago.',
  BILLING_WITHHOLDING_DUPLICATE: WITHHOLDING_DUPLICATE_ERROR,
  BILLING_WITHHOLDING_BASE_EXCEEDS_SUBTOTAL: WITHHOLDING_BASE_ERROR,
  BILLING_WITHHOLDING_RATE_ABOVE_CEILING: WITHHOLDING_RATE_ERROR,
};

function isWithholdingErrorCode(code: string): code is WithholdingErrorCode {
  return Object.hasOwn(WITHHOLDING_ERRORS, code);
}

/**
 * Un código `BILLING_WITHHOLDING_*` que la API devuelva antes de llegar al contrato compartido se
 * traduce por su texto; si no se reconoce, con un mensaje genérico de retenciones.
 */
const WITHHOLDING_ERRORS_BY_TEXT: ReadonlyArray<readonly [RegExp, string]> = [
  [/(?:^|_)(?:RATE|CEILING)(?:_|$)/u, WITHHOLDING_RATE_ERROR],
  [/(?:^|_)(?:DUPLICATED?|ALREADY|UNIQUE|EXISTS)(?:_|$)/u, WITHHOLDING_DUPLICATE_ERROR],
  [/(?:^|_)(?:BASE|SUBTOTAL)(?:_|$)/u, WITHHOLDING_BASE_ERROR],
];

function withholdingError(code: string): string | null {
  if (isWithholdingErrorCode(code)) return WITHHOLDING_ERRORS[code];
  if (!code.startsWith('BILLING_WITHHOLDING_')) return null;
  const match = WITHHOLDING_ERRORS_BY_TEXT.find(([pattern]) => pattern.test(code));
  return match
    ? match[1]
    : 'No pudimos registrar las retenciones de este pago. Revisa el tipo, la base, la tarifa y la factura de cada una.';
}

export function billingError(error: unknown): string {
  if (error instanceof ApiError) {
    // Lo devuelven emitir, pagar, cortesías, desasociar y los envíos por correo (P-08).
    if (error.code === 'PRIVACY_TITULAR_ANONYMIZED') return ANONYMIZED_CLIENT_ERROR;
    if (error.code === 'PRIVACY_AUDIT_UNAVAILABLE')
      return 'No fue posible auditar la consulta de datos protegidos. Por seguridad, la información permanece oculta.';
    // Al registrar un pago se muestra como aviso con decisión (`BillingPaymentDialog`).
    if (error.code === 'BILLING_PAYMENT_POSSIBLE_DUPLICATE')
      return 'Ya hay un pago igual de este cliente. Revisa los pagos registrados antes de volver a intentarlo.';
    if (error.code === 'BILLING_SUBSCRIBER_NOT_FOUND')
      return 'No se encontró el estado de cuenta de este cliente.';
    if (error.code === 'BILLING_POLICY_CHANGED')
      return 'La política fue modificada recientemente. Vuelve a abrirla para consultar los valores vigentes.';
    if (error.code === 'BILLING_IMPORTED_PDF_NOT_AVAILABLE')
      return 'El PDF de esta factura histórica no se trajo en la importación.';
    const receiptOrEmail = RECEIPT_AND_EMAIL_ERRORS[error.code];
    if (receiptOrEmail) return receiptOrEmail;
    const documentError = DOCUMENT_ERRORS[error.code];
    if (documentError) return documentError;
    const courtesy = COURTESY_ERRORS[error.code];
    if (courtesy) return courtesy;
    const withholding = withholdingError(error.code);
    if (withholding) return withholding;
    // Primer cobro (spec 2026-11-11 R3).
    if (error.code === 'CONTRACT_NOT_FOUND')
      return 'No encontramos este contrato. Actualiza la página e inténtalo de nuevo.';
    if (error.code === 'CONTRACT_NOT_ACTIVE')
      return 'El contrato ya no está activo, así que no se puede generar su primer cobro.';
    if (error.code === 'ACTIVATION_DATE_UNKNOWN')
      return 'El contrato no tiene una fecha de activación registrada, así que no podemos calcular desde cuándo cobrar.';
  }
  return 'No pudimos completar la operación de facturación.';
}

export function useBillingLoad<T>(load: () => Promise<T>, sourceRevision = 0) {
  const [revision, setRevision] = useState(0);
  const [snapshot, setSnapshot] = useState<{
    load: typeof load;
    revision: number;
    sourceRevision: number;
    data: T | null;
    error: string | null;
  }>();
  const reload = useCallback(() => setRevision((value) => value + 1), []);
  useEffect(() => {
    let active = true;
    void load().then(
      (data) => {
        if (active) setSnapshot({ load, revision, sourceRevision, data, error: null });
      },
      (cause: unknown) => {
        if (active)
          setSnapshot({ load, revision, sourceRevision, data: null, error: billingError(cause) });
      },
    );
    return () => {
      active = false;
    };
  }, [load, revision, sourceRevision]);
  const result =
    snapshot?.load === load &&
    snapshot.revision === revision &&
    snapshot.sourceRevision === sourceRevision
      ? snapshot
      : undefined;
  // Releer lo mismo (mismo `load`) conserva lo ya leído; con otros parámetros nunca se muestra.
  const kept = !result && snapshot?.load === load && !snapshot.error ? snapshot : undefined;
  const shown = result ?? kept;
  return {
    data: shown?.data ?? null,
    error: result?.error ?? null,
    loading: !shown,
    refreshing: Boolean(kept),
    reload,
  };
}

/** Enfoca el primer candidato que lo admita (el oculto por CSS entre tabla y tarjetas no). */
export function focusFirst(candidates: Iterable<HTMLElement>) {
  for (const candidate of candidates) {
    candidate.focus();
    if (document.activeElement === candidate) return;
  }
}

/**
 * Tras una acción que quita el control que se usó (anular), al llegar los datos releídos lleva el
 * foco perdido al primer destino disponible. Devuelve la función que arma el rescate.
 */
export function useFocusRescue(data: unknown) {
  const pending = useRef<(() => Iterable<HTMLElement>) | null>(null);
  useEffect(() => {
    const targets = pending.current;
    pending.current = null;
    if (!targets || (document.activeElement && document.activeElement !== document.body)) return;
    focusFirst(targets());
  }, [data]);
  return useCallback((targets: () => Iterable<HTMLElement>) => {
    pending.current = targets;
  }, []);
}

/** Las acciones de la fila nombradas por `labels` y, si ya no están, la tabla que las contiene. */
export function rowTargets(root: HTMLElement | null, ...labels: string[]): HTMLElement[] {
  if (!root) return [];
  const actions = Array.from(root.querySelectorAll<HTMLElement>('[aria-label]')).filter((element) =>
    labels.includes(element.getAttribute('aria-label') ?? ''),
  );
  return [...actions, root];
}

/** Motivo de una acción que cambia datos mientras la lista se relee. */
export const STALE_REASON = 'Actualizando los datos. Espera un momento.';

/**
 * Bloquea los botones que cambian datos mientras se relee la fila. Con `aria-disabled` y no con
 * `disabled`, que soltaría el foco. El motivo (`staleHint`, que la pantalla pinta una vez) solo lo
 * recibe el lector: la relectura dura un instante y un texto visible parpadearía.
 */
export function useStaleLock() {
  const id = useId();
  return {
    staleHint: (
      <span id={id} hidden>
        {STALE_REASON}
      </span>
    ),
    lock: (stale: boolean, onClick: () => void) =>
      stale
        ? {
            'aria-disabled': true,
            'aria-describedby': id,
            className: 'cursor-progress opacity-50',
            onClick: (event: { preventDefault: () => void }) => event.preventDefault(),
          }
        : { onClick },
  };
}

/** Lleva a la vista un aviso cuya acción puede estar lejos, sin mover el foco (ref estable). */
export function revealNotice(node: HTMLElement | null) {
  node?.scrollIntoView?.({ block: 'nearest' });
}

/** Nombre del cliente en tabla y tarjeta: completo en celular, con enlace a su ficha si se admite. */
export function BillingClientName({ name, href }: { name: string; href?: string | null }) {
  return href ? (
    <Button
      asChild
      variant="link"
      className="justify-start text-left wrap-anywhere whitespace-normal md:h-auto md:min-h-10 md:min-w-28 md:px-0 max-md:pointer-coarse:h-auto max-md:focus-visible:ring-inset max-md:focus-visible:ring-offset-0"
    >
      <Link href={href}>{name}</Link>
    </Button>
  ) : (
    <span className="block wrap-anywhere whitespace-normal md:min-w-28">{name}</span>
  );
}

export function useBillingMutation() {
  const running = useRef(false);
  const attemptBody = useRef<string | null>(null);
  const attemptKey = useRef<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run<T>(
    payload: object,
    send: (key: string) => Promise<T>,
    onSuccess: (data: T) => void,
    /** `true` si la pantalla ya muestra ese rechazo: no se duplica como error. */
    handled?: (cause: unknown) => boolean,
  ) {
    if (running.current) return;
    const body = JSON.stringify(payload);
    if (attemptBody.current !== body) {
      attemptBody.current = body;
      attemptKey.current = null;
    }
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      const data = await send(ensureIdempotencyKey(attemptKey));
      attemptBody.current = null;
      attemptKey.current = null;
      onSuccess(data);
    } catch (cause) {
      if (!handled?.(cause)) setError(billingError(cause));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return { busy, error, run, setError };
}

export function BillingLoadState({
  loading,
  error,
  onRetry,
}: {
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  if (loading)
    return (
      <div role="status" aria-label="Cargando información de facturación" className="space-y-3">
        {[0, 1, 2].map((index) => (
          <SkeletonBlock key={index} className="h-12 w-full rounded-xl" />
        ))}
      </div>
    );
  if (error)
    return (
      <BillingNotice
        variant="error"
        title="No pudimos cargar la información de facturación"
        description={error}
        action={
          <Button size="lg" variant="secondary" onClick={onRetry}>
            Reintentar
          </Button>
        }
      />
    );
  return null;
}

/**
 * Cómo se ve cada fila bajo `md` (`DataList`, §3.15): columna del título, de las insignias y de
 * las acciones; el resto pasa a la lista de campos. Sin esto la tabla es solo de detalle.
 */
export interface BillingTableCards {
  label: string;
  title: string;
  subtitle?: string;
  meta?: readonly string[];
  actions?: string;
  select?: string;
}

/**
 * Tabla de facturación sobre `Table` del DS. Con `cards`, bajo `md` el listado pasa a `DataList`.
 */
/** Fechas e importes: en una línea; los que parten son los textos. */
const ONE_LINE = new Set([
  'Fecha',
  'Emisión',
  'Vence',
  'Vence desde',
  'Total',
  'Saldo',
  'Recibido',
  'Retenciones',
  'Aplicado',
  'Saldo a favor',
]);

export function BillingTable({
  label,
  columns,
  rows,
  alignEnd = [],
  srOnlyColumns = [],
  paginate = false,
  cards,
}: {
  label: string;
  columns: readonly string[];
  /** `cardActions` sustituye en la tarjeta móvil a la celda `cards.actions`. */
  rows: readonly { id: string; cells: ReactNode[]; cardActions?: ReactNode }[];
  /** Encabezados que solo lee el lector de pantalla (p. ej. la columna de casillas). */
  srOnlyColumns?: readonly string[];
  paginate?: boolean;
  /** Columnas de valores (cargo, abono, saldo) alineadas a la derecha para compararlas a simple vista. */
  alignEnd?: readonly string[];
  cards?: BillingTableCards;
}) {
  const labelId = useId();
  const [requestedPage, setPage] = useState(1);
  const limit = 5;
  const pageCount = Math.ceil(rows.length / limit);
  const page = Math.min(requestedPage, Math.max(1, pageCount));
  const from = (page - 1) * limit;
  const to = Math.min(from + limit, rows.length);
  const visible = paginate ? rows.slice(from, to) : rows;
  const cellOf = (cells: ReactNode[], column: string | undefined) =>
    column ? cells[columns.indexOf(column)] : undefined;
  const cardColumns = new Set(
    cards ? [cards.title, cards.subtitle, cards.actions, cards.select, ...(cards.meta ?? [])] : [],
  );
  return (
    <>
      {/* Región con nombre y enfocable: la tabla desplaza con teclado (WCAG 2.1.1). */}
      <span id={labelId} hidden>
        {label}
      </span>
      {/* Contenedor: las acciones de fila eligen iconos o «⋯» según el ancho de la tabla. */}
      <div className={cn('@container/billing-table', cards && 'max-md:hidden')}>
        {/* Tabla estrecha: menos relleno y encabezados que parten, antes que desplazar de lado. */}
        <div className="@max-[64rem]/billing-table:**:[td]:px-1 @max-[64rem]/billing-table:**:[th]:px-1 @max-[64rem]/billing-table:**:[th]:whitespace-normal">
          <Table caption={label} density="compact" regionLabelledBy={labelId}>
            <TableHeader>
              <TableRow>
                {columns.map((column) => (
                  <TableHead key={column} align={alignEnd.includes(column) ? 'right' : 'left'}>
                    {srOnlyColumns.includes(column) ? (
                      <span className="sr-only">{column}</span>
                    ) : (
                      column
                    )}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map(({ id, cells }) => (
                <TableRow key={id}>
                  {cells.map((cell, index) => (
                    <TableCell
                      key={columns[index]}
                      numeric={alignEnd.includes(columns[index] ?? '')}
                      {...(ONE_LINE.has(columns[index] ?? '')
                        ? { className: 'whitespace-nowrap' }
                        : {})}
                    >
                      {cell}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </div>
      {cards ? (
        <DataList label={cards.label}>
          {visible.map(({ id, cells, cardActions }) => (
            <DataListItem
              key={id}
              title={cellOf(cells, cards.title)}
              subtitle={cellOf(cells, cards.subtitle)}
              select={cellOf(cells, cards.select)}
              actions={cardActions ?? cellOf(cells, cards.actions)}
              meta={cards.meta?.map((column) => (
                <span key={column}>{cellOf(cells, column)}</span>
              ))}
              fields={columns
                .filter((column) => !cardColumns.has(column))
                .map((column) => ({
                  label: column,
                  value: cellOf(cells, column),
                  numeric: alignEnd.includes(column),
                }))}
            />
          ))}
        </DataList>
      ) : null}
      {paginate && pageCount > 1 ? (
        <TablePager
          page={page}
          pageCount={pageCount}
          onPageChange={setPage}
          from={from + 1}
          to={to}
          total={rows.length}
          resource={{ singular: 'registro', plural: 'registros' }}
        />
      ) : null}
    </>
  );
}

export function BillingPager({
  meta,
  onPage,
  resource,
}: {
  meta: ListMeta;
  onPage: (page: number) => void;
  resource: { singular: string; plural: string };
}) {
  if (!meta.total || !meta.capabilities.randomAccess) return null;
  const page = meta.page ?? 1;
  return (
    <TablePager
      page={page}
      pageCount={meta.totalPages ?? 1}
      onPageChange={onPage}
      from={(page - 1) * meta.limit + 1}
      to={Math.min(page * meta.limit, meta.total)}
      total={meta.total}
      resource={resource}
    />
  );
}

export function useBillingUrl() {
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();

  function update(values: Record<string, string>, replace = true) {
    const next = new URLSearchParams(
      typeof window === 'undefined' ? params.toString() : window.location.search,
    );
    for (const [key, value] of Object.entries(values)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    const query = next.toString();
    const href = query ? `${pathname}?${query}` : pathname;
    if (replace) router.replace(href, { scroll: false });
    else router.push(href, { scroll: false });
  }

  return { params, update };
}

export function billingPage(value: string | null): number {
  const page = Number(value);
  return Number.isSafeInteger(page) && page > 0 ? page : 1;
}
