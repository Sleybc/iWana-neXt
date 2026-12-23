'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AccessPermissionKey } from '@iwana/shared';
import {
  Alert,
  AlertTitle,
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Timeline,
  cn,
  type TimelineItem,
} from '@iwana/ui';
import { FolderOpen } from 'lucide-react';
import {
  crmApi,
  type DocumentReviewStatus,
  type ExpedienteDocumentItem,
  type ExpedienteDocumentSupportResponse,
} from '@/lib/api-client';
import { usePortalConfirmation } from '@/components/shared/use-portal-confirmation';
import { usePermissions } from '@/components/access-control/permissions-context';
import { getSafeCrmErrorMessage } from '../crm-error-message';
import { AsideCard } from '../AsideCard';
import {
  DOCUMENT_SUPPORT_RESTRICTED_LABEL,
  documentFileLabel,
} from '@/components/crm/document-support-access';

interface DocumentSupportSectionProps {
  expedienteId: string;
  personType?: string | null;
  onSaved?: () => void | Promise<void>;
  /** Aviso de la cabecera. */
  status?: ReactNode;
}

const MUTED = 'text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400';
const HINT = 'text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400';

function getStatusVariant(status: DocumentReviewStatus) {
  switch (status) {
    case 'APPROVED':
      return 'success';
    case 'OBSERVED':
      return 'warning';
    case 'REJECTED':
      return 'error';
    case 'UPLOADED':
      return 'info';
    default:
      return 'neutral';
  }
}

function getStatusLabel(status: DocumentReviewStatus) {
  switch (status) {
    case 'APPROVED':
      return 'Aprobado';
    case 'OBSERVED':
      return 'Observado';
    case 'REJECTED':
      return 'Rechazado';
    case 'UPLOADED':
      return 'Por revisar';
    default:
      return 'Pendiente';
  }
}

function buildPayloadAfterDelete(
  currentPayload: ExpedienteDocumentSupportResponse | null,
  documentKey: string,
  versionId: string,
): ExpedienteDocumentSupportResponse | null {
  if (!currentPayload) {
    return null;
  }

  return {
    ...currentPayload,
    items: currentPayload.items.map((item) =>
      item.key === documentKey
        ? { ...item, versions: item.versions.filter((version) => version.id !== versionId) }
        : item,
    ),
  };
}

function getDocumentKeyFromSavingKey(savingKey: string | null): string | null {
  if (!savingKey) {
    return null;
  }

  if (savingKey.startsWith('delete:')) {
    const [, documentKey] = savingKey.split(':');
    return documentKey ?? null;
  }

  const [documentKey] = savingKey.split(':');
  return documentKey ?? null;
}

