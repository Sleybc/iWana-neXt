'use client';

import { useCallback, useRef, useState, type ReactNode, type RefObject } from 'react';
import { CatalogDeactivateDialog } from '@/components/commercial/catalog/CatalogPanelParts';
import { CatalogPriceDialog } from '@/components/commercial/catalog/CatalogPriceDialog';
import {
  catalogMessages,
  priceNoticeBody,
  type CatalogKind,
  type ContractsCount,
} from '@/components/commercial/catalog/catalog-copy';

interface CatalogActionItem {
  id: string;
  name: string;
  isActive: boolean;
  basePrice: number | null;
}

interface UseCatalogItemActionsOptions<T extends CatalogActionItem> {
  kind: CatalogKind;
  /** El ítem vigente de la lista (cambia tras recargar), para mostrar su precio al día. */
  getItem: (id: string) => T | undefined;
  setActive: (item: T, isActive: boolean) => Promise<void>;
  setPrice: (item: T, price: number) => Promise<void>;
  /** Solo planes: contratos activos del plan, releído del servidor antes del aviso. */
  readContracts?: ((item: T) => Promise<ContractsCount>) | undefined;
  /** Comodato: el cargo recurrente puede ser cero. */
  allowZeroPrice?: ((item: T) => boolean) | undefined;
  timeZone: string | null;
  reload: () => void;
  onSuccess: (message: string) => void;
  onError: (message: string) => void;
}

/**
 * Desactivar (reversible, con aviso), activar (sin aviso) y cambiar el precio de un ítem del
 * catálogo: la misma mecánica para planes, productos y servicios (contrato DS §3.40, Ola 3).
 */
export function useCatalogItemActions<T extends CatalogActionItem>({
  kind,
  getItem,
  setActive,
  setPrice,
  readContracts,
  allowZeroPrice,
  timeZone,
  reload,
  onSuccess,
  onError,
}: UseCatalogItemActionsOptions<T>): {
  statusBusy: boolean;
  /** Se pone en el botón «Desactivar»/«Activar» del panel. */
  statusButtonRef: RefObject<HTMLButtonElement | null>;
  toggleActive: (item: T) => Promise<void>;
  openPrice: (item: T) => void;
  /** Cambia tras fijar un precio, para que el historial se vuelva a pedir. */
  priceRefreshKey: number;
  dialogs: ReactNode;
} {
  const [statusBusy, setStatusBusy] = useState(false);
  const statusButtonRef = useRef<HTMLButtonElement | null>(null);
  const [target, setTarget] = useState<{ item: T; contracts: ContractsCount } | null>(null);
  const [deactivateError, setDeactivateError] = useState<string | null>(null);
  const [priceItemId, setPriceItemId] = useState<string | null>(null);
  const [priceRefreshKey, setPriceRefreshKey] = useState(0);
  const noun = kind === 'plan' ? 'el plan' : kind === 'product' ? 'el producto' : 'el servicio';

  // Si la relectura falla es «sin conteo»: no bloquea la acción, que no daña ningún contrato.
  const contractsOf = useCallback(
    async (item: T): Promise<ContractsCount> => {
      if (!readContracts) return undefined;
      try {
        return await readContracts(item);
      } catch {
        return null;
      }
    },
    [readContracts],
  );

  const toggleActive = async (item: T) => {
    if (statusBusy) return;
    setStatusBusy(true);
    try {
      if (item.isActive) {
        setDeactivateError(null);
        setTarget({ item, contracts: await contractsOf(item) });
        return;
      }
      await setActive(item, true);
      onSuccess(catalogMessages.activated(kind, item.name));
      reload();
    } catch {
      onError(`No pudimos activar ${noun}. Inténtalo de nuevo.`);
    } finally {
      setStatusBusy(false);
    }
  };

  const confirmDeactivate = async () => {
    if (!target) return;
    setStatusBusy(true);
    setDeactivateError(null);
    try {
      await setActive(target.item, false);
      onSuccess(catalogMessages.deactivated(kind, target.item.name));
      setTarget(null);
      reload();
    } catch {
      setDeactivateError(`No pudimos desactivar ${noun}. Inténtalo de nuevo.`);
    } finally {
      setStatusBusy(false);
    }
  };

  const priceItem = priceItemId ? getItem(priceItemId) : undefined;

  const dialogs = (
    <>
      <CatalogDeactivateDialog
        open={target !== null}
        onOpenChange={(open) => {
          if (!open) {
            setTarget(null);
            setDeactivateError(null);
          }
        }}
        kind={kind}
        name={target?.item.name ?? ''}
        contracts={target?.contracts}
        loading={statusBusy}
        error={deactivateError}
        onConfirm={() => void confirmDeactivate()}
        returnFocusFallbackRef={statusButtonRef}
      />
      {priceItem ? (
        <CatalogPriceDialog
          open
          onOpenChange={(open) => {
            if (!open) setPriceItemId(null);
          }}
          kind={kind}
          name={priceItem.name}
          currentPrice={priceItem.basePrice}
          timeZone={timeZone}
          allowZero={allowZeroPrice?.(priceItem) ?? false}
          onSave={(price) => setPrice(priceItem, price)}
          getNotice={
            readContracts
              ? async (price) => priceNoticeBody(await contractsOf(priceItem), price)
              : undefined
          }
          onSaved={(price) => {
            onSuccess(catalogMessages.priceUpdated(priceItem.name, price));
            setPriceRefreshKey((key) => key + 1);
            reload();
          }}
        />
      ) : null}
    </>
  );

  return {
    statusBusy,
    statusButtonRef,
    toggleActive,
    openPrice: (item) => setPriceItemId(item.id),
    priceRefreshKey,
    dialogs,
  };
}
