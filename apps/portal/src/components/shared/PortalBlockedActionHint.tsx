'use client';

import { useCallback, useState } from 'react';
import { Info } from 'lucide-react';
import { Button, Popover, PopoverContent, PopoverTrigger } from '@iwana/ui';

export function PortalBlockedActionHint({ label, reason }: { label: string; reason: string }) {
  const [container, setContainer] = useState<HTMLElement | null>(null);
  const setTrigger = useCallback((trigger: HTMLButtonElement | null) => {
    setContainer(trigger?.closest<HTMLElement>('[role="dialog"][aria-modal="true"]') ?? null);
  }, []);

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          ref={setTrigger}
          type="button"
          variant="ghost"
          size="icon"
          className="min-h-11 min-w-11 shrink-0"
          aria-label={label}
        >
          <Info className="h-4 w-4" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        container={container}
        aria-label={label}
        side="top"
        sideOffset={8}
        collisionPadding={8}
        className="max-w-[calc(100vw-1rem)] border-transparent bg-iwana-primary p-3 text-sm text-white shadow-(--shadow-iwana-lg) dark:bg-gray-50 dark:text-iwana-primary"
      >
        {reason}
      </PopoverContent>
    </Popover>
  );
}
