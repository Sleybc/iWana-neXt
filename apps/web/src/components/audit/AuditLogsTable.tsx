'use client';

// Tabla principal del historial — modos Lectura / Detalle (DS-A-TABLE).
import React, { type Ref, useMemo, useState } from 'react';
import {
  Alert,
  AlertDescription,
  Button,
  DatePicker,
  EmptyState,
  Panel,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableSkeletonRows,
} from '@iwana/ui';
import { AuditRowBasic } from './AuditRowBasic';
import type { AuditBasicEntry } from './AuditRowBasic';
import { AuditRowTechnical } from './AuditRowTechnical';
import type { AuditTechnicalEntry } from './AuditRowTechnical';
import { actionLabel } from './helpers/actionLabel';
import type { AuditLogEntry } from '@/lib/api-client';
import { PLATFORM_PAGE_SIZE_OPTIONS } from '@/lib/platform-page-size';
import { PLATFORM_UI_COPY } from '@/lib/platform-ui-copy';

export type BaseAuditEntry = Pick<
  AuditLogEntry,
  | 'id'
  | 'action'
  | 'entityType'
  | 'entityId'
  | 'userId'
  | 'actor'
  | 'ipAddress'
  | 'userAgent'
  | 'requestId'
  | 'oldValue'
  | 'newValue'
  | 'createdAt'
>;

/** @deprecated CA-AUD-09: el resumen ya no empuja severity/actionSet. */
export interface TableFilters {
  action?: string | undefined;
  dateFrom?: string | undefined;
  dateTo?: string | undefined;
  actionSet?: string[] | undefined;
  severity?: 'critical' | 'medium' | 'info' | undefined;
}

interface AuditLogsTableProps {
  entries?: BaseAuditEntry[];
  isLoading: boolean;
  hasNextPage: boolean;
  hasPrevPage: boolean;
  onNext: () => void;
  onPrev: () => void;
  viewMode: 'basic' | 'technical';
  onViewModeChange: (mode: 'basic' | 'technical') => void;
  /** @deprecated Ignorado — CA-AUD-09. */
  externalFilters?: TableFilters | undefined;
  companyName?: string | undefined;
  pageIndex: number;
  pageSize: number;
  onPageSizeChange: (value: number) => void;
  actionFilter?: string;
  dateFrom?: string;
  dateTo?: string;
  onActionFilterChange?: (value: string) => void;
  onDateFromChange?: (value: string) => void;
  onDateToChange?: (value: string) => void;
  onExportCsv?: () => Promise<{ truncated: boolean } | void> | { truncated: boolean } | void;
  /** Título de tabla para foco CA-AUD-09. */
  titleRef?: Ref<HTMLHeadingElement>;
  titleId?: string;
  /**
   * Empty C: lote del resumen evaluado pero preset sin coincidencias.
   * Tiene prioridad sobre empty de filtros servidor / parque.
   */
  emptySummaryPreset?: boolean;
  /**
   * Con preset activo: ocultar controles de pager (DS-A-TABLE v1.2).
   */
  summaryPresetActive?: boolean;
}

const ACTION_FILTER_OPTIONS = [
  { value: '', label: PLATFORM_UI_COPY.audit.allActions },
  { value: 'CREATE', label: actionLabel('CREATE') },
  { value: 'UPDATE', label: actionLabel('UPDATE') },
  { value: 'DELETE', label: actionLabel('DELETE') },
  { value: 'LOGIN', label: actionLabel('LOGIN') },
  { value: 'LOGOUT', label: actionLabel('LOGOUT') },
  { value: 'LOGIN_FAILED', label: actionLabel('LOGIN_FAILED') },
  { value: 'MFA_ENABLED', label: actionLabel('MFA_ENABLED') },
  { value: 'MFA_DISABLED', label: actionLabel('MFA_DISABLED') },
  { value: 'TENANT_SUSPENDED', label: actionLabel('TENANT_SUSPENDED') },
  { value: 'TENANT_ACTIVATED', label: actionLabel('TENANT_ACTIVATED') },
];

function auditEmptyCopy(hasFilters: boolean, emptySummaryPreset: boolean) {
  const copy = PLATFORM_UI_COPY.audit;
  if (emptySummaryPreset) {
    return { title: copy.emptySummaryPreset, hint: copy.emptySummaryPresetHint };
  }
  return hasFilters
    ? { title: copy.emptyFiltered, hint: copy.emptyFilteredHint }
    : { title: copy.emptyPark, hint: copy.emptyParkHint };
}

