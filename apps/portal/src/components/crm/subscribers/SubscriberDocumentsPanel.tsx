'use client';

import { PortalInfoHint } from '@/components/shared/PortalInfoHint';
import { Fragment, useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@iwana/ui';
import { Download, ExternalLink, FileText, Upload } from 'lucide-react';
import {
  AccessPermissionKey,
  type SignedContractDocument,
  type SignedContractDownloadRestriction,
  type SubscriberDocument,
  type SubscriberDocumentKind,
} from '@iwana/shared';
import {
  ApiError,
  contractsApi,
  crmApi,
  subscriberDocumentsApi,
  type Contract,
  type DocumentReviewStatus,
  type ExpedienteDocumentItem,
} from '@/lib/api-client';
import { usePermissions } from '@/components/access-control/permissions-context';
import { getSafeCrmErrorMessage } from '@/components/crm/expedientes/crm-error-message';
import {
  DOCUMENT_SUPPORT_RESTRICTED_LABEL,
  documentFileLabel,
} from '@/components/crm/document-support-access';
import {
  PortalAlert,
  PortalDataTableHead,
  PortalDataTableSortableHead,
  PortalEmptyState,
  PortalFilterChip,
  interactiveFocusClassName,
  portalDataTableBodyClassName,
  portalDataTableCellClassName,
  portalDataTableHeadRowClassName,
  portalDataTableShellClassName,
  portalFieldClassName,
  portalFilterChipGroupClassName,
  portalPanelDenseActionClassName,
  type PortalSortDirection,
} from '@/components/shared/portal-ui';
import {
  PortalRowActions,
  PortalRowIconButton,
  PortalRowIconLink,
} from '@/components/shared/portal-row-actions';
import { RemoteCard, useCardLoad } from './SubscriberOverviewCards';
import { contractServiceName } from './subscriber-lifecycle-ui';
import { formatSubscriberDate } from './subscriber-ui';
import { STRATUM_EVIDENCE_FORMATS_LABEL, stratumEvidenceFileError } from './stratum-evidence';

/**
 * Documentos del suscriptor (spec §3 F): reúne en una lista los soportes del expediente
 * de origen, los contratos firmados, la evidencia de estrato y los soportes importados. Solo
 * archivos (spec MOD05↔MOD14 2026-11-13 D1, CA-1): los documentos de cobro viven en
 * Facturación → Facturas. Solo lista y sube; las plantillas llegan con «Cierre de venta» (D4).
 */
export type SubscriberDocumentAction =
  | { kind: 'link'; href: string }
  | { kind: 'signed-contract'; contractId: string }
  | { kind: 'stratum-evidence'; contractId: string }
  | { kind: 'imported-support'; document: Pick<SubscriberDocument, 'id' | 'contentType'> };

/** Origen del documento: es también la pestaña que lo agrupa (equivalente a los tipos de UISP). */
export type SubscriberDocumentCategory = 'venta' | 'contrato' | 'estrato' | 'importado';

export const DOCUMENT_CATEGORY_LABELS: Record<SubscriberDocumentCategory, string> = {
  venta: 'Venta',
  contrato: 'Contrato',
  estrato: 'Estrato',
  importado: 'Importado',
};

const CATEGORY_TABS: Array<{ id: 'todos' | SubscriberDocumentCategory; label: string }> = [
  { id: 'todos', label: 'Todos' },
  { id: 'venta', label: 'Venta' },
  { id: 'contrato', label: 'Contratos' },
  { id: 'estrato', label: 'Estrato' },
  { id: 'importado', label: 'Importados' },
];

const REVIEW_STATUS: Record<DocumentReviewStatus, { label: string; variant: BadgeVariant }> = {
  PENDING: { label: 'Pendiente', variant: 'neutral' },
  UPLOADED: { label: 'En revisión', variant: 'info' },
  OBSERVED: { label: 'Observado', variant: 'warning' },
  APPROVED: { label: 'Aprobado', variant: 'success' },
  REJECTED: { label: 'Rechazado', variant: 'error' },
};
type BadgeVariant = 'neutral' | 'info' | 'warning' | 'success' | 'error';

/** Tamaño legible: «340 KB», «1,2 MB». */
export function formatDocumentSize(bytes: number | null | undefined): string | null {
  if (bytes == null || !Number.isFinite(bytes)) return null;
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  return `${(kb / 1024).toLocaleString('es-CO', { maximumFractionDigits: 1 })} MB`;
}

export interface SubscriberDocumentRow {
  key: string;
  type: string;
  category: SubscriberDocumentCategory;
  /** Nombre del archivo cuando la fuente lo trae (los importados no: ADR-110 D13). */
  fileName?: string;
  sizeBytes?: number;
  reviewStatus?: DocumentReviewStatus;
  /** Versiones anteriores de un soporte; la fila muestra la vigente. */
  previousVersions?: SubscriberDocumentRow[];
  date: string | null;
  author: string | null;
  version: string;
  /** No existe portal del cliente: hoy ningún documento le es visible. */
  visibleToClient: boolean;
  /** Origen visible cuando el documento no nació en iWana (ADR-110 D13). */
  origin?: string;
  action?: SubscriberDocumentAction;
  /** Por qué la fila no se puede descargar (p. ej. contrato firmado sin permiso). */
  note?: string;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Un identificador interno no es un autor legible: se muestra «Sin dato». */
function readableAuthor(value: string | null | undefined): string | null {
  const text = value?.trim();
  return text && !UUID_PATTERN.test(text) ? text : null;
}

/** Solo rutas relativas del mismo origen o https; nunca `javascript:` ni `//host`. */
export function safeDocumentHref(value: string | null | undefined): string | null {
  if (!value) return null;
  // `//` y `/\` los navegadores los resuelven como URL de otro origen.
  if (value.startsWith('/') && !value.startsWith('//') && !value.startsWith('/\\')) return value;
  try {
    return new URL(value).protocol === 'https:' ? value : null;
  } catch {
    return null;
  }
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * URL firmada del almacenamiento privado: https, o http solo contra el propio equipo (el
 * almacenamiento de desarrollo sirve por http://localhost). Nunca otro esquema ni otro host en http.
 */
export function safeSignedUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:') return value;
    return url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname) ? value : null;
  } catch {
    return null;
  }
}

export function supportRows(items: ExpedienteDocumentItem[]): SubscriberDocumentRow[] {
  return items.flatMap((item) => {
    if (item.restricted) {
      return [
        {
          key: `soporte-restringido:${item.key}`,
          type: item.label,
          category: 'venta' as const,
          date: null,
          author: null,
          version: DOCUMENT_SUPPORT_RESTRICTED_LABEL,
          visibleToClient: false,
        },
      ];
    }
    const versions = item.versions.map((version, index): SubscriberDocumentRow => {
      const href = safeDocumentHref(version.downloadUrl);
      return {
        key: `soporte:${version.id}`,
        type: item.label,
        category: 'venta',
        fileName: documentFileLabel(version.fileName),
        sizeBytes: version.sizeBytes,
        reviewStatus: version.status,
        date: version.uploadedAt,
        author: readableAuthor(version.uploadedBy),
        version:
          index === 0
            ? `Versión ${item.versions.length} (vigente)`
            : `Versión ${item.versions.length - index}`,
        visibleToClient: false,
        ...(href ? { action: { kind: 'link', href } as const } : {}),
      };
    });
    const [current, ...previous] = versions;
    if (!current) return [];
    return [previous.length ? { ...current, previousVersions: previous } : current];
  });
}

export function stratumRows(
  contracts: Contract[],
  anonymized: boolean,
  canOpen = false,
): SubscriberDocumentRow[] {
  return contracts
    .filter((contract) => Boolean(contract.hasStratumEvidence))
    .map((contract) => ({
      key: `estrato:${contract.id}`,
      category: 'estrato' as const,
      type: anonymized
        ? 'Soporte de estrato'
        : `Soporte de estrato · ${contractServiceName(contract)}`,
      date: null,
      author: null,
      version: 'Vigente',
      visibleToClient: false,
      ...(canOpen && !anonymized
        ? { action: { kind: 'stratum-evidence', contractId: contract.id } as const }
        : {}),
    }));
}

export const IMPORTED_ORIGIN_LABEL = 'Importado';

const IMPORTED_SUPPORT_TYPES: Record<SubscriberDocumentKind, string> = {
  PDF: 'Soporte importado (PDF)',
  IMAGEN: 'Soporte importado (imagen)',
  OTRO: 'Soporte importado',
};

/** Soportes que trajo la importación (ADR-110 D13); sin nombre de archivo ni autor. */
export function importedSupportRows(
  items: SubscriberDocument[],
  canDownload: boolean,
): SubscriberDocumentRow[] {
  return items.map((item) => ({
    key: `importado:${item.id}`,
    category: 'importado' as const,
    sizeBytes: item.sizeBytes,
    type: IMPORTED_SUPPORT_TYPES[item.kind],
    date: item.documentDate ?? item.createdAt,
    author: null,
    version: 'Vigente',
    visibleToClient: false,
    origin: IMPORTED_ORIGIN_LABEL,
    ...(canDownload
      ? { action: { kind: 'imported-support', document: item } as const }
      : { note: 'Sin descarga: no tienes permiso para ver los soportes del suscriptor.' }),
  }));
}

const IMPORTED_SUPPORT_EXTENSIONS: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

async function downloadImportedSupport(
  subscriberId: string,
  document: Pick<SubscriberDocument, 'id' | 'contentType'>,
): Promise<void> {
  const blob = await subscriberDocumentsApi.download(subscriberId, document.id);
  const url = URL.createObjectURL(blob);
  try {
    const link = window.document.createElement('a');
    link.href = url;
    const extension = IMPORTED_SUPPORT_EXTENSIONS[document.contentType];
    link.download = extension ? `soporte.${extension}` : 'soporte';
    link.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

function importedSupportErrorMessage(error: unknown): string {
  if (error instanceof ApiError && error.code === 'SUBSCRIBER_DOCUMENT_NOT_FOUND') {
    return 'Este soporte importado ya no está disponible.';
  }
  if (error instanceof ApiError && error.status === 403) {
    return 'No tienes permiso para descargar este soporte.';
  }
  if (error instanceof ApiError && error.status === 409) {
    return 'Los datos de este suscriptor están restringidos; el soporte no se puede descargar.';
  }
  return 'No pudimos descargar el soporte. Intenta de nuevo.';
}

const SIGNED_CONTRACT_RESTRICTION_NOTES: Record<SignedContractDownloadRestriction, string> = {
  DOCUMENT_NUMBER_RESTRICTED:
    'Sin descarga: incluye el número de documento y no tienes permiso para verlo.',
  TITULAR_RESTRICTED: 'Sin descarga: los datos de este suscriptor están restringidos.',
};

/** Filas «Contrato firmado» (bloque G; CA-9): una por contrato, con la fecha de la firma. */
export function signedContractRows(
  items: SignedContractDocument[],
  contracts: Contract[],
  anonymized: boolean,
): SubscriberDocumentRow[] {
  return items.map((item) => {
    const contract = contracts.find((candidate) => candidate.id === item.contractId);
    return {
      key: `contrato-firmado:${item.contractId}`,
      category: 'contrato' as const,
      type:
        contract && !anonymized
          ? `Contrato firmado · ${contractServiceName(contract)}`
          : 'Contrato firmado',
      date: item.signedAt,
      author: null,
      version: `Plantilla ${item.templateVersion}`,
      visibleToClient: false,
      ...(item.downloadable
        ? { action: { kind: 'signed-contract', contractId: item.contractId } as const }
        : {
            note: item.restriction
              ? SIGNED_CONTRACT_RESTRICTION_NOTES[item.restriction]
              : 'Sin descarga disponible.',
          }),
    };
  });
}

/** Descarga el PDF del contrato firmado; la API verifica la huella antes de servirlo. */
async function downloadSignedContractPdf(contractId: string): Promise<void> {
  const blob = await crmApi.signedContractPdf(contractId);
  const url = URL.createObjectURL(blob);
  try {
    const link = window.document.createElement('a');
    link.href = url;
    link.download = 'contrato-firmado.pdf';
    link.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

function stratumEvidenceErrorMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 403) {
    return 'No tienes permiso para ver el soporte de estrato.';
  }
  if (error instanceof ApiError && error.status === 404) {
    return 'El soporte de estrato ya no está disponible.';
  }
  return 'No pudimos abrir el soporte de estrato. Intenta de nuevo.';
}

function signedContractErrorMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 403) {
    return 'No tienes permiso para descargar el contrato firmado.';
  }
  if (error instanceof ApiError && error.status === 409) {
    return 'El contrato firmado no pasó la verificación de integridad o no está disponible. Contacta a soporte.';
  }
  return 'No pudimos descargar el contrato firmado. Intenta de nuevo.';
}

const EMPTY_VALUE = <span className="text-gray-500 dark:text-gray-400">Sin dato</span>;

interface SupportsSnapshot {
  items: ExpedienteDocumentItem[];
  forbidden: boolean;
}

interface SubscriberDocumentsPanelProps {
  /** Sin él no se consultan los contratos firmados (bloque G). */
  subscriberId?: string | null;
  expedienteId: string | null;
  contracts: Contract[];
  anonymized: boolean;
  restricted: boolean;
  /** Cambia cada vez que «Registrar ▾ → Documento» pide llevar el foco aquí. */
  focusRequest?: number;
}

export function SubscriberDocumentsPanel({
  subscriberId = null,
  expedienteId,
  contracts,
  anonymized,
  restricted,
  focusRequest = 0,
}: SubscriberDocumentsPanelProps) {
  const { hasPermission } = usePermissions();
  const canReadSupports = hasPermission(AccessPermissionKey.CRM_EXPEDIENTES_SUPPORTS_READ);
  // La evidencia de estrato exige leer contratos y su dirección (SR5-07).
  const canReadStratumEvidence =
    hasPermission(AccessPermissionKey.CRM_CONTRACTS_READ) &&
    hasPermission(AccessPermissionKey.CRM_SUBSCRIBERS_ADDRESS_READ);
  const canDownloadImported =
    hasPermission(AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_READ) && !anonymized && !restricted;
  const canUpload =
    hasPermission(AccessPermissionKey.CRM_EXPEDIENTES_MANAGE) && !anonymized && !restricted;
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [signed, setSigned] = useState<{
    items: SignedContractDocument[];
    error: boolean;
  }>({ items: [], error: false });
  const [imported, setImported] = useState<{ items: SubscriberDocument[]; error: boolean }>({
    items: [],
    error: false,
  });

  // Soportes importados (ADR-110 D13): carga aparte; si falla, el resto se sigue mostrando.
  useEffect(() => {
    if (!subscriberId) return;
    let active = true;
    subscriberDocumentsApi.list(subscriberId).then(
      (response) => {
        if (active) setImported({ items: response.items, error: false });
      },
      () => {
        if (active) setImported({ items: [], error: true });
      },
    );
    return () => {
      active = false;
    };
  }, [subscriberId]);

  // Carga aparte de los soportes: si falla, el resto de documentos se sigue mostrando.
  useEffect(() => {
    if (!subscriberId) return;
    let active = true;
    crmApi.getSignedContracts(subscriberId).then(
      (response) => {
        if (active) setSigned({ items: response.data.items, error: false });
      },
      () => {
        if (active) setSigned({ items: [], error: true });
      },
    );
    return () => {
      active = false;
    };
  }, [subscriberId]);

  const loadSupports = useCallback(async (): Promise<SupportsSnapshot> => {
    if (!expedienteId || !canReadSupports) return { items: [], forbidden: false };
    try {
      const response = await crmApi.getDocumentSupports(expedienteId);
      return { items: response.data.items, forbidden: false };
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) return { items: [], forbidden: true };
      throw error;
    }
  }, [expedienteId, canReadSupports]);
  const load = useCardLoad(loadSupports, true);

  useEffect(() => {
    if (focusRequest > 0) {
      titleRef.current?.focus();
      titleRef.current?.scrollIntoView?.({ block: 'start' });
    }
  }, [focusRequest]);

  const supportItems = load.data?.items ?? [];
  const uploadAvailable = canUpload && Boolean(expedienteId) && supportItems.length > 0;

  async function downloadSigned(contractId: string) {
    if (downloading) return;
    setPdfError(null);
    setDownloading(contractId);
    try {
      await downloadSignedContractPdf(contractId);
    } catch (error) {
      setPdfError(signedContractErrorMessage(error));
    } finally {
      setDownloading(null);
    }
  }

  async function openStratum(contractId: string) {
    if (downloading) return;
    setPdfError(null);
    setDownloading(contractId);
    // Se abre la pestaña dentro del clic (evita el bloqueo de ventanas emergentes) y se le asigna
    // la URL firmada cuando llega; sin acceso a esta ventana desde la pestaña nueva.
    const target = window.open('', '_blank');
    if (target) target.opener = null;
    try {
      const data = await contractsApi.stratumEvidenceSignedUrl(contractId);
      const href = safeSignedUrl(data.signedUrl);
      if (!href) throw new Error('unsafe-url');
      if (target) target.location.href = href;
      else window.open(href, '_blank', 'noopener,noreferrer');
    } catch (error) {
      target?.close();
      setPdfError(stratumEvidenceErrorMessage(error));
    } finally {
      setDownloading(null);
    }
  }

  async function downloadImported(document: Pick<SubscriberDocument, 'id' | 'contentType'>) {
    if (downloading || !subscriberId) return;
    setPdfError(null);
    setDownloading(document.id);
    try {
      await downloadImportedSupport(subscriberId, document);
    } catch (error) {
      setPdfError(importedSupportErrorMessage(error));
    } finally {
      setDownloading(null);
    }
  }

  return (
    <>
      <RemoteCard
        title="Documentos"
        titleRef={titleRef}
        load={load}
        errorTitle="No pudimos cargar los documentos"
        errorDescription="Reintenta en unos minutos."
        actions={
          uploadAvailable ? (
            <button
              type="button"
              className={`${portalPanelDenseActionClassName} gap-1`}
              onClick={() => setUploadOpen(true)}
            >
              <Upload className="h-4 w-4" aria-hidden="true" />
              Subir
            </button>
          ) : undefined
        }
      >
        {(snapshot) => {
          const rows = [
            ...supportRows(snapshot.items),
            ...signedContractRows(signed.items, contracts, anonymized),
            ...stratumRows(contracts, anonymized, canReadStratumEvidence && !restricted),
            ...importedSupportRows(imported.items, canDownloadImported),
          ];
          return (
            <div className="space-y-3">
              {snapshot.forbidden ? (
                <PortalAlert
                  variant="warning"
                  title="No tienes acceso a los soportes de la oportunidad de origen"
                  description="Se muestran solo los demás documentos del suscriptor."
                />
              ) : null}
              {signed.error ? (
                <PortalAlert
                  variant="warning"
                  title="No pudimos cargar los contratos firmados"
                  description="Se muestran los demás documentos del suscriptor."
                />
              ) : null}
              {imported.error ? (
                <PortalAlert
                  variant="warning"
                  title="No pudimos cargar los soportes importados"
                  description="Se muestran los demás documentos del suscriptor."
                />
              ) : null}
              {pdfError ? <PortalAlert variant="error" title={pdfError} /> : null}
              {rows.length === 0 ? (
                <PortalEmptyState
                  embedded
                  icon={FileText}
                  title="Aún no hay documentos"
                  description="Aquí aparecen los soportes de la venta, el soporte de estrato, los contratos firmados y los soportes importados."
                />
              ) : (
                <DocumentsTable
                  rows={rows}
                  busyKey={downloading}
                  onSigned={(contractId) => void downloadSigned(contractId)}
                  onImported={(document) => void downloadImported(document)}
                  onStratum={(contractId) => void openStratum(contractId)}
                />
              )}
            </div>
          );
        }}
      </RemoteCard>
      {uploadAvailable && expedienteId ? (
        <UploadDocumentDialog
          open={uploadOpen}
          onOpenChange={setUploadOpen}
          expedienteId={expedienteId}
          items={supportItems}
          onUploaded={() => {
            setUploadOpen(false);
            load.reload();
          }}
        />
      ) : null}
    </>
  );
}

