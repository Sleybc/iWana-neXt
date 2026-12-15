'use client';

import { useEffect, useRef, useState } from 'react';
import { ConfirmDialog } from '@iwana/ui';

interface ConfirmationOptions {
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  confirmVariant?: 'primary' | 'destructive';
}

export function usePortalConfirmation() {
  const [options, setOptions] = useState<ConfirmationOptions | null>(null);
  const pending = useRef<((confirmed: boolean) => void) | null>(null);

  useEffect(
    () => () => {
      pending.current?.(false);
      pending.current = null;
    },
    [],
  );

  function confirm(nextOptions: ConfirmationOptions): Promise<boolean> {
    if (pending.current) return Promise.resolve(false);

    return new Promise((resolve) => {
      pending.current = resolve;
      setOptions(nextOptions);
    });
  }

  function settle(confirmed: boolean) {
    const resolve = pending.current;
    if (!resolve) return;
    pending.current = null;
    setOptions(null);
    resolve(confirmed);
  }

  const confirmation = options && (
    <ConfirmDialog
      open
      title={options.title}
      description={options.description}
      confirmLabel={options.confirmLabel}
      {...(options.cancelLabel ? { cancelLabel: options.cancelLabel } : {})}
      tone={options.confirmVariant ?? 'destructive'}
      onOpenChange={(next) => {
        if (!next) settle(false);
      }}
      onConfirm={() => settle(true)}
    />
  );

  return { confirm, confirmation };
}
