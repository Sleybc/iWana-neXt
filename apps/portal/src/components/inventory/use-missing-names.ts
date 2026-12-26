'use client';

import { useMemo } from 'react';
import {
  inventoryApi,
  type InventoryItemRecord,
  type SerializedAssetRecord,
  type StockLocationRecord,
} from '@/lib/api-client';
import { drainInventoryLocations } from './inventory-list-pagination';
import { useStockQuery } from './use-stock-query';

// Nombres que una sección necesita y quien entra directo a ella no ha cargado. Pide solo lo que
// falta y, mientras no lo sepa, lo dice: nunca un identificador ni «no tiene».

const PENDING = 'Cargando…';

/** Nombre de cada ubicación: la lista completa, pedida solo si falta alguna. */
export function useLocationNames(
  ids: (string | null | undefined)[],
  locations: StockLocationRecord[],
  revision = 0,
) {
  const known = new Map(locations.map((location) => [location.id, location.name]));
  const needed = ids.some((id) => id && !known.has(id));
  const fetched = useStockQuery(
    async () =>
      needed
        ? new Map(
            (await drainInventoryLocations((params) => inventoryApi.listLocations(params))).map(
              (location) => [location.id, location.name],
            ),
          )
        : null,
    needed ? `locations-${revision}` : '',
  );

  return (id: string) =>
    known.get(id) ??
    fetched.data?.get(id) ??
    (fetched.data || fetched.failed ? 'Ubicación no disponible' : PENDING);
}

/** Los registros conocidos más los que faltan, pedidos uno a uno. */
function useRecordsById<T extends { id: string }>(
  ids: (string | null | undefined)[],
  known: T[],
  fetchOne: (id: string) => Promise<T>,
) {
  const knownIds = new Set(known.map((record) => record.id));
  const missing = [
    ...new Set(ids.filter((id): id is string => Boolean(id) && !knownIds.has(id as string))),
  ].sort();
  // atajo: una petición por registro que falta; si pesa, que la lista envíe el nombre.
  const fetched = useStockQuery(
    async () =>
      new Map(
        await Promise.all(
          missing.map(async (id) => [id, await fetchOne(id).catch(() => null)] as const),
        ),
      ),
    missing.join(),
  );
  // La referencia solo cambia al llegar datos: hay efectos que dependen de esta lista.
  const records = useMemo(() => {
    const found = [...(fetched.data?.values() ?? [])].filter((record) => record !== null);
    return found.length > 0 ? [...known, ...found] : known;
  }, [known, fetched.data]);
  const byId = new Map(records.map((record) => [record.id, record]));

  return {
    records,
    byId,
    /** Qué decir de un registro que no está. */
    placeholder: (id: string, unavailable: string) =>
      fetched.data?.has(id) || fetched.failed ? unavailable : PENDING,
  };
}

export function useItemsById(ids: (string | null | undefined)[], items: InventoryItemRecord[]) {
  return useRecordsById(ids, items, (id) => inventoryApi.getItem(id));
}

export function useAssetsById(ids: (string | null | undefined)[], assets: SerializedAssetRecord[]) {
  return useRecordsById(ids, assets, (id) => inventoryApi.getAsset(id));
}

/** Producto y ubicación de las filas de activos, que solo traen identificadores. */
export function useAssetNames(
  assets: SerializedAssetRecord[],
  items: InventoryItemRecord[],
  locations: StockLocationRecord[],
  revision: number,
) {
  const products = useItemsById(
    assets.map((asset) => asset.inventoryItemId),
    items,
  );
  const location = useLocationNames(
    assets.map((asset) => asset.currentLocationId),
    locations,
    revision,
  );

  return {
    itemName: ({ inventoryItemId: id }: SerializedAssetRecord) =>
      products.byId.get(id)?.name ?? products.placeholder(id, 'Producto no disponible'),
    locationName: ({ currentLocationId: id }: SerializedAssetRecord) =>
      id ? location(id) : 'Sin ubicación',
  };
}
