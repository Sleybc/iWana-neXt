'use client';

import type { FormEventHandler, ReactNode, RefObject } from 'react';
import { Button, OperationalSidePeek } from '@iwana/ui';

interface NetworkCatalogDrawerFrameProps {
  open: boolean;
  title: string;
  description: string;
  formId: string;
  submitLabel: string;
  submitAriaDisabled?: boolean;
  submitDisabled?: boolean;
  submitVisible?: boolean;
  submitting: boolean;
  secondaryAction?: { label: string; onClick: () => void; disabled?: boolean };
  initialFocusRef?: RefObject<HTMLElement | null>;
  onSubmit: FormEventHandler<HTMLFormElement>;
  onClose: () => void;
  children: ReactNode;
}

/**
 * Panel lateral de los formularios del catálogo de red (§3.29, §3.16): `OperationalSidePeek` del
 * DS. La inercia del shell, el foco de retorno, Escape y la guarda del velo con campos tocados
 * los resuelve el primitive; este marco ya no emite el evento de drawer modal del portal.
 */
export function NetworkCatalogDrawerFrame({
  open,
  title,
  description,
  formId,
  submitLabel,
  submitAriaDisabled = false,
  submitDisabled = false,
  submitVisible = true,
  submitting,
  secondaryAction,
  initialFocusRef,
  onSubmit,
  onClose,
  children,
}: NetworkCatalogDrawerFrameProps) {
  return (
    <OperationalSidePeek
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      eyebrow="Catálogo de red"
      title={title}
      description={description}
      busy={submitting}
      {...(initialFocusRef ? { initialFocusRef } : {})}
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          {secondaryAction ? (
            <Button
              type="button"
              variant="secondary"
              onClick={secondaryAction.onClick}
              disabled={submitting || secondaryAction.disabled}
            >
              {secondaryAction.label}
            </Button>
          ) : null}
          <Button type="button" variant="ghost" onClick={onClose} disabled={submitting}>
            Cancelar
          </Button>
          {submitVisible ? (
            <Button
              type="submit"
              form={formId}
              variant="primary"
              loading={submitting}
              disabled={submitting || submitDisabled}
              aria-disabled={submitAriaDisabled || undefined}
            >
              {submitLabel}
            </Button>
          ) : null}
        </div>
      }
    >
      <form id={formId} onSubmit={onSubmit}>
        {children}
      </form>
    </OperationalSidePeek>
  );
}
