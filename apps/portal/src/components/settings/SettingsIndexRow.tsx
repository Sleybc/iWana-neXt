import Link from 'next/link';
import { AlertCircle, ChevronRight } from 'lucide-react';
import { ListRow, SkeletonBlock } from '@iwana/ui';
import type { SettingsValue } from './settings-values';

export type SettingsRowValue = { status: 'loading' } | ({ status: 'ready' } & SettingsValue);

interface SettingsIndexRowProps {
  href: string;
  label: string;
  description: string;
  /** Sin él (o con la fuente caída) la fila muestra su descripción. */
  value?: SettingsRowValue | undefined;
  /** Contexto de un resultado de búsqueda: área y sinónimo encontrado. */
  note?: string | undefined;
}

/** Fila del índice con el valor actual (contrato de la spec §13, local del portal). */
export function SettingsIndexRow({ href, label, description, value, note }: SettingsIndexRowProps) {
  const attention = value?.status === 'ready' && value.tone === 'attention';

  return (
    <ListRow
      asChild={true}
      size="lg"
      className="min-h-14 flex-row items-center justify-between gap-3 pointer-coarse:min-h-14"
    >
      <Link href={href}>
        <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-4">
          <span className="min-w-0 break-words text-sm font-semibold text-iwana-primary dark:text-white/90">
            {label}
          </span>
          {value?.status === 'loading' ? (
            <div className="ml-auto">
              <SkeletonBlock className="h-3 w-24" />
              <span className="sr-only">Cargando valor</span>
            </div>
          ) : null}
          {value?.status === 'ready' ? (
            <span
              className={
                attention
                  ? 'ml-auto flex min-w-0 items-center gap-1 text-sm font-semibold text-warning-700 dark:text-warning-400'
                  : 'ml-auto min-w-0 break-words text-right text-sm tabular-nums text-iwana-neutral-700 dark:text-iwana-neutral-400'
              }
            >
              {attention ? (
                <>
                  <AlertCircle aria-hidden={true} />
                  <span className="sr-only">Pendiente: </span>
                </>
              ) : null}
              {value.text}
            </span>
          ) : null}
          {/* Nota de búsqueda y descripción comparten receta: texto secundario a todo el ancho. */}
          {[note, value ? undefined : description].map((text) =>
            text ? (
              <span
                key={text}
                className="basis-full text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400"
              >
                {text}
              </span>
            ) : null,
          )}
        </div>
        <ChevronRight
          aria-hidden={true}
          className="shrink-0 text-iwana-neutral-700 dark:text-iwana-neutral-400"
        />
      </Link>
    </ListRow>
  );
}