export function DocumentSupportSection({
  expedienteId,
  personType,
  onSaved,
  status,
}: DocumentSupportSectionProps) {
  const { confirm, confirmation } = usePortalConfirmation();
  const canManage = usePermissions().hasPermission(AccessPermissionKey.CRM_EXPEDIENTES_MANAGE);
  const inputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const menuRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [expandedHistoryIds, setExpandedHistoryIds] = useState<Set<string>>(new Set());
  const [payload, setPayload] = useState<ExpedienteDocumentSupportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // «Aprobar» y «Subir» desaparecen al lograrlo: el foco pasa a «Más» de esa fila.
  const [focusKey, setFocusKey] = useState<string | null>(null);

  useEffect(() => {
    if (!focusKey || savingKey) return;
    menuRefs.current[focusKey]?.focus();
    setFocusKey(null);
  }, [focusKey, savingKey]);

  const loadDocumentSupports = async ({
    showLoader = true,
  }: {
    showLoader?: boolean;
  } = {}) => {
    try {
      if (showLoader) {
        setLoading(true);
      }
      const response = await crmApi.getDocumentSupports(expedienteId, undefined, personType);
      setPayload(response.data);
      setError(null);
      return response.data;
    } catch (loadError) {
      setError(getSafeCrmErrorMessage(loadError, 'No fue posible cargar los soportes.'));
      return null;
    } finally {
      if (showLoader) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    void loadDocumentSupports();
  }, [expedienteId, personType]);

  const items = payload?.items ?? [];

  const toggleHistory = (documentKey: string) => {
    setExpandedHistoryIds((current) => {
      const next = new Set(current);
      if (next.has(documentKey)) {
        next.delete(documentKey);
      } else {
        next.add(documentKey);
      }
      return next;
    });
  };

  const handleUpload = async (documentKey: string, file: File) => {
    try {
      setSavingKey(documentKey);
      const response = await crmApi.uploadDocumentSupport(
        expedienteId,
        documentKey,
        file,
        undefined,
        personType,
      );
      setPayload(response.data);
      setError(null);
      await onSaved?.();
      setFocusKey(documentKey);
    } catch (uploadError) {
      setError(getSafeCrmErrorMessage(uploadError, 'No fue posible subir el archivo.'));
    } finally {
      setSavingKey(null);
    }
  };

  const handleStatusChange = async (
    documentKey: string,
    versionId: string,
    status: DocumentReviewStatus,
  ) => {
    try {
      setSavingKey(`${documentKey}:${status}`);
      const response = await crmApi.updateDocumentSupportStatus(
        expedienteId,
        documentKey,
        versionId,
        {
          status,
        },
        undefined,
        personType,
      );
      setPayload(response.data);
      setError(null);
      await onSaved?.();
      setFocusKey(documentKey);
    } catch (statusError) {
      setError(
        getSafeCrmErrorMessage(statusError, 'No fue posible actualizar el estado del soporte.'),
      );
    } finally {
      setSavingKey(null);
    }
  };

  const handleDeleteVersion = async (
    documentKey: string,
    documentLabel: string,
    versionId: string,
    fileName: string | null,
  ) => {
    if (
      !(await confirm({
        title: 'Eliminar versión',
        description: `Archivo "${documentFileLabel(fileName)}" de ${documentLabel}. Si existe una versión previa, quedará activa de nuevo.`,
        confirmLabel: 'Eliminar versión',
        cancelLabel: 'Volver',
      }))
    ) {
      return;
    }

    try {
      setSavingKey(`delete:${documentKey}:${versionId}`);
      const response = await crmApi.deleteDocumentSupport(
        expedienteId,
        documentKey,
        versionId,
        undefined,
        personType,
      );
      const nextPayload = response.data ?? buildPayloadAfterDelete(payload, documentKey, versionId);

      if (nextPayload) {
        // La respuesta del borrado pasa a ser la fuente de verdad inmediata para evitar reintroducir estado obsoleto.
        setPayload(nextPayload);
      }

      setError(null);
      await onSaved?.();
    } catch (deleteError) {
      setError(
        getSafeCrmErrorMessage(deleteError, 'No fue posible eliminar la versión del soporte.'),
      );
    } finally {
      setSavingKey(null);
    }
  };

  // El ítem de menú desaparece al elegirlo: el foco vuelve a «Más» antes de actuar.
  const fromMenu = (documentKey: string, action: () => void) => () => {
    menuRefs.current[documentKey]?.focus();
    action();
  };

  return (
    <AsideCard section="document_support" title="Soportes" icon={FolderOpen} status={status}>
      {confirmation}
      {error ? (
        <Alert
          variant="error"
          density="compact"
          className="mb-2"
          action={
            payload ? undefined : (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void loadDocumentSupports()}
              >
                Reintentar
              </Button>
            )
          }
        >
          <AlertTitle>{error}</AlertTitle>
        </Alert>
      ) : null}
      {loading ? (
        <p role="status" className={MUTED}>
          Cargando soportes…
        </p>
      ) : (
        <ul aria-label="Soportes requeridos" className="-my-2 divide-y divide-line-subtle">
          {items.map((document: ExpedienteDocumentItem) => {
            const versions = document.versions ?? [];
            const current = versions[0];
            const historyOpen = expandedHistoryIds.has(document.key);
            const busy = getDocumentKeyFromSavingKey(savingKey) === document.key;
            const pickFile = () => inputRefs.current[document.key]?.click();

            return (
              <li key={document.key} className="py-2">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  {/* El ancho mínimo manda las acciones abajo antes que aplastar el texto. */}
                  <div className="min-w-36 flex-1">
                    <p className="text-sm font-medium text-iwana-primary dark:text-white/90">
                      {document.label}
                    </p>
                    {document.restricted ? (
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <Badge variant="neutral">Restringido</Badge>
                        <span className={HINT}>{DOCUMENT_SUPPORT_RESTRICTED_LABEL}</span>
                      </div>
                    ) : current ? (
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <Badge variant={getStatusVariant(current.status)}>
                          {getStatusLabel(current.status)}
                        </Badge>
                        <span
                          className={cn(HINT, 'max-w-full truncate')}
                          title={documentFileLabel(current.fileName)}
                        >
                          {documentFileLabel(current.fileName)}
                        </span>
                      </div>
                    ) : (
                      <p className={HINT}>Sin archivo · {document.hint}</p>
                    )}
                  </div>

                  {canManage && !document.restricted ? (
                    <input
                      ref={(node) => {
                        inputRefs.current[document.key] = node;
                      }}
                      type="file"
                      className="hidden"
                      aria-label={`Cargar documento para ${document.label}`}
                      accept=".pdf,.png,.jpg,.jpeg,.webp"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (!file) return;
                        void handleUpload(document.key, file);
                        event.target.value = '';
                      }}
                    />
                  ) : null}

                  <div className="ml-auto flex items-center gap-2 empty:hidden">
                    {!current ? (
                      canManage && !document.restricted ? (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          loading={savingKey === document.key}
                          disabled={busy}
                          aria-label={`Subir ${document.label}`}
                          onClick={pickFile}
                        >
                          Subir
                        </Button>
                      ) : null
                    ) : (
                      <>
                        {canManage && current.status === 'UPLOADED' ? (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            loading={savingKey === `${document.key}:APPROVED`}
                            disabled={busy}
                            aria-label={`Aprobar ${document.label}`}
                            onClick={() =>
                              void handleStatusChange(document.key, current.id, 'APPROVED')
                            }
                          >
                            Aprobar
                          </Button>
                        ) : null}
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              ref={(node) => {
                                menuRefs.current[document.key] = node;
                              }}
                              type="button"
                              variant="ghost"
                              size="sm"
                              loading={busy && savingKey !== `${document.key}:APPROVED`}
                              aria-label={`Más acciones de ${document.label}`}
                            >
                              Más
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent>
                            {current.downloadUrl ? (
                              <DropdownMenuItem asChild>
                                <a href={current.downloadUrl} target="_blank" rel="noreferrer">
                                  Ver archivo
                                </a>
                              </DropdownMenuItem>
                            ) : null}
                            {canManage ? (
                              <>
                                <DropdownMenuItem
                                  disabled={busy}
                                  onClick={fromMenu(document.key, pickFile)}
                                >
                                  Reemplazar
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  disabled={busy}
                                  onClick={fromMenu(document.key, () => {
                                    void handleStatusChange(document.key, current.id, 'OBSERVED');
                                  })}
                                >
                                  Observar
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  disabled={busy}
                                  onClick={fromMenu(document.key, () => {
                                    void handleStatusChange(document.key, current.id, 'REJECTED');
                                  })}
                                >
                                  Rechazar
                                </DropdownMenuItem>
                              </>
                            ) : null}
                            <DropdownMenuItem
                              onClick={fromMenu(document.key, () => toggleHistory(document.key))}
                            >
                              {historyOpen
                                ? 'Ocultar historial'
                                : `Ver historial (${versions.length})`}
                            </DropdownMenuItem>
                            {canManage ? (
                              <DropdownMenuItem
                                variant="danger"
                                disabled={busy}
                                aria-label={`Eliminar versión actual de ${document.label}`}
                                onClick={fromMenu(document.key, () => {
                                  void handleDeleteVersion(
                                    document.key,
                                    document.label,
                                    current.id,
                                    current.fileName,
                                  );
                                })}
                              >
                                Eliminar
                              </DropdownMenuItem>
                            ) : null}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </>
                    )}
                  </div>
                </div>

                {historyOpen ? (
                  <div className="mt-3 border-t border-line-subtle pt-3">
                    <Timeline
                      label={`Historial de versiones de ${document.label}`}
                      empty={
                        <p className={HINT}>No hay versiones registradas para este soporte.</p>
                      }
                      items={versions.map(
                        (version, index): TimelineItem => ({
                          id: version.id,
                          title: `V${versions.length - index} · ${documentFileLabel(version.fileName)}`,
                          at: version.uploadedAt,
                          detail: (
                            <span className="flex flex-wrap items-center gap-2">
                              <span>{version.uploadedBy}</span>
                              <Badge variant={getStatusVariant(version.status)}>
                                {getStatusLabel(version.status)}
                              </Badge>
                              {version.note ? (
                                <span className={HINT}>Nota: {version.note}</span>
                              ) : null}
                            </span>
                          ),
                          action: (
                            <span className="flex flex-wrap items-center gap-2">
                              <Button type="button" variant="secondary" size="sm" asChild>
                                <a href={version.downloadUrl} target="_blank" rel="noreferrer">
                                  Abrir
                                </a>
                              </Button>
                              {canManage ? (
                                <Button
                                  type="button"
                                  variant="softDestructive"
                                  size="sm"
                                  loading={savingKey === `delete:${document.key}:${version.id}`}
                                  disabled={busy}
                                  aria-label={`Eliminar versión ${versions.length - index} de ${document.label}`}
                                  onClick={() =>
                                    void handleDeleteVersion(
                                      document.key,
                                      document.label,
                                      version.id,
                                      version.fileName,
                                    )
                                  }
                                >
                                  Eliminar
                                </Button>
                              ) : null}
                            </span>
                          ),
                        }),
                      )}
                    />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </AsideCard>
  );
}
