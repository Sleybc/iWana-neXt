'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  ConfirmDialog,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  formatMoney,
} from '@iwana/ui';
import { formatInstantDate } from '@/lib/agenda-time';
import {
  CATALOG_KIND_LABELS,
  priceNoticeTitle,
  type CatalogKind,
} from '@/components/commercial/catalog/catalog-copy';

export interface CatalogPriceDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  kind: CatalogKind;
  name: string;
  /** Precio vigente; `null` si el ítem no tiene ninguno (el diálogo dice «Definir»). */
  currentPrice: number | null;
  /** Zona de la empresa; sin ella el texto de ayuda no escribe fecha. */
  timeZone: string | null;
  /** Comodato: el cargo recurrente puede ser cero. */
  allowZero?: boolean;
  /** Guarda el precio; si lanza, el diálogo lo dice sin mostrar el mensaje del servidor. */
  onSave: (price: number) => Promise<void>;
  /** Solo planes: cuerpo del aviso previo (P1) o `null` si se guarda directo. */
  getNotice?: ((price: number) => Promise<string | null>) | undefined;
  onSaved: (price: number) => void;
}

/** Valor o mensaje del campo, en el orden del contrato §3.40. */
export function parsePriceInput(
  raw: string,
  currentPrice: number | null,
  allowZero: boolean,
): { price: number } | { error: string } {
  const text = raw.trim();
  if (!text) return { error: 'Escribe el precio nuevo.' };
  if (!/^\d+$/u.test(text)) return { error: 'Escribe solo números enteros, por ejemplo 89900.' };
  const price = Number(text);
  if (!allowZero && price <= 0) return { error: 'El precio debe ser mayor que cero.' };
  if (price === currentPrice) return { error: 'El precio nuevo debe ser distinto del vigente.' };
  return { price };
}

/** Cambiar o definir el precio (`Dialog sm`, §3.40); el aviso previo de un plan es un `ConfirmDialog`. */
export function CatalogPriceDialog({
  open,
  onOpenChange,
  kind,
  name,
  currentPrice,
  timeZone,
  allowZero = false,
  onSave,
  getNotice,
  onSaved,
}: CatalogPriceDialogProps) {
  const formId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ price: number; body: string } | null>(null);
  const noun = CATALOG_KIND_LABELS[kind].singular;
  const defining = currentPrice == null;

  useEffect(() => {
    if (open) {
      setValue('');
      setFieldError(null);
      setSaveError(false);
      setNotice(null);
    }
  }, [open]);

  async function save(price: number) {
    setSaving(true);
    setSaveError(false);
    try {
      await onSave(price);
      setNotice(null);
      onSaved(price);
      onOpenChange(false);
    } catch (error) {
      setNotice(null);
      // El API rechaza el precio idéntico al vigente con 409: se dice en el campo.
      if ((error as { status?: number } | null)?.status === 409) {
        setFieldError('El precio nuevo debe ser distinto del vigente.');
      } else {
        setSaveError(true);
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    const parsed = parsePriceInput(value, currentPrice, allowZero);
    if ('error' in parsed) {
      setFieldError(parsed.error);
      inputRef.current?.focus();
      return;
    }
    setFieldError(null);
    if (!getNotice) {
      await save(parsed.price);
      return;
    }
    setSaving(true);
    let body: string | null = null;
    try {
      body = await getNotice(parsed.price);
    } finally {
      setSaving(false);
    }
    // Sin contratos activos no hay aviso: se guarda directo.
    if (body) setNotice({ price: parsed.price, body });
    else await save(parsed.price);
  }

  const todayText = timeZone ? `, ${formatInstantDate(new Date(), timeZone)}` : '';

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent size="sm" busy={saving} initialFocusRef={inputRef}>
          <DialogHeader>
            <DialogTitle>
              {defining ? `Definir el precio del ${noun}` : `Cambiar el precio del ${noun}`}
            </DialogTitle>
            <DialogDescription>
              {defining
                ? `${name}. Todavía no tiene un precio vigente.`
                : `${name}. Precio vigente: ${formatMoney(currentPrice)}.`}
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <form
              id={formId}
              noValidate
              onSubmit={(event) => void handleSubmit(event)}
              className="space-y-4"
            >
              {saveError ? (
                <Alert variant="error">
                  <AlertTitle>No se guardó el precio</AlertTitle>
                  <AlertDescription>Inténtalo de nuevo en unos segundos.</AlertDescription>
                </Alert>
              ) : null}
              <Input
                ref={inputRef}
                label="Precio nuevo en pesos colombianos"
                requiredIndicator
                inputMode="numeric"
                autoComplete="off"
                className="tabular-nums"
                value={value}
                disabled={saving}
                helperText={`Escribe solo números, sin puntos ni comas. Sin IVA: el IVA se suma al facturar. Rige desde hoy${todayText}.`}
                error={fieldError ?? undefined}
                onChange={(event) => {
                  setValue(event.target.value);
                  setFieldError(null);
                }}
              />
            </form>
          </DialogBody>
          <DialogFooter>
            <Button
              type="button"
              variant="secondary"
              disabled={saving}
              onClick={() => onOpenChange(false)}
            >
              Cancelar
            </Button>
            <Button type="submit" form={formId} variant="primary" loading={saving}>
              Guardar precio
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={notice !== null}
        onOpenChange={(next) => {
          if (!next) setNotice(null);
        }}
        title={priceNoticeTitle(name)}
        description={notice?.body ?? ''}
        confirmLabel="Aplicar el precio nuevo"
        cancelLabel="Volver"
        loading={saving}
        onConfirm={() => {
          if (notice) void save(notice.price);
        }}
      />
    </>
  );
}
