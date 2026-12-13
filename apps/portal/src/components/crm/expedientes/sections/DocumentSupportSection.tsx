'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { AccessPermissionKey } from '@iwana/shared';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  DescriptionItem,
  DescriptionList,
  FormStatus,
  Timeline,
  Tooltip,
  type TimelineItem,
} from '@iwana/ui';
import { CheckCircle2, Eye, FileBadge2, FileText, Loader2, Trash2, Upload } from 'lucide-react';
import {
  crmApi,
  type DocumentReviewStatus,
  type ExpedienteDocumentItem,
  type ExpedienteDocumentSupportResponse,
} from '@/lib/api-client';
import { usePortalConfirmation } from '@/components/shared/use-portal-confirmation';
import { usePermissions } from '@/components/access-control/permissions-context';
import { getSafeCrmErrorMessage } from '../crm-error-message';
import {
  DOCUMENT_SUPPORT_RESTRICTED_LABEL,
  documentFileLabel,
} from '@/components/crm/document-support-access';

interface DocumentSupportSectionProps {
  expedienteId: string;
  personType?: string | null;
  onSaved?: () => void | Promise<void>;
}

function isLegalEntityPersonType(value: string | null | undefined): boolean {
  const normalized = String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '_');

  return (
    normalized === 'PERSONA_JURIDICA' ||
    normalized === 'JURIDICA' ||
    normalized === 'PERSONAJURIDICA' ||
    normalized === 'TIPO_PERSONA_JURIDICA'
  );
}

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
      return 'Cargado';
    default:
      return 'Pendiente';
  }
}

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat('es-CO', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
}

function getSummaryVariant(
  blockStatus: ExpedienteDocumentSupportResponse['summary']['blockStatus'],
) {
  if (blockStatus === 'COMPLETO') return 'success';
  if (blockStatus === 'OBSERVADO') return 'warning';
  if (blockStatus === 'EN_REVISION') return 'info';
  return 'neutral';
}

function getSummaryLabel(blockStatus: ExpedienteDocumentSupportResponse['summary']['blockStatus']) {
  if (blockStatus === 'COMPLETO') return 'Completo';
  if (blockStatus === 'OBSERVADO') return 'Observado';
  if (blockStatus === 'EN_REVISION') return 'En revisión';
  return 'Pendiente';
}

function buildLocalDocumentSummary(
  items: ExpedienteDocumentItem[],
): ExpedienteDocumentSupportResponse['summary'] {
  const requiredCount = items.length;
  const uploadedCount = items.filter((item) => item.versions.length > 0).length;
  const approvedCount = items.filter((item) => item.versions[0]?.status === 'APPROVED').length;
  const hasObservedVersion = items.some((item) => {
    const currentVersion = item.versions[0];
    return currentVersion?.status === 'OBSERVED' || currentVersion?.status === 'REJECTED';
  });

  if (requiredCount > 0 && approvedCount === requiredCount) {
    return { requiredCount, uploadedCount, approvedCount, blockStatus: 'COMPLETO' };
  }

  if (hasObservedVersion) {
    return { requiredCount, uploadedCount, approvedCount, blockStatus: 'OBSERVADO' };
  }

  if (uploadedCount > 0) {
    return { requiredCount, uploadedCount, approvedCount, blockStatus: 'EN_REVISION' };
  }

  return { requiredCount, uploadedCount, approvedCount, blockStatus: 'PENDIENTE' };
}

