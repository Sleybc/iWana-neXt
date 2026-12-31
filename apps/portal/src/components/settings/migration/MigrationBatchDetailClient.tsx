'use client';

import Link from 'next/link';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  ConfirmDialog,
  Panel,
  SkeletonBlock,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  PageHeader,
  formatInt,
} from '@iwana/ui';
import { ArrowLeft } from 'lucide-react';
import {
  MIGRATION_ENTITIES,
  type MigrationAuthorsRefreshResult,
  type MigrationBatchReport,
  type MigrationEntity,
  type MigrationPendingValue,
  type MigrationRejectionReason,
  type MigrationRevertBlocker,
  type MigrationTicketAttachmentSkipReason,
} from '@iwana/shared';
import { formatBillingMoney } from '@/components/billing/billing-copy';
import { migrationApi } from '@/lib/api-client';
import {
  MIGRATION_COPY,
  MIGRATION_ENTITY_LABELS,
  MIGRATION_FILE_REJECTION_LABELS,
  MIGRATION_OBSERVATION_LABELS,
  MIGRATION_TASK_FIGURE_LABELS,
  MIGRATION_TASK_OBSERVATIONS,
  MIGRATION_REJECTION_REASON_LABELS,
  MIGRATION_REVERT_BLOCK_LABELS,
  MIGRATION_SETTINGS_HREF,
  MIGRATION_TICKET_ATTACHMENT_SKIP_LABELS,
  availablePostponeDays,
  hasSuppressedPerson,
  externalClientLabel,
  endWithPeriod,
  formatMigrationDate,
  formatPurgeDay,
  isPurgeSoon,
  migrationBatchStatusPresentation,
  migrationErrorMessage,
  purgeDeadlineSentence,
  purgeLossSentence,
  revertBlockedDetail,
  revertBlockersFromError,
} from './migration-labels';
import { MigrationMappingEditor } from './MigrationMappingEditor';
import { MigrationPostponePurgeDialog } from './MigrationPostponePurgeDialog';
import {
  UISP_USERS_SECTION_HREF,
  authorsRefreshErrorMessage,
  authorsRefreshSentences,
} from './migration-uisp-users-labels';
import { MIGRATION_POLL_INTERVAL_MS, useMigrationAccess } from './useMigrationAccess';

type ConfirmKind = 'promote' | 'revert' | 'purge';

/** Promoción fallida: el lote quedó `CARGADO` y el worker marcó la promoción `FALLIDO`. */
export function isPromotionFailed(report: MigrationBatchReport): boolean {
  return report.status === 'CARGADO' && report.promotion?.procesamiento === 'FALLIDO';
}

/** Sigue procesando mientras la simulación o la promoción están pendientes (nunca si falló). */
export function isReportInProgress(report: MigrationBatchReport): boolean {
  if (report.counts.procesamiento === 'PENDIENTE') return true;
  if (isPromotionFailed(report)) return false;
  return report.status === 'CARGADO' || report.promotion?.procesamiento === 'PENDIENTE';
}

export function progressMessage(report: MigrationBatchReport): string {
  if (report.counts.procesamiento === 'PENDIENTE') {
    return 'Leyendo los archivos y simulando la importación. El informe se actualiza solo.';
  }
  if (isPromotionFailed(report)) {
    return 'La promoción del lote falló. Puedes intentar promoverlo de nuevo.';
  }
  if (report.status === 'CARGADO' || report.promotion?.procesamiento === 'PENDIENTE') {
    return 'Promoviendo el lote a iWana. El informe se actualiza solo.';
  }
  if (report.counts.procesamiento === 'FALLIDO') {
    return 'El procesamiento del lote falló. Sube los archivos de nuevo en un lote nuevo.';
  }
  return '';
}

function countEntries<K extends string>(record: Partial<Record<K, number>> | undefined) {
  return Object.entries(record ?? {}).filter(([, count]) => (count as number) > 0) as [K, number][];
}