/** Acción de un documento como botón de ícono: abrir (enlace o soporte) o descargar. */
function DocumentRowAction({
  row,
  action,
  busyKey,
  onSigned,
  onImported,
  onStratum,
}: {
  row: SubscriberDocumentRow;
  action: SubscriberDocumentAction;
  busyKey: string | null;
  onSigned: (contractId: string) => void;
  onImported: (document: Pick<SubscriberDocument, 'id' | 'contentType'>) => void;
  onStratum: (contractId: string) => void;
}) {
  const icon = 'h-4 w-4';
  switch (action.kind) {
    case 'link':
      return (
        <PortalRowIconLink label={`Abrir ${row.type}`} hint="Abrir" href={action.href}>
          <ExternalLink className={icon} aria-hidden />
        </PortalRowIconLink>
      );
    case 'stratum-evidence':
      return (
        <PortalRowIconButton
          label={`Abrir ${row.type}`}
          hint="Abrir"
          disabled={busyKey !== null}
          busy={busyKey === action.contractId}
          onClick={() => onStratum(action.contractId)}
        >
          <ExternalLink className={icon} aria-hidden />
        </PortalRowIconButton>
      );
    case 'imported-support':
      return (
        <PortalRowIconButton
          label={`Descargar ${row.type}`}
          hint="Descargar"
          disabled={busyKey !== null}
          busy={busyKey === action.document.id}
          onClick={() => onImported(action.document)}
        >
          <Download className={icon} aria-hidden />
        </PortalRowIconButton>
      );
    case 'signed-contract':
      return (
        <PortalRowIconButton
          label={`Descargar PDF de ${row.type}`}
          hint="Descargar PDF"
          disabled={busyKey !== null}
          busy={busyKey === action.contractId}
          onClick={() => onSigned(action.contractId)}
        >
          <Download className={icon} aria-hidden />
        </PortalRowIconButton>
      );
  }
}

