import {
  AccessPermissionKey,
  bogotaCivilDate,
  getInventoryUnitOfMeasureLabelForQuantity,
  StockLocationStatus,
  type MobileUnitAbsenceRecord,
  type MobileUnitConfirmationStatus,
  type MobileUnitContentLine,
  type MobileUnitDelivery,
  type MobileUnitEntryLine,
  type MobileUnitHandoverRecord,
  type MobileUnitRecord,
} from '@iwana/shared';
import { ApiError } from '@/lib/api-client';
import { formatDateOnlyEsCo } from '@/lib/format-date';
import { formatInventoryQuantity } from '../inventory-labels';

export const MOBILE_UNITS_MANAGE = AccessPermissionKey.INVENTORY_MOBILE_UNITS_MANAGE;

export function mobileUnitHref(unitId: string): string {
  return `/dashboard/inventory?tab=mobile-units&unit=${encodeURIComponent(unitId)}`;
}

/** El mensaje de la API es el que explica un 400, 403, 404 o 409. */
export function mobileUnitErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError && [400, 403, 404, 409].includes(error.status)) {
    return error.message;
  }
  return fallback;
}

/** Día civil de Bogotá de un instante ISO. */
export function formatUnitDay(instant: string): string {
  return formatDateOnlyEsCo(bogotaCivilDate(new Date(instant)));
}

export function isReturnOverdue(expectedReturnOn: string): boolean {
  return expectedReturnOn < bogotaCivilDate();
}

/** «Sara», «Sara y Julián», «Sara, Julián y Laura». */
export function joinNames(names: readonly string[]): string {
  return new Intl.ListFormat('es-CO', { type: 'conjunction' }).format([...names]);
}

type BadgeTone = 'success' | 'warning' | 'error' | 'info' | 'neutral';

export interface UnitBadge {
  label: string;
  tone: BadgeTone;
}

export function unitBadges(unit: MobileUnitRecord): UnitBadge[] {
  if (unit.status !== StockLocationStatus.ACTIVE) return [{ label: 'Cerrada', tone: 'neutral' }];
  const overdue = [
    ...(unit.team?.supporters ?? []),
    ...(unit.team?.members ?? []).flatMap(({ away }) => (away ? [away] : [])),
  ].some(({ expectedReturnOn }) => isReturnOverdue(expectedReturnOn));
  const badges: UnitBadge[] = [];
  if (unit.handoverOpen) badges.push({ label: 'Relevo en curso', tone: 'info' });
  if (unit.deliveriesWithDifference > 0) badges.push({ label: 'Con diferencia', tone: 'error' });
  if (unit.pendingDeliveries > 0) badges.push({ label: 'Pendiente de confirmar', tone: 'warning' });
  if (overdue) badges.push({ label: 'Regreso vencido', tone: 'warning' });
  if (badges.length > 0) return badges;
  const { equipment, materials, tools } = unit.counts;
  return unit.vehicle || equipment + materials + tools > 0
    ? [{ label: 'Todo confirmado', tone: 'success' }]
    : [{ label: 'Sin material', tone: 'neutral' }];
}

export const CONFIRMATION_TEXT: Record<MobileUnitConfirmationStatus, string> = {
  PENDING: 'pendiente',
  ON_RETURN: 'confirma al volver',
  CONFIRMED: 'confirmó',
  DIFFERENCE: 'reportó una diferencia',
  CLOSED_WITHOUT: 'cerrado sin su confirmación',
  LEFT_UNCONFIRMED: 'salió sin confirmar',
  VOIDED: 'no se le pide',
};

export function deliveryBadge({ confirmations }: MobileUnitDelivery): UnitBadge {
  const has = (status: MobileUnitConfirmationStatus) =>
    confirmations.some((confirmation) => confirmation.status === status);
  if (has('DIFFERENCE')) return { label: 'Con diferencia', tone: 'error' };
  if (has('PENDING')) return { label: 'Pendiente de confirmar', tone: 'warning' };
  if (has('ON_RETURN')) return { label: 'Falta quien está fuera', tone: 'neutral' };
  if (has('CLOSED_WITHOUT') || has('LEFT_UNCONFIRMED'))
    return { label: 'Sin una confirmación', tone: 'neutral' };
  return { label: 'Confirmada', tone: 'success' };
}

export const MUTED = 'text-iwana-neutral-700 dark:text-iwana-neutral-400';
export const LIST = 'divide-y divide-line-subtle';
export const TITLE =
  'text-xl font-semibold text-iwana-primary outline-none md:text-2xl dark:text-white';
export const ROLE_LABELS = { LEAD: 'Responsable', ASSISTANT: 'Auxiliar' } as const;

export function quantityText(quantity: string, unitOfMeasure: string): string {
  return `${formatInventoryQuantity(quantity)} ${getInventoryUnitOfMeasureLabelForQuantity(Number(quantity), unitOfMeasure)}`;
}

export function entryText({
  itemName,
  serialNumber,
  quantity,
  unitOfMeasure,
}: MobileUnitEntryLine) {
  return `${itemName} (${serialNumber ? `serial ${serialNumber}` : quantityText(quantity, unitOfMeasure)})`;
}

export function contentKey(line: MobileUnitContentLine): string {
  return line.serializedAssetId ?? `${line.itemId}|${line.lotId}|${line.condition}`;
}

/** Sigue esperando algo de la persona. */
export function isWaiting({ status }: { status: MobileUnitConfirmationStatus }): boolean {
  return status === 'PENDING' || status === 'ON_RETURN' || status === 'DIFFERENCE';
}

export function isOpenAbsence({ endedAt, voidedAt }: MobileUnitAbsenceRecord): boolean {
  return !endedAt && !voidedAt;
}

export function handoverProgress({ confirmations }: MobileUnitHandoverRecord): string {
  const asked = confirmations.filter(({ status }) => status !== 'VOIDED');
  const confirmed = asked.filter(({ status }) => status === 'CONFIRMED').length;
  const missing = asked
    .filter(isWaiting)
    .map((person) =>
      person.status === 'ON_RETURN'
        ? `${person.displayName}, que confirma al volver`
        : person.displayName,
    );
  return `${confirmed} de ${asked.length} confirmaron${missing.length > 0 ? ` · ${missing.length > 1 ? 'faltan' : 'falta'} ${joinNames(missing)}` : ''}`;
}

/** Aviso al cambiar de responsable: sus órdenes abiertas dejan de descontar de la unidad. */
export function reassignNotice(previousLead: string): string {
  return `Reasigna las órdenes de trabajo abiertas de ${previousLead}: cuando se cierre el relevo ya no podrán descontar material de esta unidad.`;
}
