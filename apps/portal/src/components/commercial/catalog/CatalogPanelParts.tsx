'use client';

import { useRef, type ReactNode, type RefObject } from 'react';
import { Eye } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  ConfirmDialog,
  OperationalSidePeek,
} from '@iwana/ui';
import { CatalogStatusBadge } from '@/components/commercial/catalog/CatalogStatusBadge';
import {
  hasMissingCurrentPrice,
  MissingCurrentPriceBadge,
} from '@/components/commercial/catalog/MissingCurrentPriceBadge';
import {
  CATALOG_KIND_LABELS,
  deactivateBody,
  deactivateConfirmLabel,
  deactivateTitle,
  type CatalogKind,
  type ContractsCount,
} from '@/components/commercial/catalog/catalog-copy';

/** Nombre de la fila: abre el panel; sin ninguna de las tres claves es texto (§3.40, Ola 3 §5). */
export function CatalogRowLink({
  kind,
  name,
  openable,
  readOnly,
  onOpen,
}: {
  kind: CatalogKind;
  name: string;
  openable: boolean;
  readOnly: boolean;
  onOpen: () => void;
}) {
  if (!openable) return <span className="font-semibold">{name}</span>;
  return (
    <Button type="button" variant="link" onClick={onOpen} className="text-left font-semibold">
      <span className="sr-only">
        {readOnly ? 'Ver el ' : 'Abrir el '}
        {CATALOG_KIND_LABELS[kind].singular}{' '}
      </span>
      {name}
    </Button>
  );
}

/** Cabecera del panel bajo el nombre: el tipo, el estado y, si falta, «Sin precio vigente». */
export function CatalogPeekHeaderMeta({
  kind,
  item,
  readOnly = false,
}: {
  kind: CatalogKind;
  item: { isActive: boolean; currentPrice?: string | null };
  readOnly?: boolean;
}) {
  return (
    <span className="flex flex-wrap items-center gap-2">
      <span>{CATALOG_KIND_LABELS[kind].capital}</span>
      <CatalogStatusBadge isActive={item.isActive} />
      {hasMissingCurrentPrice(item) ? <MissingCurrentPriceBadge /> : null}
      {readOnly ? (
        <Badge variant="neutral">
          <Eye className="size-3" aria-hidden="true" />
          Solo lectura
        </Badge>
      ) : null}
    </span>
  );
}

/** «Desactivar» es reversible: `primary`, con el foco en «Cancelar» y sin la palabra «eliminar». */
export function CatalogDeactivateDialog({
  open,
  onOpenChange,
  kind,
  name,
  contracts,
  loading,
  error,
  onConfirm,
  returnFocusFallbackRef,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  kind: CatalogKind;
  name: string;
  contracts: ContractsCount;
  loading: boolean;
  error: string | null;
  onConfirm: () => void;
  /** Botón de estado del panel: a él vuelve el foco al cerrar. */
  returnFocusFallbackRef?: RefObject<HTMLElement | null> | undefined;
}) {
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={deactivateTitle(kind, name)}
      description={deactivateBody(kind, contracts)}
      confirmLabel={deactivateConfirmLabel(kind)}
      loading={loading}
      onConfirm={onConfirm}
      {...(returnFocusFallbackRef ? { returnFocusFallbackRef } : {})}
    >
      {error ? (
        <Alert variant="error">
          <AlertTitle>No se pudo desactivar</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
    </ConfirmDialog>
  );
}

/** Panel de solo lectura (`commercial.prices.read` sin edición): datos en `DescriptionList` y solo «Cerrar». */
export function CatalogReadOnlyPeek({
  open,
  onClose,
  returnFocusFallbackRef,
  title,
  headerMeta,
  children,
}: {
  open: boolean;
  onClose: () => void;
  returnFocusFallbackRef?: RefObject<HTMLElement | null> | undefined;
  title: string;
  headerMeta: ReactNode;
  children: ReactNode;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  return (
    <OperationalSidePeek
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      {...(returnFocusFallbackRef ? { returnFocusFallbackRef } : {})}
      initialFocusRef={closeRef}
      eyebrow="Catálogo comercial"
      title={title}
      description={headerMeta}
      footer={
        <div className="flex justify-end">
          <Button ref={closeRef} type="button" variant="secondary" onClick={onClose}>
            Cerrar
          </Button>
        </div>
      }
    >
      <div className="space-y-6">{children}</div>
    </OperationalSidePeek>
  );
}