type SortField = 'documento' | 'fecha' | 'tamano';

function sortRows(
  rows: SubscriberDocumentRow[],
  sort: { by: string; dir: PortalSortDirection } | null,
): SubscriberDocumentRow[] {
  if (!sort) return rows;
  const factor = sort.dir === 'asc' ? 1 : -1;
  const value = (row: SubscriberDocumentRow): string | number =>
    sort.by === 'fecha'
      ? (row.date ?? '')
      : sort.by === 'tamano'
        ? (row.sizeBytes ?? -1)
        : row.type.toLocaleLowerCase('es');
  return [...rows].sort((a, b) => {
    const left = value(a);
    const right = value(b);
    return (left < right ? -1 : left > right ? 1 : 0) * factor;
  });
}

/**
 * Documentos como tabla al estilo UISP (usuario 2026-11-14): pestañas por origen, columnas
 * ordenables y los datos que la API ya trae (archivo, tamaño, revisión). Conserva lo que UISP no
 * tiene: el tipo de soporte y sus versiones, plegadas bajo la vigente.
 */
function DocumentsTable({
  rows,
  busyKey,
  onSigned,
  onImported,
  onStratum,
}: {
  rows: SubscriberDocumentRow[];
  busyKey: string | null;
  onSigned: (contractId: string) => void;
  onImported: (document: Pick<SubscriberDocument, 'id' | 'contentType'>) => void;
  onStratum: (contractId: string) => void;
}) {
  const [tab, setTab] = useState<'todos' | SubscriberDocumentCategory>('todos');
  const [sort, setSort] = useState<{ by: string; dir: PortalSortDirection } | null>(null);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const counts = rows.reduce<Record<string, number>>((acc, row) => {
    acc[row.category] = (acc[row.category] ?? 0) + 1;
    return acc;
  }, {});
  const tabs = CATEGORY_TABS.filter((item) => item.id === 'todos' || counts[item.id]);
  const visible = sortRows(
    tab === 'todos' ? rows : rows.filter((row) => row.category === tab),
    sort,
  );
  const sortableHead = (field: SortField, label: string, align?: 'right') => (
    <PortalDataTableSortableHead
      field={field}
      activeSort={sort}
      onSortChange={setSort}
      {...(align ? { align } : {})}
    >
      {label}
    </PortalDataTableSortableHead>
  );

  const renderRow = (row: SubscriberDocumentRow, nested = false) => {
    const review = row.reviewStatus ? REVIEW_STATUS[row.reviewStatus] : null;
    const size = formatDocumentSize(row.sizeBytes);
    const isExpanded = expanded.has(row.key);
    return (
      <Fragment key={row.key}>
        <tr className={nested ? 'bg-iwana-surface-soft/60 dark:bg-dark-surface-3/40' : undefined}>
          <td className={portalDataTableCellClassName}>
            <div className={nested ? 'min-w-0 space-y-0.5 pl-4' : 'min-w-0 space-y-0.5'}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-gray-900 dark:text-white">{row.type}</span>
                {(row.fileName || row.author) && (
                  <PortalInfoHint label={`Consultar datos de ${row.type}, ${row.version}`}>
                    <div className="space-y-2">
                      {row.fileName && <p>Archivo: {row.fileName}</p>}
                      {row.author && <p>Autor: {row.author}</p>}
                    </div>
                  </PortalInfoHint>
                )}
                {review ? <Badge variant={review.variant}>{review.label}</Badge> : null}
              </div>
              <p className="text-xs text-gray-600 dark:text-gray-400">{row.version}</p>
              {row.previousVersions?.length ? (
                <button
                  type="button"
                  aria-expanded={isExpanded}
                  className={`text-xs font-medium text-iwana-primary underline-offset-2 hover:underline dark:text-iwana-primary-300 ${interactiveFocusClassName}`}
                  onClick={() =>
                    setExpanded((current) => {
                      const next = new Set(current);
                      if (next.has(row.key)) next.delete(row.key);
                      else next.add(row.key);
                      return next;
                    })
                  }
                >
                  {isExpanded ? 'Ocultar' : 'Ver'} {row.previousVersions.length}{' '}
                  {row.previousVersions.length === 1 ? 'versión anterior' : 'versiones anteriores'}
                </button>
              ) : null}
              {row.note ? (
                <p className="text-xs text-gray-600 dark:text-gray-300">{row.note}</p>
              ) : null}
            </div>
          </td>
          <td className={portalDataTableCellClassName}>
            {row.fileName ? (
              <span className="block max-w-[12rem] truncate">{row.fileName}</span>
            ) : (
              EMPTY_VALUE
            )}
          </td>
          <td className={portalDataTableCellClassName}>
            {row.origin ?? DOCUMENT_CATEGORY_LABELS[row.category]}
          </td>
          <td className={portalDataTableCellClassName}>
            <span className="block whitespace-nowrap tabular-nums">
              {row.date ? formatSubscriberDate(row.date) : EMPTY_VALUE}
            </span>
            <span className="block max-w-[11rem] truncate text-xs text-gray-600 dark:text-gray-400">
              {row.author ?? EMPTY_VALUE}
            </span>
          </td>
          <td className={`${portalDataTableCellClassName} text-right tabular-nums`}>
            {size ?? EMPTY_VALUE}
          </td>
          <td className={portalDataTableCellClassName}>{row.visibleToClient ? 'Sí' : 'No'}</td>
          <td className={`${portalDataTableCellClassName} text-right`}>
            {row.action ? (
              <PortalRowActions>
                <DocumentRowAction
                  row={row}
                  action={row.action}
                  busyKey={busyKey}
                  onSigned={onSigned}
                  onImported={onImported}
                  onStratum={onStratum}
                />
              </PortalRowActions>
            ) : null}
          </td>
        </tr>
        {isExpanded ? row.previousVersions?.map((version) => renderRow(version, true)) : null}
      </Fragment>
    );
  };

  return (
    <div className="space-y-3">
      {tabs.length > 2 ? (
        <div
          role="group"
          aria-label="Filtrar documentos"
          className={portalFilterChipGroupClassName}
        >
          {tabs.map((item) => (
            <PortalFilterChip
              key={item.id}
              active={tab === item.id}
              onClick={() => setTab(item.id)}
            >
              {item.label}
              {item.id === 'todos' ? '' : ` (${counts[item.id] ?? 0})`}
            </PortalFilterChip>
          ))}
        </div>
      ) : null}
      <div
        role="region"
        aria-label="Documentos del suscriptor"
        tabIndex={0}
        className={`${portalDataTableShellClassName} ${interactiveFocusClassName}`}
      >
        <table className="w-full min-w-[56rem] border-collapse text-left">
          <thead className={portalDataTableHeadRowClassName}>
            <tr>
              {sortableHead('documento', 'Documento')}
              <PortalDataTableHead>Archivo</PortalDataTableHead>
              <PortalDataTableHead>Origen</PortalDataTableHead>
              {sortableHead('fecha', 'Subido')}
              {sortableHead('tamano', 'Tamaño', 'right')}
              <PortalDataTableHead>Visible al cliente</PortalDataTableHead>
              <PortalDataTableHead className="text-right">Acciones</PortalDataTableHead>
            </tr>
          </thead>
          <tbody className={portalDataTableBodyClassName}>
            {visible.map((row) => renderRow(row))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function UploadDocumentDialog({
  open,
  onOpenChange,
  expedienteId,
  items,
  onUploaded,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  expedienteId: string;
  items: ExpedienteDocumentItem[];
  onUploaded: () => void;
}) {
  const typeId = useId();
  const fileId = useId();
  const fileHelpId = `${fileId}-ayuda`;
  const [documentKey, setDocumentKey] = useState(items[0]?.key ?? '');
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setDocumentKey(items[0]?.key ?? '');
      setFile(null);
      setError(null);
    }
  }, [open, items]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || !documentKey || saving) return;
    const localError = stratumEvidenceFileError(file);
    if (localError) {
      setError(localError);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await crmApi.uploadDocumentSupport(expedienteId, documentKey, file);
      onUploaded();
    } catch (uploadError) {
      setError(
        getSafeCrmErrorMessage(uploadError, 'No pudimos subir el documento. Intenta de nuevo.'),
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Subir documento</DialogTitle>
          <DialogDescription>
            Se guarda como una nueva versión en los soportes de la oportunidad de origen.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => void submit(event)} className="space-y-4">
          <div className="space-y-1">
            <label htmlFor={typeId} className="text-sm font-medium text-gray-900 dark:text-white">
              Tipo de documento
            </label>
            <select
              id={typeId}
              value={documentKey}
              disabled={saving}
              className={portalFieldClassName}
              onChange={(event) => setDocumentKey(event.target.value)}
            >
              {items.map((item) => (
                <option key={item.key} value={item.key}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor={fileId} className="text-sm font-medium text-gray-900 dark:text-white">
              Archivo
            </label>
            <input
              id={fileId}
              type="file"
              accept=".pdf,.png,.jpg,.jpeg,.webp"
              disabled={saving}
              aria-describedby={fileHelpId}
              className="block w-full text-sm text-gray-900 dark:text-white"
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            />
            <p id={fileHelpId} className="text-sm text-gray-500 dark:text-gray-400">
              {STRATUM_EVIDENCE_FORMATS_LABEL}.
            </p>
          </div>
          {error ? <PortalAlert variant="error" live="assertive" title={error} /> : null}
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              className="min-h-11"
              disabled={saving}
              onClick={() => onOpenChange(false)}
            >
              Cancelar
            </Button>
            <Button type="submit" className="min-h-11" loading={saving} disabled={!file}>
              Subir
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
