'use client';

import { useId, useRef, useState, type FormEvent } from 'react';
import { bogotaCivilDate } from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  DatePicker,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@iwana/ui';
import { CircleAlert, Info } from 'lucide-react';
import { ApiError, auditApi } from '@/lib/api-client';
import { triggerBlobDownload } from '@/lib/blob-download';
import { useRevealAlert } from '@/components/settings/use-reveal-alert';

/** Textos de la exportación del historial (spec MOD00 §14.5). */
export const ACTIVITY_EXPORT_COPY = {
  action: 'Exportar',
  title: 'Exportar el historial',
  description:
    'Se descarga un archivo CSV con hasta 5.000 registros, del más reciente al más antiguo.',
  noticeTitle: 'El archivo contiene datos personales',
  notice:
    'Incluye el nombre de quien hizo cada acción y el identificador de cada registro. Guárdalo en un lugar seguro y compártelo solo con quien lo necesite.',
  from: 'Desde',
  to: 'Hasta',
  cancel: 'Cancelar',
  exporting: 'Exportando…',
  invertedRange: 'La fecha inicial no puede ser posterior a la final.',
  failed: 'No pudimos exportar. Intenta de nuevo.',
  /** El mismo aviso que el portal ya usa para el 429. */
  tooMany: 'Demasiados intentos. Espera 1 minuto.',
  done: 'Descargamos el archivo',
  truncatedTitle: 'El archivo quedó incompleto',
  truncated: 'Trae solo los 5.000 registros más recientes del periodo. Elige un periodo más corto.',
} as const;

const COPY = ACTIVITY_EXPORT_COPY;

/** El calendario trabaja con fechas locales: se pasan sus partes, sin cambiar de día. */
function toCalendarDate(civil: string): Date {
  const [year, month, day] = civil.split('-').map(Number);
  return new Date(year!, month! - 1, day!);
}

function toCivilDate(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

interface ActivityExportDialogProps {
  open: boolean;
  onClose: () => void;
  onExported: (truncated: boolean) => void;
}

/** Se monta en cada apertura: las fechas arrancan en el mes en curso de Colombia. */
export function ActivityExportDialog({ open, onClose, onExported }: ActivityExportDialogProps) {
  const formId = useId();
  const [from, setFrom] = useState(() => toCalendarDate(`${bogotaCivilDate().slice(0, 7)}-01`));
  const [to, setTo] = useState(() => toCalendarDate(bogotaCivilDate()));
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorRef = useRevealAlert(error);
  // Dos envíos en el mismo ciclo no ven todavía el estado.
  const inFlight = useRef(false);
  const inverted = toCivilDate(from) > toCivilDate(to);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inverted || inFlight.current) return;
    inFlight.current = true;
    setExporting(true);
    setError(null);
    try {
      const file = await auditApi.exportCsv({
        fromDate: toCivilDate(from),
        toDate: toCivilDate(to),
      });
      triggerBlobDownload(file.blob, file.filename);
      onExported(file.truncated);
    } catch (failure) {
      setError(failure instanceof ApiError && failure.status === 429 ? COPY.tooMany : COPY.failed);
    } finally {
      inFlight.current = false;
      setExporting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (!next && !exporting ? onClose() : undefined)}>
      <DialogContent size="md" busy={exporting}>
        <DialogHeader>
          <DialogTitle>{COPY.title}</DialogTitle>
          <DialogDescription>{COPY.description}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <form
            id={formId}
            noValidate
            onSubmit={(event) => void submit(event)}
            className="space-y-4"
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <DatePicker
                size="lg"
                label={COPY.from}
                value={from}
                preserveSelectionOnReselect
                onChange={(date) => date && setFrom(date)}
              />
              <DatePicker
                size="lg"
                label={COPY.to}
                value={to}
                preserveSelectionOnReselect
                onChange={(date) => date && setTo(date)}
                errorOrigin="blur"
                error={inverted ? COPY.invertedRange : undefined}
              />
            </div>
            <Alert variant="neutral" live="off" icon={<Info />}>
              <AlertTitle>{COPY.noticeTitle}</AlertTitle>
              <AlertDescription>{COPY.notice}</AlertDescription>
            </Alert>
            {error ? (
              <Alert
                ref={errorRef}
                tabIndex={-1}
                variant="error"
                density="compact"
                icon={<CircleAlert />}
              >
                <AlertTitle>{error}</AlertTitle>
              </Alert>
            ) : null}
          </form>
        </DialogBody>
        <DialogFooter>
          <Button
            type="button"
            variant="secondary"
            size="lg"
            disabled={exporting}
            onClick={onClose}
          >
            {COPY.cancel}
          </Button>
          <Button
            type="submit"
            form={formId}
            size="lg"
            loading={exporting}
            className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
            {...(inverted ? { 'aria-disabled': true } : {})}
          >
            {exporting ? COPY.exporting : COPY.action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
