'use client';

import * as React from 'react';
import { Check, Copy } from 'lucide-react';
import { cn } from '../lib/utils';
import { Alert, AlertDescription, AlertTitle } from './Alert';
import { Button } from './Button';

/**
 * IP, CIDR o MAC (contrato DS 2026-12-08 §3.29, «API cerrada de las dos piezas», v2.47). El valor
 * es su propio nombre accesible (sin `aria-label`, riesgo 133). Con `copyLabel` muestra «Copiar»:
 * el éxito se anuncia en un `status` sr-only de la celda y el fallo pinta un `Alert` bajo el valor.
 */
export interface NetworkAddressCellProps extends Omit<
  React.HTMLAttributes<HTMLSpanElement>,
  'children' | 'role'
> {
  /** No vacío: sin dato, quien la usa no la monta y pone su «Sin registrar». */
  value: string;
  /** Sustantivo femenino sin artículo («dirección de gestión», «red»); su presencia muestra «Copiar». */
  copyLabel?: string;
}

const COPIED_MS = 2200;

function copyWithExecCommand(value: string): boolean {
  const field = document.createElement('textarea');
  field.value = value;
  field.setAttribute('readonly', '');
  field.style.position = 'fixed';
  field.style.opacity = '0';
  document.body.appendChild(field);
  field.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
  }
}

async function copyText(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    // Sin API o rechazada: se intenta la vía antigua antes de avisar.
    return copyWithExecCommand(value);
  }
}

export function NetworkAddressCell({
  value,
  copyLabel,
  className,
  ...props
}: NetworkAddressCellProps) {
  const [state, setState] = React.useState<'idle' | 'copied' | 'failed'>('idle');
  const timerRef = React.useRef<number | null>(null);

  React.useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    [],
  );

  const copy = async () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    const ok = await copyText(value);
    setState(ok ? 'copied' : 'failed');
    if (ok) timerRef.current = window.setTimeout(() => setState('idle'), COPIED_MS);
  };

  const valueNode = (
    <span className="font-mono tabular-nums whitespace-nowrap select-all">{value}</span>
  );
  if (!copyLabel) {
    return (
      <span className={className} {...props}>
        {valueNode}
      </span>
    );
  }

  const noun = copyLabel.charAt(0).toUpperCase() + copyLabel.slice(1);
  return (
    <span className={cn('inline-flex flex-col gap-1', className)} {...props}>
      <span className="inline-flex items-center gap-1">
        {valueNode}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={`Copiar ${copyLabel} ${value}`}
          onClick={() => void copy()}
        >
          {state === 'copied' ? (
            <Check aria-hidden="true" className="size-4" />
          ) : (
            <Copy aria-hidden="true" className="size-4" />
          )}
        </Button>
        <span role="status" className="sr-only">
          {state === 'copied' ? `${noun} copiada.` : ''}
        </span>
      </span>
      {state === 'failed' ? (
        <Alert variant="error" placement="inline">
          <AlertTitle>No pudimos copiar</AlertTitle>
          <AlertDescription>Selecciona el texto y cópialo manualmente.</AlertDescription>
        </Alert>
      ) : null}
    </span>
  );
}
