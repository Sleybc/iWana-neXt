import { formatMoney } from '@iwana/ui';

/** Textos del catálogo (contrato DS §3.40 «Ola 3»): una sola fuente para planes, productos y servicios. */
export type CatalogKind = 'plan' | 'product' | 'service';

export const CATALOG_KIND_LABELS: Record<
  CatalogKind,
  { singular: string; capital: string; priceLabel: string }
> = {
  plan: { singular: 'plan', capital: 'Plan', priceLabel: 'Precio mensual' },
  product: { singular: 'producto', capital: 'Producto', priceLabel: 'Precio' },
  service: { singular: 'servicio', capital: 'Servicio', priceLabel: 'Precio' },
};

const REACTIVATE = 'Puedes volver a activarlo cuando quieras.';

/** `null` o ausente: la lectura del conteo falló (nunca se pinta como cero). */
export type ContractsCount = number | null | undefined;

export function deactivateTitle(kind: CatalogKind, name: string): string {
  return `¿Desactivar el ${CATALOG_KIND_LABELS[kind].singular} «${name}»?`;
}

export function deactivateConfirmLabel(kind: CatalogKind): string {
  return `Desactivar ${CATALOG_KIND_LABELS[kind].singular}`;
}

/** Cuerpo del aviso de «Desactivar»; el de un plan dice cuántos contratos activos lo tienen. */
export function deactivateBody(kind: CatalogKind, contracts: ContractsCount): string {
  if (kind !== 'plan') {
    return `Dejará de poder venderse mientras esté inactivo. ${REACTIVATE}`;
  }
  const lead = 'Quedará inactivo y no se podrá elegir en contratos nuevos.';
  if (contracts == null) {
    return `${lead} No pudimos contar los contratos activos que lo tienen; seguirán facturando igual. ${REACTIVATE}`;
  }
  if (contracts === 0) return `${lead} Hoy ningún contrato activo lo tiene. ${REACTIVATE}`;
  if (contracts === 1) {
    return `${lead} Hoy 1 contrato activo lo tiene y seguirá facturando igual. ${REACTIVATE}`;
  }
  return `${lead} Hoy ${contracts} contratos activos lo tienen y seguirán facturando igual. ${REACTIVATE}`;
}

export function priceNoticeTitle(name: string): string {
  return `¿Aplicar el precio nuevo del plan «${name}»?`;
}

/** Aviso del cambio de precio de un plan (P1); `null` si ningún contrato activo lo tiene. */
export function priceNoticeBody(contracts: ContractsCount, price: number): string | null {
  const money = formatMoney(price);
  if (contracts == null) {
    return `No pudimos contar los contratos activos de este plan. Los contratos activos conservan el precio pactado. El precio nuevo, ${money}, aplica a contratos nuevos desde hoy.`;
  }
  if (contracts === 0) return null;
  if (contracts === 1) {
    return `1 contrato activo tiene este plan y conserva el precio pactado. El precio nuevo, ${money}, aplica a contratos nuevos desde hoy. El precio de ese contrato solo cambia con un cambio de plan.`;
  }
  return `${contracts} contratos activos tienen este plan y conservan el precio pactado. El precio nuevo, ${money}, aplica a contratos nuevos desde hoy. El precio de un contrato activo solo cambia con un cambio de plan.`;
}

export const catalogMessages = {
  saved: (name: string) => `Cambios guardados en «${name}».`,
  priceUpdated: (name: string, price: number) =>
    `Precio actualizado: ${name} cuesta ${formatMoney(price)} desde hoy.`,
  deactivated: (kind: CatalogKind, name: string) =>
    `${CATALOG_KIND_LABELS[kind].capital} desactivado: ${name}. Se puede volver a activar.`,
  activated: (kind: CatalogKind, name: string) =>
    `${CATALOG_KIND_LABELS[kind].capital} activado: ${name}.`,
} as const;