function toDateFromLocalDateValue(value: string): Date | undefined {
  if (!value) return undefined;
  const [year, month, day] = value.split('-').map(Number);
  if (!year || !month || !day) return undefined;
  return new Date(year, month - 1, day);
}

function toLocalDateValue(date: Date | undefined): string {
  if (!date) return '';
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function AuditLogsTable({
  entries = [],
  isLoading,
  hasNextPage,
  hasPrevPage,
  onNext,
  onPrev,
  viewMode,
  onViewModeChange,
  companyName,
  pageIndex,
  pageSize,
  onPageSizeChange,
  actionFilter: controlledAction,
  dateFrom: controlledDateFrom,
  dateTo: controlledDateTo,
  onActionFilterChange,
  onDateFromChange,
  onDateToChange,
  onExportCsv,
  titleRef,
  titleId = 'audit-table-title',
  emptySummaryPreset = false,
  summaryPresetActive = false,
}: AuditLogsTableProps) {
  const [internalAction, setInternalAction] = useState(controlledAction ?? '');
  const [internalDateFrom, setInternalDateFrom] = useState(controlledDateFrom ?? '');
  const [internalDateTo, setInternalDateTo] = useState(controlledDateTo ?? '');
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportTruncated, setExportTruncated] = useState(false);

  const actionFilter = onActionFilterChange ? (controlledAction ?? '') : internalAction;
  const dateFrom = onDateFromChange ? (controlledDateFrom ?? '') : internalDateFrom;
  const dateTo = onDateToChange ? (controlledDateTo ?? '') : internalDateTo;

  const setActionFilter = onActionFilterChange ?? setInternalAction;
  const setDateFrom = onDateFromChange ?? setInternalDateFrom;
  const setDateTo = onDateToChange ?? setInternalDateTo;

  const hasServerFilters = Boolean(actionFilter || dateFrom || dateTo);
  const showTechnicalMeta = viewMode === 'technical';

  function handleRowToggle(id: string) {
    setExpandedRowId((prev) => (prev === id ? null : id));
  }

  async function handleExportCsv() {
    if (!onExportCsv || isExporting) return;
    setIsExporting(true);
    setExportError(null);
    setExportTruncated(false);
    try {
      const result = await onExportCsv();
      if (result?.truncated) {
        setExportTruncated(true);
      }
    } catch {
      setExportError(PLATFORM_UI_COPY.audit.downloadError);
    } finally {
      setIsExporting(false);
    }
  }

  const rowCountLabel = useMemo(() => {
    if (isLoading) return 'Cargando…';
    return `${entries.length} cambio${entries.length !== 1 ? 's' : ''} · Página ${pageIndex}`;
  }, [entries.length, isLoading, pageIndex]);

  const empty = auditEmptyCopy(hasServerFilters, emptySummaryPreset);
  const columnCount = showTechnicalMeta ? 8 : 1;
  const emptyRow = (
    <TableRow>
      <TableCell colSpan={columnCount}>
        <EmptyState variant="embedded" title={empty.title} message={empty.hint} />
      </TableCell>
    </TableRow>
  );

  return (
    <Panel
      title={PLATFORM_UI_COPY.audit.tableTitle}
      {...(titleRef ? { titleRef } : {})}
      padding="none"
      className="overflow-hidden"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
            {rowCountLabel}
          </p>
          {summaryPresetActive ? null : (
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                  {PLATFORM_UI_COPY.audit.pageSizeLabel}
                </span>
                <div className="w-[5.5rem]">
                  <Select
                    id={companyName ? 'tenant-audit-page-size' : 'platform-audit-page-size'}
                    options={PLATFORM_PAGE_SIZE_OPTIONS.map((size) => ({
                      value: String(size),
                      label: String(size),
                    }))}
                    value={String(pageSize)}
                    onChange={(event) => {
                      const next = Number.parseInt(event.target.value, 10);
                      if (Number.isFinite(next)) onPageSizeChange(next);
                    }}
                    disabled={isLoading}
                    aria-label={PLATFORM_UI_COPY.audit.pageSizeLabel}
                  />
                </div>
              </div>
              <Button
                type="button"
                variant="secondary"
                size="lg"
                onClick={onPrev}
                disabled={!hasPrevPage || isLoading}
              >
                ← Anterior
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="lg"
                onClick={onNext}
                disabled={!hasNextPage || isLoading}
              >
                Siguiente →
              </Button>
            </div>
          )}
        </div>
      }
    >
      <div className="flex flex-wrap items-center gap-3 border-b border-line-subtle p-4">
        <div className="flex shrink-0 gap-2" role="group" aria-label="Modo de vista">
          <Button
            type="button"
            variant={viewMode === 'basic' ? 'primary' : 'secondary'}
            size="lg"
            onClick={() => onViewModeChange('basic')}
            aria-pressed={viewMode === 'basic'}
          >
            {PLATFORM_UI_COPY.audit.modeReading}
          </Button>
          <Button
            type="button"
            variant={viewMode === 'technical' ? 'primary' : 'secondary'}
            size="lg"
            onClick={() => onViewModeChange('technical')}
            aria-pressed={viewMode === 'technical'}
          >
            {PLATFORM_UI_COPY.audit.modeDetail}
          </Button>
        </div>

        <div className="w-full sm:w-[220px]">
          <Select
            id="audit-action-filter"
            options={ACTION_FILTER_OPTIONS}
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            aria-label="Filtrar por acción"
            title="Filtrar por acción"
          />
        </div>
        <div className="w-full sm:w-[180px]">
          <DatePicker
            size="lg"
            id="audit-date-from"
            value={toDateFromLocalDateValue(dateFrom)}
            onChange={(date) => setDateFrom(toLocalDateValue(date))}
            placeholder="Fecha desde"
          />
        </div>
        <div className="w-full sm:w-[180px]">
          <DatePicker
            size="lg"
            id="audit-date-to"
            value={toDateFromLocalDateValue(dateTo)}
            onChange={(date) => setDateTo(toLocalDateValue(date))}
            placeholder="Fecha hasta"
          />
        </div>

        <Button
          type="button"
          variant="secondary"
          size="lg"
          className="ml-auto"
          onClick={() => void handleExportCsv()}
          disabled={!onExportCsv}
          loading={isExporting}
          aria-describedby={`${titleId}-download-scope`}
        >
          {isExporting ? PLATFORM_UI_COPY.audit.downloading : PLATFORM_UI_COPY.audit.download}
        </Button>
        <p
          id={`${titleId}-download-scope`}
          className="w-full text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400"
        >
          {PLATFORM_UI_COPY.audit.downloadScope}
          {summaryPresetActive ? ` ${PLATFORM_UI_COPY.audit.downloadScopeSummary}` : null}
        </p>
      </div>

      {exportError ? (
        <div className="border-b border-line-subtle px-4 py-3">
          <Alert variant="error">
            <AlertDescription>{exportError}</AlertDescription>
          </Alert>
        </div>
      ) : null}

      {exportTruncated ? (
        <div className="border-b border-line-subtle px-4 py-3">
          <Alert variant="warning">
            <AlertDescription>{PLATFORM_UI_COPY.audit.downloadTruncated}</AlertDescription>
          </Alert>
        </div>
      ) : null}

      <Table
        caption={PLATFORM_UI_COPY.audit.tableTitle}
        busy={isLoading}
        busyLabel="Cargando cambios…"
      >
        {viewMode === 'technical' ? (
          <TableHeader>
            <TableRow>
              <TableHead>Fecha</TableHead>
              <TableHead>Evento</TableHead>
              <TableHead>Registro afectado</TableHead>
              <TableHead>Quién</TableHead>
              <TableHead>Origen</TableHead>
              <TableHead>Cliente</TableHead>
              <TableHead>Trazabilidad</TableHead>
              <TableHead>
                <span className="sr-only">Expandir</span>
              </TableHead>
            </TableRow>
          </TableHeader>
        ) : null}
        <TableBody>
          {isLoading ? (
            <TableSkeletonRows columns={columnCount} rows={5} />
          ) : entries.length === 0 ? (
            emptyRow
          ) : viewMode === 'technical' ? (
            entries.map((entry) => (
              <AuditRowTechnical
                key={entry.id}
                entry={entry as AuditTechnicalEntry}
                expanded={expandedRowId === entry.id}
                onToggle={() => handleRowToggle(entry.id)}
                showTechnicalMeta={showTechnicalMeta}
              />
            ))
          ) : (
            entries.map((entry) => (
              <AuditRowBasic
                key={entry.id}
                entry={entry as AuditBasicEntry}
                expanded={expandedRowId === entry.id}
                onToggle={() => handleRowToggle(entry.id)}
                companyName={companyName}
                showTechnicalMeta={false}
              />
            ))
          )}
        </TableBody>
      </Table>
    </Panel>
  );
}