function EntityReport({ report }: { report: MigrationBatchReport }) {
  const tableLabelId = useId();
  const entities = MIGRATION_ENTITIES.filter((entity) => report.counts.entidades[entity]);
  if (entities.length === 0) {
    return (
      <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
        Aún no hay registros leídos.
      </p>
    );
  }
  return (
    <div className="space-y-4">
      {/* Región con nombre y enfocable: la tabla se desplaza con teclado (WCAG 2.1.1). */}
      <span id={tableLabelId} hidden>
        Registros por entidad
      </span>
      <Table caption="Registros por entidad" density="compact" regionLabelledBy={tableLabelId}>
        <TableHeader>
          <TableRow>
            <TableHead>Entidad</TableHead>
            <TableHead align="right">Leídos</TableHead>
            <TableHead align="right">Válidos</TableHead>
            <TableHead align="right">Rechazados</TableHead>
            {report.promotion ? <TableHead align="right">Promovidos</TableHead> : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {entities.map((entity) => {
            const counts = report.counts.entidades[entity];
            return (
              <TableRow key={entity}>
                <TableCell rowHeader>{MIGRATION_ENTITY_LABELS[entity]}</TableCell>
                <TableCell numeric>{formatInt(counts?.leidos ?? 0)}</TableCell>
                <TableCell numeric>{formatInt(counts?.validos ?? 0)}</TableCell>
                <TableCell numeric>{formatInt(counts?.rechazados ?? 0)}</TableCell>
                {report.promotion ? (
                  <TableCell numeric>
                    {formatInt(report.promotion.promovidos[entity] ?? 0)}
                  </TableCell>
                ) : null}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      <RejectionList title="Motivos de rechazo en la simulación" rejections={report.rejections} />
      {report.promotion ? (
        <RejectionList
          title="Motivos de rechazo al promover"
          rejections={report.promotion.rechazados}
        />
      ) : null}
      {report.promotion ? (
        <TicketAttachmentsReport attachments={report.promotion.adjuntosTickets} />
      ) : null}
    </div>
  );
}

/** Adjuntos de comentarios de tickets: no son una entidad del lote; se cuentan aparte (§2.3). */
function TicketAttachmentsReport({
  attachments,
}: {
  attachments: NonNullable<MigrationBatchReport['promotion']>['adjuntosTickets'] | undefined;
}) {
  const skipped = countEntries<MigrationTicketAttachmentSkipReason>(attachments?.noImportados);
  const skippedTotal = skipped.reduce((sum, [, count]) => sum + count, 0);
  // Lotes sin adjuntos (o promovidos antes de esta fase) no muestran la sección.
  if (!attachments || attachments.importados + attachments.existentes + skippedTotal === 0) {
    return null;
  }
  return (
    <section className="space-y-2 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
      <h3 className="text-sm font-semibold text-iwana-primary dark:text-white/90">
        Adjuntos de tickets
      </h3>
      <p>
        Adjuntos de tickets importados: {formatInt(attachments.importados)}
        {attachments.existentes > 0 ? ` · ya existentes: ${formatInt(attachments.existentes)}` : ''}
      </p>
      <p>Adjuntos de tickets no importados: {formatInt(skippedTotal)}</p>
      {skipped.length > 0 ? (
        <ul aria-label="Adjuntos de tickets no importados" className="ml-4 list-disc">
          {skipped.map(([reason, count]) => (
            <li key={reason}>
              {MIGRATION_TICKET_ATTACHMENT_SKIP_LABELS[reason]}: {formatInt(count)}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function RejectionList({
  title,
  rejections,
}: {
  title: string;
  rejections: MigrationBatchReport['rejections'];
}) {
  const groups = MIGRATION_ENTITIES.map(
    (entity) =>
      [entity, countEntries<MigrationRejectionReason>(rejections[entity])] as [
        MigrationEntity,
        [MigrationRejectionReason, number][],
      ],
  ).filter(([, reasons]) => reasons.length > 0);
  if (groups.length === 0) return null;
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold text-iwana-primary dark:text-white/90">{title}</h3>
      {groups.map(([entity, reasons]) => (
        <div key={entity}>
          <p className="text-sm font-medium text-iwana-neutral-800 dark:text-iwana-neutral-300">
            {MIGRATION_ENTITY_LABELS[entity]}
          </p>
          <ul className="ml-4 list-disc text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
            {reasons.map(([reason, count]) => (
              <li key={reason}>
                {MIGRATION_REJECTION_REASON_LABELS[reason]}: {formatInt(count)}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

function FileAndObservationReport({ report }: { report: MigrationBatchReport }) {
  const fileRejections = countEntries(report.counts.archivos.rechazados);
  const observations = countEntries(report.counts.observaciones);
  // Informes anteriores al complemento de titulares no traen el conteo.
  const complemented = report.counts.titulares?.complementados ?? 0;
  // Lotes simulados con conexión a UISP traen las cifras de tareas; los anteriores se ven como antes.
  const withTaskFigures = report.counts.tareasImportables !== undefined;
  const taskFigures = withTaskFigures
    ? ([
        [MIGRATION_TASK_FIGURE_LABELS.importadas, report.counts.tareasImportables ?? 0],
        [MIGRATION_TASK_FIGURE_LABELS.abiertas, report.counts.tareasAbiertas ?? 0],
        [MIGRATION_TASK_FIGURE_LABELS.sinFuente, report.counts.tareasSinFuente],
      ] as const)
    : [];
  const importedActivity = report.counts.actividadImportada ?? 0;
  const listedObservations = withTaskFigures
    ? observations.filter(([observation]) => !MIGRATION_TASK_OBSERVATIONS.includes(observation))
    : observations;
  return (
    <div className="space-y-3 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
      <p>
        Archivos recibidos: {formatInt(report.counts.archivos.recibidos)} · leídos:{' '}
        {formatInt(report.counts.archivos.leidos)}
      </p>
      {complemented > 0 ? <p>Titulares complementados: {formatInt(complemented)}</p> : null}
      {taskFigures.length > 0 ? (
        <ul aria-label="Tareas de UISP" className="ml-4 list-disc">
          {taskFigures.map(([label, count]) => (
            <li key={label}>
              {label}: {formatInt(count)}
            </li>
          ))}
        </ul>
      ) : null}
      {importedActivity > 0 ? (
        <p>
          {MIGRATION_TASK_FIGURE_LABELS.actividad}: {formatInt(importedActivity)}
        </p>
      ) : null}
      {fileRejections.length > 0 ? (
        <ul aria-label="Archivos rechazados" className="ml-4 list-disc">
          {fileRejections.map(([reason, count]) => (
            <li key={reason}>
              {MIGRATION_FILE_REJECTION_LABELS[reason]}: {formatInt(count)}
            </li>
          ))}
        </ul>
      ) : null}
      {listedObservations.length > 0 ? (
        <>
          <p className="font-medium text-iwana-primary dark:text-white/90">Observaciones</p>
          <ul aria-label="Observaciones" className="ml-4 list-disc">
            {listedObservations.map(([observation, count]) => (
              <li key={observation}>
                {MIGRATION_OBSERVATION_LABELS[observation]}:{' '}
                {/* Las tareas se cuentan una a una, no por ticket que las referencia. */}
                {formatInt(
                  observation === 'TAREAS_SIN_FUENTE' ? report.counts.tareasSinFuente : count,
                )}
                {observation === 'USUARIO_UISP_SIN_ENLAZAR' ? (
                  <>
                    {' · '}
                    <Button asChild variant="link" inline>
                      <Link href={UISP_USERS_SECTION_HREF}>Revisar usuarios de UISP</Link>
                    </Button>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}

function ReconciliationReport({
  reconciliation,
}: {
  reconciliation: NonNullable<MigrationBatchReport['reconciliation']>;
}) {
  return (
    <div className="space-y-3">
      <Alert variant={reconciliation.resultado === 'CONCILIADO' ? 'success' : 'warning'}>
        <AlertTitle>
          {reconciliation.resultado === 'CONCILIADO'
            ? 'Los saldos coinciden con UISP'
            : 'Hay diferencias con UISP'}
        </AlertTitle>
        <AlertDescription>
          {`${formatInt(reconciliation.conciliados)} de ${formatInt(reconciliation.titulares)} suscriptores coinciden. ${endWithPeriod(`Calculado el ${formatMigrationDate(reconciliation.calculadoEn)}`)}`}
        </AlertDescription>
      </Alert>
      {reconciliation.diferencias.length > 0 ? (
        <Table
          caption="Diferencias por suscriptor"
          density="compact"
          className="@max-3xl/settings:[&_td]:px-2 @max-3xl/settings:[&_th]:px-2"
        >
          <TableHeader>
            <TableRow>
              <TableHead>Suscriptor</TableHead>
              <TableHead>Facturado (UISP / iWana)</TableHead>
              <TableHead>Pagado (UISP / iWana)</TableHead>
              <TableHead>Saldo (UISP / iWana)</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {reconciliation.diferencias.map((difference) => (
              <TableRow key={difference.subscriberId}>
                <TableCell rowHeader>
                  <Button asChild variant="link">
                    <Link
                      href={`/dashboard/crm/subscribers/${encodeURIComponent(difference.subscriberId)}`}
                    >
                      {externalClientLabel(difference.externalId)}
                    </Link>
                  </Button>
                </TableCell>
                {(['facturado', 'pagado', 'saldo'] as const).map((key) => (
                  <TableCell key={key} className="tabular-nums">
                    {formatBillingMoney(difference[key].uisp)} /{' '}
                    {formatBillingMoney(difference[key].iwana)}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : null}
    </div>
  );
}

const CONFIRM_COPY: Record<
  ConfirmKind,
  { title: string; description: string; note?: string; action: string }
> = {
  promote: {
    title: 'Promover el lote',
    description:
      'Los registros válidos pasan a iWana: suscriptores, servicios, facturas históricas, pagos, tickets y soportes. Los rechazados se quedan fuera. Al terminar se concilia contra UISP.',
    action: 'Promover',
  },
  revert: {
    title: 'Revertir el lote',
    description:
      'Se retira de iWana todo lo que trajo este lote. Si algo creado después depende de él, la reversión se bloquea y te decimos qué es.',
    action: 'Revertir',
  },
  purge: {
    title: '¿Borrar los archivos de este lote ahora?',
    description:
      'Se borran los ZIP que subiste y la copia de sus datos que se usa para procesarlos. Se conservan el informe y todo lo importado. No se puede deshacer.',
    // Solo se ofrece en lotes promovidos o conciliados.
    note: purgeLossSentence('PROMOVIDO'),
    action: 'Borrar archivos ahora',
  },
};

export function MigrationBatchDetailClient({ batchId }: { batchId: string }) {
  const access = useMigrationAccess();
  const [report, setReport] = useState<MigrationBatchReport | null>(null);
  const [pending, setPending] = useState<MigrationPendingValue[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [blockers, setBlockers] = useState<MigrationRevertBlocker[]>([]);
  const [blockedDetail, setBlockedDetail] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConfirmKind | null>(null);
  const [postponing, setPostponing] = useState(false);
  const [busy, setBusy] = useState<ConfirmKind | 'reconcile' | 'authors' | null>(null);
  const [authors, setAuthors] = useState<MigrationAuthorsRefreshResult | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);

  // Los pendientes se leen después del informe y se publican juntos: leídos antes (o a la vez)
  // pueden ser anteriores a una simulación ya terminada. El sondeo no los pide mientras el lote
  // sigue en proceso (cuota de peticiones): solo al cargar y cuando el proceso termina.
  const load = useCallback(
    async (polling = false) => {
      try {
        const next = await migrationApi.getBatch(batchId);
        if (polling && isReportInProgress(next)) {
          setReport(next);
        } else {
          const nextPending = await migrationApi.pendingMappings(batchId);
          setReport(next);
          setPending(nextPending);
        }
        setLoadError(null);
      } catch (error) {
        setLoadError(migrationErrorMessage(error, 'No pudimos cargar el informe del lote.'));
      }
    },
    [batchId],
  );

  useEffect(() => {
    if (access.ready && access.clients) void load();
  }, [access.ready, access.clients, load]);

  const inProgress = report ? isReportInProgress(report) : false;

  useEffect(() => {
    if (!inProgress) return;
    const timer = setInterval(() => void load(true), MIGRATION_POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [inProgress, load]);

  async function afterPostpone(purgeAfter: string) {
    setPostponing(false);
    setActionNotice(
      `Borrado aplazado. Los archivos se eliminan a partir del ${formatPurgeDay(purgeAfter)}.`,
    );
    await load();
    titleRef.current?.focus();
  }

  async function runAction(kind: ConfirmKind | 'reconcile' | 'authors') {
    setConfirm(null);
    setBusy(kind);
    setActionError(null);
    setActionNotice(null);
    setAuthors(null);
    setBlockers([]);
    setBlockedDetail(null);
    try {
      if (kind === 'authors') {
        setAuthors(await migrationApi.refreshAuthors(batchId));
      } else if (kind === 'promote') {
        await migrationApi.promote(batchId);
        setActionNotice('Promoción iniciada. El informe se actualiza solo.');
      } else if (kind === 'reconcile') {
        await migrationApi.reconcile(batchId);
        setActionNotice('Conciliación actualizada.');
      } else if (kind === 'purge') {
        await migrationApi.purgeFiles(batchId);
        setActionNotice(
          'Se borraron los archivos del lote. El informe y lo importado se conservan.',
        );
      } else {
        const result = await migrationApi.revert(batchId);
        const attachments = result.adjuntosTicketsRetirados ?? 0;
        const keptParties = result.tercerosConservados ?? 0;
        const notice = ['Lote revertido. Lo que trajo ya no está en iWana.'];
        if (attachments > 0) {
          notice.push(`Adjuntos de tickets retirados: ${formatInt(attachments)}.`);
        }
        if (keptParties > 0) {
          notice.push(
            `Se conservó la ficha de ${formatInt(keptParties)} ${
              keptParties === 1 ? 'persona' : 'personas'
            } porque otros registros la necesitan.`,
          );
        }
        setActionNotice(notice.join(' '));
      }
      await load();
    } catch (error) {
      if (kind === 'revert') {
        const nextBlockers = revertBlockersFromError(error);
        setBlockers(nextBlockers);
        setBlockedDetail(revertBlockedDetail(error, nextBlockers));
      }
      // El lote pudo cambiar entretanto (borrado diario u otra persona): se relee.
      if (kind === 'purge') await load(true);
      const fallback = 'No pudimos completar la acción. Intenta de nuevo.';
      setActionError(
        kind === 'authors'
          ? authorsRefreshErrorMessage(error, fallback)
          : migrationErrorMessage(error, fallback),
      );
    } finally {
      setBusy(null);
      titleRef.current?.focus();
    }
  }

  if (!access.ready || (access.clients && !report && !loadError)) {
    return (
      <div className="space-y-6" aria-busy="true">
        <PageHeader title="Informe del lote" description="Cargando…" />
        <SkeletonBlock className="h-64" />
      </div>
    );
  }

  if (!access.clients) {
    return (
      <div className="space-y-6">
        <PageHeader title="Informe del lote" description={MIGRATION_COPY.pageSubtitle} />
        <Alert variant="warning">
          <AlertTitle>{MIGRATION_COPY.forbiddenTitle}</AlertTitle>
          <AlertDescription>{MIGRATION_COPY.forbiddenDescription}</AlertDescription>
        </Alert>
      </div>
    );
  }

  const backLink = (
    <Button asChild variant="link">
      <Link href={MIGRATION_SETTINGS_HREF}>
        <ArrowLeft aria-hidden="true" />
        Volver a importaciones
      </Link>
    </Button>
  );

  if (!report) {
    return (
      <div className="space-y-6">
        {backLink}
        <PageHeader title="Informe del lote" description="" />
        <Alert
          variant="error"
          action={
            <Button type="button" variant="secondary" onClick={() => void load()}>
              Reintentar
            </Button>
          }
        >
          <AlertTitle>{loadError ?? 'No pudimos cargar el informe del lote.'}</AlertTitle>
        </Alert>
      </div>
    );
  }

  const promotionFailed = isPromotionFailed(report);
  const status = migrationBatchStatusPresentation(
    report.status,
    report.counts.procesamiento,
    report.promotion?.procesamiento,
  );
  const purged = report.purgedAt !== null;
  // La API admite reintentar la promoción de un lote CARGADO cuya promoción falló.
  const canPromote =
    ((report.status === 'SIMULADO' && report.counts.procesamiento === 'COMPLETADO') ||
      promotionFailed) &&
    !purged;
  const canReconcile =
    (report.status === 'PROMOVIDO' || report.status === 'CONCILIADO') && !inProgress;
  // Con la promoción fallida, revertir es la salida si promover ya no se admite (titular suprimido).
  const canRevert = (canReconcile || promotionFailed) && access.canRevert;
  // Re-atribuir lee las intermedias: sin ellas (purgadas) el botón no aparece (spec §2.7).
  const canRefreshAuthors = canReconcile && !purged;
  // Borrar a mano: solo un lote importado, con archivos y sin proceso en curso (spec §3.4).
  const canPurgeNow = canReconcile && !purged;
  // Sin días que quepan bajo el tope no se ofrece aplazar (spec §3.4 «Tope»).
  // Ni con una persona suprimida en el lote: el API respondería 409.
  const suppressed = hasSuppressedPerson(report);
  const canPostpone = !purged && !suppressed && availablePostponeDays(report).length > 0;
  const postponeBlocked = suppressed
    ? ' El lote incluye a una persona cuyos datos se suprimieron: no se puede aplazar el borrado.'
    : canPostpone
      ? ''
      : ' Ya no se puede aplazar más el borrado.';
  const progress = progressMessage(report);

  return (
    <div className="space-y-6">
      {backLink}
      <PageHeader
        title={`Lote del ${formatMigrationDate(report.createdAt)}`}
        description={`${report.filesReceived === 1 ? '1 archivo' : `${formatInt(report.filesReceived)} archivos`} de UISP`}
      />

      <Panel
        title="Estado"
        titleRef={titleRef}
        actions={
          <>
            <Badge variant={status.variant}>{status.label}</Badge>
            {canPromote ? (
              <Button
                size="lg"
                type="button"
                disabled={busy !== null}
                loading={busy === 'promote'}
                onClick={() => setConfirm('promote')}
              >
                Promover
              </Button>
            ) : null}
            {canReconcile ? (
              <Button
                size="lg"
                type="button"
                variant="secondary"
                disabled={busy !== null}
                loading={busy === 'reconcile'}
                onClick={() => void runAction('reconcile')}
              >
                Conciliar
              </Button>
            ) : null}
            {canRefreshAuthors ? (
              <Button
                size="lg"
                type="button"
                variant="secondary"
                disabled={busy !== null}
                loading={busy === 'authors'}
                onClick={() => void runAction('authors')}
              >
                Actualizar autores
              </Button>
            ) : null}
            {canRevert ? (
              <Button
                size="lg"
                type="button"
                variant="secondary"
                disabled={busy !== null}
                loading={busy === 'revert'}
                onClick={() => setConfirm('revert')}
              >
                Revertir
              </Button>
            ) : null}
          </>
        }
      >
        <div className="space-y-3">
          <p
            role="status"
            aria-live="polite"
            className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300"
          >
            {progress}
          </p>
          {purged ? (
            <Alert variant="primary">
              <AlertTitle>Los archivos de este lote ya se eliminaron</AlertTitle>
              <AlertDescription>
                {canReconcile
                  ? 'El informe se conserva; ya no se pueden actualizar los autores de tickets, comentarios y pagos de este lote.'
                  : 'El informe se conserva; el lote ya no se puede promover.'}
              </AlertDescription>
            </Alert>
          ) : (
            <>
              {isPurgeSoon(report) ? (
                <Alert variant="warning" live="off">
                  <AlertTitle>{purgeDeadlineSentence(report.purgeAfter)}</AlertTitle>
                  <AlertDescription>
                    {purgeLossSentence(report.status)}
                    {postponeBlocked}
                  </AlertDescription>
                </Alert>
              ) : (
                <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                  {purgeDeadlineSentence(report.purgeAfter)}
                  {postponeBlocked}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                {canPostpone ? (
                  <Button
                    size="lg"
                    type="button"
                    variant="secondary"
                    disabled={busy !== null}
                    onClick={() => {
                      setActionNotice(null);
                      setActionError(null);
                      setPostponing(true);
                    }}
                  >
                    Aplazar borrado
                  </Button>
                ) : null}
                {canPurgeNow ? (
                  <Button
                    size="lg"
                    type="button"
                    variant="secondary"
                    disabled={busy !== null}
                    loading={busy === 'purge'}
                    onClick={() => setConfirm('purge')}
                  >
                    Borrar archivos ahora
                  </Button>
                ) : null}
              </div>
            </>
          )}
          {canPromote && pending.length > 0 ? (
            <Alert variant="warning">
              <AlertTitle>Hay valores sin equivalencia</AlertTitle>
              <AlertDescription>
                Los registros que los usan se rechazarán al promover. Asigna las equivalencias abajo
                antes de promover.
              </AlertDescription>
            </Alert>
          ) : null}
          {actionNotice ? (
            <Alert variant="success">
              <AlertTitle>{actionNotice}</AlertTitle>
            </Alert>
          ) : null}
          {authors ? (
            <Alert variant="success">
              <AlertTitle>Autores actualizados</AlertTitle>
              <ul aria-label="Resultado de actualizar autores" className="ml-4 mt-1 list-disc">
                {authorsRefreshSentences(authors).map((sentence) => (
                  <li key={sentence}>{sentence}</li>
                ))}
              </ul>
            </Alert>
          ) : null}
          {actionError ? (
            <Alert variant="error" live="assertive">
              <AlertTitle>{actionError}</AlertTitle>
              {blockers.length > 0 ? (
                <div className="mt-1 space-y-2">
                  {blockedDetail ? <p>{blockedDetail}</p> : null}
                  <ul aria-label="Qué bloquea la reversión" className="ml-4 list-disc">
                    {blockers.map((blocker) => (
                      <li key={blocker.motivo}>
                        {MIGRATION_REVERT_BLOCK_LABELS[blocker.motivo]}:{' '}
                        {formatInt(blocker.cantidad)}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </Alert>
          ) : null}
        </div>
      </Panel>

      <Panel title="Informe por entidad">
        <EntityReport report={report} />
      </Panel>

      <Panel title="Archivos y observaciones">
        <FileAndObservationReport report={report} />
      </Panel>

      {/* Sin simulación terminada no se puede afirmar que todo tiene equivalencia. */}
      {(report.status === 'SIMULADO' && report.counts.procesamiento === 'COMPLETADO') ||
      pending.length > 0 ? (
        <Panel
          title="Equivalencias pendientes"
          description="Indica a qué corresponde en iWana cada cliente, plan, método de pago, ciclo o etiqueta de UISP."
        >
          <MigrationMappingEditor
            pending={pending}
            counts={report.counts}
            onSaved={(saved) =>
              setPending((current) =>
                current.filter(
                  (item) => item.kind !== saved.kind || item.externalValue !== saved.externalValue,
                ),
              )
            }
          />
        </Panel>
      ) : null}

      {report.reconciliation ? (
        <Panel title="Conciliación con UISP">
          <ReconciliationReport reconciliation={report.reconciliation} />
        </Panel>
      ) : null}

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={confirm ? CONFIRM_COPY[confirm].title : ''}
        description={confirm ? CONFIRM_COPY[confirm].description : ''}
        note={confirm ? CONFIRM_COPY[confirm].note : undefined}
        confirmLabel={confirm ? CONFIRM_COPY[confirm].action : ''}
        tone={confirm === 'revert' || confirm === 'purge' ? 'destructive' : 'primary'}
        onConfirm={() => confirm && void runAction(confirm)}
        returnFocusFallbackRef={titleRef}
      />

      <MigrationPostponePurgeDialog
        open={postponing}
        batch={report}
        onClose={() => setPostponing(false)}
        onPostponed={(batch) => void afterPostpone(batch.purgeAfter)}
        onConflict={() => void load(true)}
        returnFocusFallbackRef={titleRef}
      />
    </div>
  );
}
