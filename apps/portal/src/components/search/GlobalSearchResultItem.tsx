'use client';

import { Fragment, type MouseEvent } from 'react';
import Link from 'next/link';
import {
  ClipboardList,
  FileSignature,
  FileText,
  LayoutDashboard,
  LifeBuoy,
  Package,
  RotateCw,
  UserRound,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@iwana/ui';
import { navGroups } from '@/components/layout/portal-nav';
import { splitTitleMatch, type GlobalSearchItem } from './search-model';

/** Icono por tipo: los módulos usan el mismo del menú; cada tipo de registro, uno propio sin repetirse. */
const moduleIconByHref = new Map(
  navGroups.flatMap((navGroup) => navGroup.items).map((item) => [item.href, item.icon] as const),
);

const recordIconByType: Record<Exclude<GlobalSearchItem['type'], 'module'>, LucideIcon> = {
  subscriber: Users,
  ticket: LifeBuoy,
  contract: FileSignature,
  opportunity: FileText,
  execution_order: ClipboardList,
  equipment: Package,
  user: UserRound,
};

function resolveIcon(item: GlobalSearchItem) {
  return item.type === 'module'
    ? (moduleIconByHref.get(item.route) ?? LayoutDashboard)
    : recordIconByType[item.type];
}

// Mismo par tonal lima que `SearchHighlight` de @iwana/ui, que solo acepta HTML con `<mark>`:
// el título es dato y no debe pasar por ese parseo. Candidato a primitive con ds-owner.
const titleMarkClassName =
  'bg-iwana-secondary-100 text-iwana-secondary-900 dark:bg-iwana-secondary-700/20 dark:text-iwana-secondary-400';

const activeOptionClassName =
  'bg-iwana-surface-soft ring-2 ring-inset ring-iwana-primary dark:bg-iwana-primary-800/30 dark:ring-iwana-primary-300';
const idleOptionClassName = 'hover:bg-iwana-surface-soft dark:hover:bg-dark-surface-3';

function ActiveBar() {
  return (
    <span
      aria-hidden="true"
      className="absolute top-1/2 left-0 h-6 w-1 -translate-y-1/2 rounded-r-full bg-iwana-secondary dark:bg-iwana-secondary-400"
    />
  );
}

export function GlobalSearchResultItem({
  id,
  item,
  query,
  isActive,
  onNavigate,
  onActivate,
}: {
  /** Id del `option` (lo referencia `aria-activedescendant`). */
  id: string;
  item: GlobalSearchItem;
  /** Texto buscado: solo el título se resalta. */
  query: string;
  isActive: boolean;
  onNavigate: () => void;
  onActivate: () => void;
}) {
  const Icon = resolveIcon(item);
  const accessibleName = [item.title, item.typeLabel, item.detail, item.status, item.matchChip]
    .filter(Boolean)
    .join(', ');

  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    // Ctrl/⌘+clic y clic central abren pestaña nueva: la búsqueda se queda como está.
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    onNavigate();
  };

  return (
    <Link
      id={id}
      href={item.route}
      role="option"
      tabIndex={-1}
      aria-selected={isActive ? 'true' : undefined}
      aria-label={accessibleName}
      onClick={handleClick}
      onMouseMove={isActive ? undefined : onActivate}
      className={cn(
        'relative flex min-h-11 w-full items-center gap-3 rounded-2xl px-3 py-2 text-left transition-colors',
        isActive ? activeOptionClassName : idleOptionClassName,
      )}
    >
      {isActive ? <ActiveBar /> : null}
      <span
        aria-hidden="true"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gray-100 text-gray-600 dark:bg-dark-surface-3 dark:text-gray-300"
      >
        <Icon className="h-4 w-4" aria-hidden />
      </span>

      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold text-gray-900 dark:text-gray-100">
          {splitTitleMatch(item.title, query).map((segment, index) =>
            segment.isMatch ? (
              <mark key={index} className={titleMarkClassName}>
                {segment.text}
              </mark>
            ) : (
              <Fragment key={index}>{segment.text}</Fragment>
            ),
          )}
        </span>
        {item.detail ? (
          <span className="block truncate text-xs text-gray-600 dark:text-gray-300">
            {item.detail}
          </span>
        ) : null}
        {item.matchChip ? (
          <span
            aria-hidden="true"
            className="mt-0.5 inline-block rounded-full border border-gray-200 px-2 text-xs font-medium text-gray-700 dark:border-dark-border-2 dark:text-gray-200"
          >
            {item.matchChip}
          </span>
        ) : null}
      </span>

      {item.status ? (
        <span
          aria-hidden="true"
          className="shrink-0 rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-700 dark:bg-dark-surface-3 dark:text-gray-200"
        >
          {item.status}
        </span>
      ) : null}
    </Link>
  );
}

/** Fila de error de un grupo: «No pudimos buscar en X. Reintentar». También es una opción. */
export function GlobalSearchRetryRow({
  id,
  text,
  isActive,
  onRetry,
  onActivate,
}: {
  id: string;
  /** Vacío cuando fallaron todos los listados (el mensaje va en la alerta). */
  text: string;
  isActive: boolean;
  onRetry: () => void;
  onActivate: () => void;
}) {
  return (
    <div
      id={id}
      role="option"
      aria-selected={isActive ? 'true' : undefined}
      aria-label={text ? `${text} Reintentar` : 'Reintentar'}
      onClick={onRetry}
      onMouseMove={isActive ? undefined : onActivate}
      className={cn(
        'relative flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-2xl px-3 py-2 text-sm text-gray-700 dark:text-gray-200',
        isActive ? activeOptionClassName : idleOptionClassName,
      )}
    >
      {isActive ? <ActiveBar /> : null}
      {text ? (
        <span aria-hidden="true" className="min-w-0 flex-1">
          {text}
        </span>
      ) : (
        <span className="flex-1" aria-hidden="true" />
      )}
      <span
        aria-hidden="true"
        className="inline-flex items-center gap-1.5 font-semibold text-iwana-primary dark:text-iwana-primary-200"
      >
        <RotateCw className="h-4 w-4" aria-hidden="true" />
        Reintentar
      </span>
    </div>
  );
}