function buildPayloadAfterDelete(
  currentPayload: ExpedienteDocumentSupportResponse | null,
  documentKey: string,
  versionId: string,
): ExpedienteDocumentSupportResponse | null {
  if (!currentPayload) {
    return null;
  }

  const items = currentPayload.items.map((item) =>
    item.key === documentKey
      ? {
          ...item,
          versions: item.versions.filter((version) => version.id !== versionId),
        }
      : item,
  );

  return {
    ...currentPayload,
    items,
    summary: buildLocalDocumentSummary(items),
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
}: DocumentSupportSectionProps) {
  const { confirm, confirmation } = usePortalConfirmation();
  const canManage = usePermissions().hasPermission(AccessPermissionKey.CRM_EXPEDIENTES_MANAGE);
  const inputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const [expandedHistoryIds, setExpandedHistoryIds] = useState<Set<string>>(new Set());
  const [payload, setPayload] = useState<ExpedienteDocumentSupportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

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
  const summary = payload?.summary ?? {
    requiredCount: 0,
    uploadedCount: 0,
    approvedCount: 0,
    blockStatus: 'PENDIENTE' as const,
  };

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

  const orderedItems = useMemo(() => items, [items]);

  if (loading) {
    return (
      <Card density="compact">
        <CardContent>
          <div className="flex items-center gap-3 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
            <Loader2 className="size-4 animate-spin text-iwana-primary" aria-hidden="true" />
            Cargando soportes documentales de la oportunidad.
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-5">
      {confirmation}
      <FormStatus status={error ? 'error' : 'idle'} message={error ?? undefined} />

      <Card variant="soft">
        <CardContent className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
          <div>
            <p className="text-sm font-semibold text-iwana-primary dark:text-white/90">
              Soportes requeridos para{' '}
              {isLegalEntityPersonType(personType) ? 'persona jurídica' : 'persona natural'}
            </p>
            <p className="mt-1 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
              El equipo interno carga, reemplaza y revisa cada soporte. El historial conserva
              versiones previas para auditoría operativa.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="primary">
              {summary.uploadedCount} de {summary.requiredCount} cargados
            </Badge>
            <Badge variant={getSummaryVariant(summary.blockStatus)}>
              {getSummaryLabel(summary.blockStatus)}
            </Badge>
            <Badge variant="success">{summary.approvedCount} aprobados</Badge>
          </div>
        </CardContent>
      </Card>

      <div className="space-y-4">
        {orderedItems.map((document: ExpedienteDocumentItem) => {
          const versions = document.versions ?? [];
          const currentVersion = versions[0];
          const currentStatus = currentVersion?.status ?? 'PENDING';
          const isHistoryOpen = expandedHistoryIds.has(document.key);
          const isDocumentBusy = getDocumentKeyFromSavingKey(savingKey) === document.key;

          return (
            <Card key={document.key}>
              <CardContent className="space-y-4">
                <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="grid size-9 place-items-center rounded-xl bg-iwana-secondary-100 text-iwana-secondary-700 dark:bg-iwana-secondary-900/30 dark:text-iwana-secondary-300">
                        <FileBadge2 className="size-4" aria-hidden="true" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-iwana-primary dark:text-white/90">
                          {document.label}
                        </p>
                        <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                          {document.hint}
                        </p>
                      </div>
                      {document.restricted ? (
                        <Badge variant="neutral">Restringido</Badge>
                      ) : (
                        <Badge variant={getStatusVariant(currentStatus)}>
                          {getStatusLabel(currentStatus)}
                        </Badge>
                      )}
                    </div>

                    <Card variant="soft" density="compact" className="mt-4">
                      <CardContent>
                        {currentVersion ? (
                          <DescriptionList columns={1}>
                            <DescriptionItem label="Archivo actual">
                              <span className="block truncate">
                                {documentFileLabel(currentVersion.fileName)}
                              </span>
                            </DescriptionItem>
                            <DescriptionItem label="Última carga">
                              {formatDateTime(currentVersion.uploadedAt)}
                            </DescriptionItem>
                            <DescriptionItem label="Responsable">
                              {currentVersion.uploadedBy}
                            </DescriptionItem>
                          </DescriptionList>
                        ) : (
                          <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                            {document.restricted
                              ? DOCUMENT_SUPPORT_RESTRICTED_LABEL
                              : 'Aún no se ha cargado un archivo para este requisito.'}
                          </p>
                        )}
                      </CardContent>
                    </Card>
                  </div>

                  <div className="flex w-full flex-col gap-2 lg:w-auto lg:min-w-[220px]">
                    {canManage ? (
                      <>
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
                            if (!file) {
                              return;
                            }
                            void handleUpload(document.key, file);
                            event.target.value = '';
                          }}
                        />

                        <Button
                          type="button"
                          variant="primary"
                          size="sm"
                          loading={savingKey === document.key}
                          disabled={isDocumentBusy}
                          onClick={() => inputRefs.current[document.key]?.click()}
                        >
                          <Upload aria-hidden="true" />
                          {currentVersion ? 'Reemplazar archivo' : 'Subir archivo'}
                        </Button>
                      </>
                    ) : null}

                    {currentVersion?.downloadUrl ? (
                      <Button type="button" variant="secondary" size="sm" asChild>
                        <a href={currentVersion.downloadUrl} target="_blank" rel="noreferrer">
                          <Eye aria-hidden="true" />
                          Ver archivo
                        </a>
                      </Button>
                    ) : null}

                    {canManage ? (
                      <Tooltip label={`Eliminar versión actual de ${document.label}`} side="top">
                        <Button
                          type="button"
                          variant="softDestructive"
                          size="sm"
                          loading={
                            currentVersion
                              ? savingKey === `delete:${document.key}:${currentVersion.id}`
                              : false
                          }
                          disabled={!currentVersion || isDocumentBusy}
                          aria-label={`Eliminar versión actual de ${document.label}`}
                          onClick={() =>
                            currentVersion &&
                            void handleDeleteVersion(
                              document.key,
                              document.label,
                              currentVersion.id,
                              currentVersion.fileName,
                            )
                          }
                        >
                          <Trash2 aria-hidden="true" />
                          Eliminar archivo
                        </Button>
                      </Tooltip>
                    ) : null}

                    {canManage ? (
                      <div className="grid grid-cols-3 gap-2 pt-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          loading={savingKey === `${document.key}:OBSERVED`}
                          disabled={!currentVersion || isDocumentBusy}
                          onClick={() =>
                            currentVersion &&
                            void handleStatusChange(document.key, currentVersion.id, 'OBSERVED')
                          }
                        >
                          Observar
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          loading={savingKey === `${document.key}:APPROVED`}
                          disabled={!currentVersion || isDocumentBusy}
                          onClick={() =>
                            currentVersion &&
                            void handleStatusChange(document.key, currentVersion.id, 'APPROVED')
                          }
                        >
                          Aprobar
                        </Button>
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          loading={savingKey === `${document.key}:REJECTED`}
                          disabled={!currentVersion || isDocumentBusy}
                          onClick={() =>
                            currentVersion &&
                            void handleStatusChange(document.key, currentVersion.id, 'REJECTED')
                          }
                        >
                          Rechazar
                        </Button>
                      </div>
                    ) : null}

                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      onClick={() => toggleHistory(document.key)}
                    >
                      <FileText aria-hidden="true" />
                      {isHistoryOpen ? 'Ocultar historial' : `Ver historial (${versions.length})`}
                    </Button>
                  </div>
                </div>

                {isHistoryOpen ? (
                  <div className="border-t border-line-subtle pt-4">
                    <Timeline
                      label={`Historial de versiones de ${document.label}`}
                      empty={
                        <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                          No hay versiones previas registradas para este soporte.
                        </p>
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
                                <span className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                                  Nota: {version.note}
                                </span>
                              ) : null}
                            </span>
                          ),
                          action: (
                            <span className="flex flex-wrap items-center gap-2">
                              <Button type="button" variant="secondary" size="sm" asChild>
                                <a href={version.downloadUrl} target="_blank" rel="noreferrer">
                                  <Eye aria-hidden="true" />
                                  Abrir
                                </a>
                              </Button>
                              <Tooltip
                                label={`Eliminar versión ${versions.length - index} de ${document.label}`}
                                side="top"
                              >
                                <Button
                                  type="button"
                                  variant="softDestructive"
                                  size="sm"
                                  loading={savingKey === `delete:${document.key}:${version.id}`}
                                  disabled={isDocumentBusy}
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
                              </Tooltip>
                            </span>
                          ),
                        }),
                      )}
                    />
                  </div>
                ) : null}
              </CardContent>
            </Card>
          );
        })}
      </div>

      <Alert variant="neutral" density="compact" live="off" icon={<CheckCircle2 />}>
        Usa Aprobado cuando el soporte sea legible y vigente. Marca Observado si requiere corrección
        y Rechazado cuando el archivo no sea válido para continuar la oportunidad.
      </Alert>
    </div>
  );
}
