'use client';

import { useCallback, useState, type ReactElement, type ReactNode } from 'react';
import { Info } from 'lucide-react';
import { Button, Popover, PopoverContent, PopoverTrigger, cn } from '@iwana/ui';

export function PortalInfoHint({
  label,
  text,
  trigger,
  children,
}: {
  label: string;
  text?: string;
  trigger?: ReactElement;
  children: ReactNode;
}) {
  const [container, setContainer] = useState<HTMLElement | null>(null);
  const setTrigger = useCallback((trigger: HTMLButtonElement | null) => {
    setContainer(trigger?.closest<HTMLElement>('[role="dialog"][aria-modal="true"]') ?? null);
  }, []);

  return (
    <Popover>
      <PopoverTrigger
        asChild
        ref={setTrigger}
        onClick={(event) => event.stopPropagation()}
        aria-label={label}
      >
        {trigger ?? (
          <Button
            type="button"
            variant="ghost"
            size={text ? 'sm' : 'icon'}
            className={cn('min-h-11 min-w-11 shrink-0', text && 'px-2')}
          >
            <Info className="h-4 w-4" aria-hidden />
            {text}
          </Button>
        )}
      </PopoverTrigger>
      <PopoverContent
        container={container}
        aria-label={label}
        tabIndex={0}
        onClick={(event) => event.stopPropagation()}
        side="top"
        sideOffset={8}
        collisionPadding={8}
        className="max-h-[var(--radix-popover-content-available-height)] max-w-[calc(100vw-1rem)] touch-pan-y overflow-y-auto overscroll-y-contain [overflow-wrap:anywhere] border-transparent bg-iwana-primary p-3 text-sm text-white shadow-(--shadow-iwana-lg) dark:bg-iwana-neutral-50 dark:text-iwana-primary"
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}
