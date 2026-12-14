'use client';

// Botón de copiar al portapapeles con confirmación visual; lo comparten el detalle y la fila técnica.
import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { Button, toneTextVariants } from '@iwana/ui';

interface CopyValueProps {
  value: string;
  /** Nombre accesible; si hay `children`, debe contener su texto visible (WCAG 2.5.3). */
  label: string;
  /** Texto visible junto al icono (identificador abreviado). Sin él, el botón es solo icono. */
  children?: React.ReactNode;
}

export function CopyValue({ value, label, children }: CopyValueProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    await navigator.clipboard.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <Button
      type="button"
      variant="ghost"
      size={children ? 'sm' : 'icon-sm'}
      onClick={(e) => {
        void handleCopy(e);
      }}
      aria-label={label}
      {...(children ? { title: value } : {})}
    >
      {children}
      {copied ? (
        <Check className={toneTextVariants({ tone: 'success' })} aria-hidden="true" />
      ) : (
        <Copy aria-hidden="true" />
      )}
    </Button>
  );
}
