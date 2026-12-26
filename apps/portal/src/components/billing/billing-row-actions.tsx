'use client';

import { useId } from 'react';
import { Loader2, type LucideIcon } from 'lucide-react';
import { Button, cn, DropdownMenuItem, DropdownMenuSeparator, TableRowActions } from '@iwana/ui';
import { PortalBlockedActionHint } from '@/components/shared/PortalBlockedActionHint';
import {
  PortalRowActions,
  PortalRowIconButton,
  PortalRowIconLink,
} from '@/components/shared/portal-row-actions';
import { STALE_REASON, useStaleLock } from './billing-ui';

/**
 * Acción de una fila de facturación. Una sola definición alimenta los iconos de la tabla
 * (`BillingRowIcons`) y el menú «⋯» de la tarjeta móvil (`BillingRowMenu`, contrato §3.12).
 */
export interface BillingRowAction {
  /** Texto del ítem de menú y del tooltip del icono. */
  text: string;
  /** Nombre accesible del icono en la tabla: la acción y a qué fila aplica. */
  label: string;
  icon: LucideIcon;
  /** Lo que hace la acción. Una acción lleva `run` o `href`. */
  run?: () => void;
  /** La acción es un enlace real, que abre en otra pestaña. */
  href?: string;
  busy?: boolean;
  disabled?: boolean;
  /** Cambia datos y la fila se está releyendo: no se puede usar, pero conserva el foco. */
  locked?: boolean;
  /** Acción destructiva: tono de peligro y, en el menú, separada de las demás. */
  danger?: boolean;
  /**
   * Acción principal de la fila: en la tabla es un botón con texto y va primero. `blockedReason`
   * la deja deshabilitada y explica por qué.
   */
  primary?: { blockedReason: string | null; hintLabel: string };
}

export function BillingRowIcons({ actions }: { actions: readonly BillingRowAction[] }) {
  const { lock, staleHint } = useStaleLock();
  return (
    <PortalRowActions className="@max-[64rem]/billing-table:gap-0">
      {actions.some((action) => action.primary && action.locked) ? staleHint : null}
      {actions.map(({ text, primary, run, locked }) =>
        primary ? (
          <span key={text} className="contents">
            <Button
              type="button"
              variant="secondary"
              size="lg"
              disabled={primary.blockedReason !== null}
              {...(run ? lock(Boolean(locked), run) : {})}
            >
              {text}
            </Button>
            {primary.blockedReason ? (
              <PortalBlockedActionHint label={primary.hintLabel} reason={primary.blockedReason} />
            ) : null}
          </span>
        ) : null,
      )}
      {actions.map(
        ({ text, label, icon: Icon, run, href, busy, disabled, locked, danger, primary }) =>
          primary ? null : href ? (
            <PortalRowIconLink key={text} label={label} hint={text} href={href}>
              <Icon className="h-4 w-4" aria-hidden />
            </PortalRowIconLink>
          ) : (
            <PortalRowIconButton
              key={text}
              label={label}
              hint={text}
              {...(busy !== undefined ? { busy } : {})}
              {...(disabled !== undefined ? { disabled } : {})}
              {...(danger ? { tone: 'danger' as const } : {})}
              {...(locked ? { blockedReason: STALE_REASON } : {})}
              onClick={() => run?.()}
            >
              <Icon className="h-4 w-4" aria-hidden />
            </PortalRowIconButton>
          ),
      )}
    </PortalRowActions>
  );
}

export function BillingRowMenu({
  moreLabel,
  actions,
}: {
  moreLabel: string;
  actions: readonly BillingRowAction[];
}) {
  const reasonId = useId();
  return (
    <TableRowActions moreLabel={moreLabel} busy={actions.some((action) => action.busy)}>
      {actions.map((action, index) => {
        const { text, icon: Icon, run, href, busy, disabled, locked, danger, primary } = action;
        const staleId = `${reasonId}-releyendo-${index}`;
        const reason = primary?.blockedReason;
        if (href)
          return (
            <DropdownMenuItem key={text} asChild>
              <a href={href} target="_blank" rel="noopener noreferrer">
                <Icon className="size-4 shrink-0" aria-hidden />
                {text}
              </a>
            </DropdownMenuItem>
          );
        const variant = danger ? 'danger' : 'default';
        return (
          <div key={text} role="none">
            {danger ? <DropdownMenuSeparator /> : null}
            {reason ? (
              // El motivo va dentro del ítem: se ve y lo lee el lector de pantalla. Solo se
              // atenúan icono y rótulo, para que el motivo se lea con contraste pleno.
              <DropdownMenuItem
                variant={variant}
                disabled
                aria-label={text}
                aria-describedby={reasonId}
                className="h-auto min-h-11 py-2 pointer-coarse:h-auto disabled:opacity-100"
              >
                <Icon className="size-4 shrink-0 opacity-50" aria-hidden />
                <span className="min-w-0">
                  <span className="block opacity-50">{text}</span>
                  <span id={reasonId} className="block text-xs font-normal">
                    {reason}
                  </span>
                </span>
              </DropdownMenuItem>
            ) : (
              // Sin atenuar el elemento: lleva `aria-busy` (contrato de estados atenuados §7.2).
              <DropdownMenuItem
                variant={variant}
                disabled={disabled}
                aria-busy={busy || undefined}
                {...(locked
                  ? { 'aria-disabled': true, 'aria-label': text, 'aria-describedby': staleId }
                  : run
                    ? { onClick: run }
                    : {})}
              >
                {busy ? (
                  <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden />
                ) : (
                  <Icon className={cn('size-4 shrink-0', locked && 'opacity-50')} aria-hidden />
                )}
                <span className={cn(locked && 'opacity-50')}>{text}</span>
                {locked ? (
                  <span id={staleId} hidden>
                    {STALE_REASON}
                  </span>
                ) : null}
              </DropdownMenuItem>
            )}
          </div>
        );
      })}
    </TableRowActions>
  );
}

/**
 * Ancho de la tabla desde el que la fila completa de iconos cabe, medido por lista con importes de
 * ocho cifras. Por debajo, la celda muestra el «⋯» de las tarjetas. Los iconos nunca se apilan.
 */
const FIT = {
  documents: ['hidden @min-[56rem]/billing-table:block', '@min-[56rem]/billing-table:hidden'],
  subscriberDocuments: [
    'hidden @min-[52rem]/billing-table:block',
    '@min-[52rem]/billing-table:hidden',
  ],
  payments: ['hidden @min-[61rem]/billing-table:block', '@min-[61rem]/billing-table:hidden'],
  byClient: ['hidden @min-[44rem]/billing-table:block', '@min-[44rem]/billing-table:hidden'],
} as const;

/** Celda de acciones de la tabla: un solo control a la vez, el otro queda en `display: none`. */
export function BillingRowCell({
  fit,
  moreLabel,
  actions,
}: {
  fit: keyof typeof FIT;
  moreLabel: string;
  actions: readonly BillingRowAction[];
}) {
  const [icons, menu] = FIT[fit];
  // Con una sola acción el icono ocupa lo mismo que el «⋯».
  if (actions.length < 2) return <BillingRowIcons actions={actions} />;
  return (
    <>
      <div className={icons}>
        <BillingRowIcons actions={actions} />
      </div>
      <div className={menu}>
        <BillingRowMenu moreLabel={moreLabel} actions={actions} />
      </div>
    </>
  );
}
