'use client';

import * as React from 'react';
import { Menu, PanelLeft } from 'lucide-react';
import { Button } from './Button';
import { Tooltip, TooltipProvider } from './Tooltip';
import { getSidebarShortcutKeys, toggleSidebarCollapsed, useSidebarCollapsed } from './SidebarNav';
import { cn } from '../lib/utils';

/**
 * Cabecera del shell (contrato DS 2026-12-08 §3.7, v2.34): sticky `h-16` con borde (64 px =
 * `--portal-sticky-offset`), botón de contraer desde `lg` y botón de menú del cajón bajo `lg`.
 * Presentacional: la búsqueda, la campana, el tema y el usuario son ranuras que pone la app.
 */
export interface ShellHeaderProps {
  /** Estado del cajón bajo `lg` (`SidebarNav open`). */
  menuOpen: boolean;
  onMenuOpenChange: (open: boolean) => void;
  /** Buscador (§3.38). Ocupa el espacio libre; el campo trae su propio `max-w-lg`. */
  search?: React.ReactNode;
  /** Controles de la derecha, hijos directos de la cabecera para heredar su `gap`: campana, tema y usuario. */
  actions?: React.ReactNode;
  /** Con la hoja de búsqueda abierta la cabecera sube a `--z-shell-raised` (ADR-075). */
  raised?: boolean;
  /** Un drawer modal de la app está abierto: la cabecera queda inerte. */
  inert?: boolean;
  className?: string;
}

function ShellHeader({
  menuOpen,
  onMenuOpenChange,
  search,
  actions,
  raised = false,
  inert = false,
  className,
}: ShellHeaderProps) {
  const collapsed = useSidebarCollapsed();
  const collapseLabel = collapsed ? 'Expandir menú lateral' : 'Contraer menú lateral';

  return (
    <TooltipProvider delayDuration={300} skipDelayDuration={300}>
      <header
        inert={inert || undefined}
        aria-hidden={inert || undefined}
        className={cn(
          'sticky top-0 flex h-16 w-full shrink-0 items-center gap-2 border-b border-line bg-white px-4 md:px-6 lg:gap-4 dark:bg-dark-surface-2',
          raised ? 'z-(--z-shell-raised)' : 'z-(--z-sticky)',
          className,
        )}
      >
        <Tooltip label={collapseLabel} side="bottom" shortcut={getSidebarShortcutKeys().join(' ')}>
          <Button
            type="button"
            variant="secondary"
            size="icon"
            aria-label={collapseLabel}
            aria-expanded={!collapsed}
            aria-controls="sidebar"
            onClick={toggleSidebarCollapsed}
            className="shrink-0 max-lg:hidden"
          >
            <PanelLeft aria-hidden="true" className="size-5" />
          </Button>
        </Tooltip>
        <Button
          type="button"
          variant="secondary"
          size="icon"
          aria-label="Abrir menú de navegación"
          aria-expanded={menuOpen}
          aria-controls="sidebar"
          onClick={() => onMenuOpenChange(!menuOpen)}
          className="shrink-0 lg:hidden"
        >
          <Menu aria-hidden="true" className="size-5" />
        </Button>
        <div className="flex min-w-0 flex-1 items-center justify-end lg:justify-start">
          {search}
        </div>
        {actions}
      </header>
    </TooltipProvider>
  );
}

export { ShellHeader };
