'use client';

// Panel expandido — diffs de producto; metadata solo en modo Detalle (CA-AUD-10).
import React from 'react';
import {
  auditChanges,
  renderValue,
  formatFieldName,
  abbreviateUserAgent,
} from './helpers/computeDiff';
import { shouldOmitAuditFieldInReading } from '@/lib/platform-audit-vocabulary';
import { toneTextVariants } from '@iwana/ui';
import { PLATFORM_UI_COPY } from '@/lib/platform-ui-copy';
import { CopyValue } from './CopyValue';

interface AuditExpandedDetailsProps {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  userId: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  requestId: string | null;
  createdAt: string;
  oldValue: Record<string, unknown> | null;
  newValue: Record<string, unknown> | null;
  changedFields?: string[] | null | undefined;
  /** Solo en modo Detalle: IP, UUID, UTC, etc. */
  showTechnicalMeta?: boolean;
  fieldMode?: 'reading' | 'detail';
}

function MetaRow({
  label,
  value,
  mono = false,
  copyable = false,
}: {
  label: string;
  value: string;
  mono?: boolean;
  copyable?: boolean;
}) {
  if (!value || value === '—') return null;
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="min-w-[100px] shrink-0 text-iwana-neutral-700 dark:text-iwana-neutral-400">
        {label}
      </span>
      <span
        className={`break-all text-iwana-primary dark:text-white/90 ${mono ? 'font-mono text-xs' : ''}`}
      >
        {value}
        {copyable ? <CopyValue value={value} label="Copiar al portapapeles" /> : null}
      </span>
    </div>
  );
}

export function AuditExpandedDetails({
  id,
  action,
  entityType,
  entityId,
  userId,
  ipAddress,
  userAgent,
  requestId,
  createdAt,
  oldValue,
  newValue,
  changedFields,
  showTechnicalMeta = false,
  fieldMode = 'detail',
}: AuditExpandedDetailsProps) {
  const rawDiff = auditChanges(oldValue, newValue, changedFields);
  const diff =
    fieldMode === 'reading'
      ? rawDiff.filter((d) => !shouldOmitAuditFieldInReading(d.field))
      : rawDiff;

  const valueOf = (value: unknown, field: string) =>
    renderValue(value, { field, entityType, mode: fieldMode });

  return (
    <div className="space-y-4 px-6 py-4">
      {action === 'UPDATE' ? (
        <div>
          <p className="mb-2 text-xs font-semibold tracking-wide text-iwana-neutral-700 dark:text-iwana-neutral-400 uppercase">
            Cambios ({diff.length} campo{diff.length !== 1 ? 's' : ''} modificado
            {diff.length !== 1 ? 's' : ''})
          </p>
          {diff.length > 0 ? (
            <div className="space-y-1.5">
              {diff.map(({ field, old: oldVal, new: newVal }) => {
                const label = formatFieldName(field, { mode: fieldMode });
                if (!label) return null;
                return (
                  <div
                    key={field}
                    className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-white px-3 py-2 text-xs dark:bg-dark-surface-2"
                  >
                    <span className="min-w-[130px] font-medium text-iwana-neutral-800 dark:text-iwana-neutral-300">
                      {label}
                    </span>
                    {changedFields && newVal === undefined ? (
                      <span className="text-iwana-neutral-700 dark:text-iwana-neutral-400">
                        {PLATFORM_UI_COPY.audit.valueNotRecorded}
                      </span>
                    ) : (
                      <>
                        {/* Con lista y sin valor anterior no se inventa un «antes». */}
                        {changedFields && oldVal === undefined ? null : (
                          <>
                            <span
                              className={`max-w-[180px] truncate line-through ${toneTextVariants({ tone: 'error' })}`}
                            >
                              {valueOf(oldVal, field)}
                            </span>
                            <span className="shrink-0 text-iwana-neutral-700 dark:text-iwana-neutral-400">
                              →
                            </span>
                          </>
                        )}
                        <span
                          className={`max-w-[180px] truncate ${toneTextVariants({ tone: 'success' })}`}
                        >
                          {valueOf(newVal, field)}
                        </span>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400 italic">
              {PLATFORM_UI_COPY.audit.noChanges}
            </p>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {oldValue ? (
            <div>
              <p className="mb-2 text-xs font-semibold tracking-wide text-iwana-neutral-700 dark:text-iwana-neutral-400 uppercase">
                Valor anterior
              </p>
              <div className="space-y-1 rounded-lg bg-white p-3 text-xs dark:bg-dark-surface-2">
                {Object.entries(oldValue)
                  .filter(([k]) =>
                    fieldMode === 'reading' ? !shouldOmitAuditFieldInReading(k) : true,
                  )
                  .slice(0, 12)
                  .map(([k, v]) => {
                    const label = formatFieldName(k, { mode: fieldMode });
                    if (!label) return null;
                    return (
                      <div key={k} className="flex flex-wrap gap-x-2">
                        <span className="min-w-[100px] font-medium text-iwana-neutral-800 dark:text-iwana-neutral-300">
                          {label}:
                        </span>
                        <span className="min-w-0 wrap-anywhere text-iwana-primary dark:text-white/90">
                          {valueOf(v, k)}
                        </span>
                      </div>
                    );
                  })}
              </div>
            </div>
          ) : null}
          {newValue ? (
            <div>
              <p className="mb-2 text-xs font-semibold tracking-wide text-iwana-neutral-700 dark:text-iwana-neutral-400 uppercase">
                Valor nuevo
              </p>
              <div className="space-y-1 rounded-lg bg-white p-3 text-xs dark:bg-dark-surface-2">
                {Object.entries(newValue)
                  .filter(([k]) =>
                    fieldMode === 'reading' ? !shouldOmitAuditFieldInReading(k) : true,
                  )
                  .slice(0, 12)
                  .map(([k, v]) => {
                    const label = formatFieldName(k, { mode: fieldMode });
                    if (!label) return null;
                    return (
                      <div key={k} className="flex flex-wrap gap-x-2">
                        <span className="min-w-[100px] font-medium text-iwana-neutral-800 dark:text-iwana-neutral-300">
                          {label}:
                        </span>
                        <span className="min-w-0 wrap-anywhere text-iwana-primary dark:text-white/90">
                          {valueOf(v, k)}
                        </span>
                      </div>
                    );
                  })}
              </div>
            </div>
          ) : null}
        </div>
      )}

      {showTechnicalMeta ? (
        <div className="border-t border-line-subtle pt-3">
          <div className="space-y-1">
            <MetaRow label="ID de registro" value={id} mono copyable />
            <MetaRow label="ID de solicitud" value={requestId ?? '—'} mono copyable />
            <MetaRow label="ID de entidad" value={entityId ?? '—'} mono copyable />
            <MetaRow
              label="ID de persona"
              value={userId ?? 'Sistema'}
              mono
              copyable={Boolean(userId)}
            />
            <MetaRow label="IP" value={ipAddress ?? '—'} />
            <MetaRow label="Cliente" value={abbreviateUserAgent(userAgent)} />
            <MetaRow label="Fecha UTC" value={new Date(createdAt).toISOString()} mono />
          </div>
        </div>
      ) : null}
    </div>
  );
}
