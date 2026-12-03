'use client';

import { Button, Tooltip, cn, type ButtonProps } from '@iwana/ui';

export function PortalActionHintButton({
  hint,
  className,
  children,
  ...props
}: Omit<ButtonProps, 'asChild' | 'size' | 'title'> & { hint: string; 'aria-label': string }) {
  return (
    <Tooltip label={hint} side="top">
      <Button
        type="button"
        size="icon"
        className={cn(
          'min-h-11 min-w-11 [@media(hover:none)]:w-auto [@media(hover:none)]:px-3',
          className,
        )}
        {...props}
      >
        {children}
        <span aria-hidden="true" className="hidden [@media(hover:none)]:inline">
          {hint}
        </span>
      </Button>
    </Tooltip>
  );
}
