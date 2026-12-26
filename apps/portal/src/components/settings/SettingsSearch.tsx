'use client';

import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Search } from 'lucide-react';
import { Button, Card, EmptyState, Input, Panel } from '@iwana/ui';
import { resultsCount, SETTINGS_HOME_COPY } from './settings-home-copy';
import type { SettingsArea, SettingsRow } from './settings-map';
import { searchSettings } from './settings-search';
import { SettingsIndexRow, type SettingsRowValue } from './SettingsIndexRow';

interface SettingsSearchProps {
  /** Solo las áreas y filas permitidas. */
  areas: readonly SettingsArea[];
  valueOf: (row: SettingsRow) => SettingsRowValue | undefined;
  /** Lo que se ve sin búsqueda. */
  children: ReactNode;
  initialQuery?: string;
  onQueryChange?: (query: string) => void;
}

/**
 * Buscador de Configuración (spec §4). Teclado: flecha abajo al primer resultado, flechas entre
 * filas, Enter abre el primero y Escape limpia.
 */
export function SettingsSearch({
  areas,
  valueOf,
  children,
  initialQuery = '',
  onQueryChange,
}: SettingsSearchProps) {
  const [query, setQueryState] = useState(initialQuery);
  const setQuery = (next: string) => {
    setQueryState(next);
    onQueryChange?.(next);
  };
  const inputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLUListElement>(null);
  const searching = query.trim() !== '';
  const matches = searchSettings(areas, query);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const links = Array.from(resultsRef.current?.querySelectorAll('a') ?? []);
    const index = links.indexOf(event.target as HTMLAnchorElement);
    const inInput = event.target === inputRef.current;
    if (!inInput && index < 0) return;

    if (event.key === 'Escape') {
      event.preventDefault();
      setQuery('');
      inputRef.current?.focus();
      return;
    }

    if (event.key === 'Enter' && inInput) {
      event.preventDefault();
      links[0]?.click();
      return;
    }

    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    if (event.key === 'ArrowUp' && inInput) return;

    const next =
      event.key === 'ArrowDown'
        ? links[inInput ? 0 : index + 1]
        : (links[index - 1] ?? inputRef.current);

    if (next) {
      event.preventDefault();
      next.focus();
    }
  };

  return (
    <div className="space-y-6" onKeyDown={handleKeyDown}>
      <Input
        ref={inputRef}
        type="search"
        size="lg"
        aria-label={SETTINGS_HOME_COPY.searchLabel}
        placeholder={SETTINGS_HOME_COPY.searchPlaceholder}
        autoComplete="off"
        startIcon={<Search className="size-4" />}
        containerClassName="max-w-xl"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />

      {!searching ? children : null}

      {searching && matches.length > 0 ? (
        <Panel title={resultsCount(matches.length)} padding="none">
          <ul ref={resultsRef} className="divide-y divide-line-subtle p-2">
            {matches.map(({ row, areaLabel, synonym }) => (
              <li key={row.id}>
                <SettingsIndexRow
                  href={row.href}
                  label={row.label}
                  description={row.description}
                  value={valueOf(row)}
                  note={synonym ? `${areaLabel} · coincide con «${synonym}»` : areaLabel}
                />
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      {searching && matches.length === 0 ? (
        <Card>
          <EmptyState
            variant="block"
            icon={<Search />}
            title={`Sin resultados para «${query.trim()}»`}
            message={SETTINGS_HOME_COPY.noResultsHint}
            action={
              <div className="flex flex-col items-center gap-3">
                <div className="flex flex-wrap justify-center gap-2">
                  {SETTINGS_HOME_COPY.noResultsChips.map((chip) => (
                    <Button
                      key={chip}
                      type="button"
                      variant="secondary"
                      size="lg"
                      onClick={() => {
                        setQuery(chip);
                        inputRef.current?.focus();
                      }}
                    >
                      {chip}
                    </Button>
                  ))}
                </div>
                <Button
                  type="button"
                  variant="link"
                  size="lg"
                  onClick={() => {
                    setQuery('');
                    inputRef.current?.focus();
                  }}
                >
                  {SETTINGS_HOME_COPY.showAll}
                </Button>
              </div>
            }
          />
        </Card>
      ) : null}

      <p role="status" className="sr-only">
        {searching ? (matches.length > 0 ? resultsCount(matches.length) : 'Sin resultados') : ''}
      </p>
    </div>
  );
}
