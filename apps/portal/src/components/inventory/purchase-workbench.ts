'use client';

import {
  PurchaseOrderStatus,
  PurchaseRequestAwardCoverage,
  PurchaseRequestLineStatus,
  PurchaseRequestStatus,
  PurchaseRfqStatus,
} from '@iwana/shared';
import type { PurchaseRequestDetailRecord, PurchaseRequestLineRecord } from '@/lib/api-client';

export type PurchaseWorkbenchTab =
  | 'summary'
  | 'lines'
  | 'cotizar'
  | 'approval'
  | 'awards'
  | 'orders'
  | 'receipts';

export type PurchaseWorkbenchPhase = 'prepare' | 'decide' | 'fulfill';

export type CotizarPrimarySection = 'invitations' | 'comparison' | 'manual';

export interface PurchaseNextAction {
  message: string;
  suggestedTab: PurchaseWorkbenchTab;
  /** Banner informativo de cierre; sin CTA de navegación. */
  terminal?: boolean;
}

export const PURCHASE_WORKBENCH_PHASE_ORDER: PurchaseWorkbenchPhase[] = [
  'prepare',
  'decide',
  'fulfill',
];

export const PURCHASE_WORKBENCH_PHASE_LABELS: Record<PurchaseWorkbenchPhase, string> = {
  prepare: 'Preparar',
  decide: 'Decidir',
  fulfill: 'Abastecer',
};

export const PURCHASE_WORKBENCH_PHASE_TABS: Record<PurchaseWorkbenchPhase, PurchaseWorkbenchTab[]> =
  {
    prepare: ['summary', 'lines'],
    decide: ['cotizar', 'approval', 'awards'],
    fulfill: ['orders', 'receipts'],
  };

export function getPurchaseWorkbenchPhase(tab: PurchaseWorkbenchTab): PurchaseWorkbenchPhase {
  for (const phase of PURCHASE_WORKBENCH_PHASE_ORDER) {
    if (PURCHASE_WORKBENCH_PHASE_TABS[phase].includes(tab)) {
      return phase;
    }
  }
  return 'prepare';
}

export function getSuggestedPurchaseWorkbenchPhase(
  detail: PurchaseRequestDetailRecord | null,
): PurchaseWorkbenchPhase {
  const nextAction = getPurchaseNextAction(detail);
  if (!nextAction) {
    return 'prepare';
  }
  return getPurchaseWorkbenchPhase(nextAction.suggestedTab);
}

/** Fases visitables: hasta la sugerida, más fases con contenido histórico. */
export function canVisitPurchaseWorkbenchPhase(
  phase: PurchaseWorkbenchPhase,
  detail: PurchaseRequestDetailRecord | null,
): boolean {
  const suggested = getSuggestedPurchaseWorkbenchPhase(detail);
  const suggestedIndex = PURCHASE_WORKBENCH_PHASE_ORDER.indexOf(suggested);
  const phaseIndex = PURCHASE_WORKBENCH_PHASE_ORDER.indexOf(phase);
  if (phaseIndex <= suggestedIndex) {
    return true;
  }
  if (phase === 'decide') {
    return Boolean(
      detail &&
      (detail.quotes.length > 0 ||
        detail.rfq != null ||
        detail.awards.length > 0 ||
        detail.request.status === PurchaseRequestStatus.PENDING_APPROVAL ||
        detail.request.status === PurchaseRequestStatus.APPROVED ||
        detail.request.status === PurchaseRequestStatus.CONVERTED_TO_PO),
    );
  }
  if (phase === 'fulfill') {
    return Boolean(
      detail &&
      (detail.orders.length > 0 ||
        detail.request.status === PurchaseRequestStatus.APPROVED ||
        detail.request.status === PurchaseRequestStatus.CONVERTED_TO_PO),
    );
  }
  return true;
}

export function resolveTabForPurchaseWorkbenchPhase(
  phase: PurchaseWorkbenchPhase,
  detail: PurchaseRequestDetailRecord | null,
  currentTab?: PurchaseWorkbenchTab,
): PurchaseWorkbenchTab {
  const tabs = PURCHASE_WORKBENCH_PHASE_TABS[phase];
  if (currentTab && tabs.includes(currentTab)) {
    return currentTab;
  }
  const suggestedTab = getPurchaseNextAction(detail)?.suggestedTab;
  if (suggestedTab && tabs.includes(suggestedTab)) {
    return suggestedTab;
  }
  return tabs[0] ?? 'summary';
}

/**
 * Matriz D3 + escalón Fase 28 — bloque primario expandido en Cotizar.
 * `canStartRfq` (sin ronda y sin cotizaciones) rinde la ronda como camino
 * primario, inmediatamente después de `hasActiveRfq` y antes de la
 * comparación, que conserva la prioridad con cotizaciones registradas
 * (CA-24-06 intacto).
 */
export function getCotizarPrimarySection(input: {
  hasActiveRfq: boolean;
  canStartRfq: boolean;
  quotesCount: number;
  canAddQuote: boolean;
}): CotizarPrimarySection {
  if (input.hasActiveRfq) {
    return 'invitations';
  }
  if (input.canStartRfq) {
    return 'invitations';
  }
  if (input.quotesCount > 0) {
    return 'comparison';
  }
  if (input.canAddQuote) {
    return 'manual';
  }
  return 'invitations';
}

/** Etiqueta del CTA de siguiente acción cuando el usuario está en otra pestaña. */
export function getPurchaseNextActionCtaLabel(action: PurchaseNextAction): string {
  switch (action.suggestedTab) {
    case 'cotizar':
      return 'Ir a cotizar';
    case 'approval':
      return 'Ir a aprobación';
    case 'awards':
      return 'Ir a adjudicación';
    case 'orders':
      return 'Ir a órdenes';
    case 'receipts':
      return 'Ir a recepciones';
    case 'lines':
      return 'Ir a líneas';
    default:
      return 'Continuar';
  }
}

export const PURCHASE_WORKBENCH_TAB_LABELS: Record<PurchaseWorkbenchTab, string> = {
  summary: 'Resumen',
  lines: 'Líneas',
  cotizar: 'Cotizar',
  approval: 'Aprobación',
  awards: 'Adjudicación',
  orders: 'Órdenes',
  receipts: 'Recepciones',
};

/** Remapea tabs legacy (`rfq`/`quotes`) al valor fusionado `cotizar`. */
export function normalizePurchaseWorkbenchTab(tab: string): PurchaseWorkbenchTab {
  if (tab === 'rfq' || tab === 'quotes') {
    return 'cotizar';
  }

  if (tab in PURCHASE_WORKBENCH_TAB_LABELS) {
    return tab as PurchaseWorkbenchTab;
  }

  return 'summary';
}

/** Líneas que todavía no tienen orden que las cubra entera. */
const UNORDERED_LINE_STATUSES: ReadonlySet<PurchaseRequestLineStatus> = new Set([
  PurchaseRequestLineStatus.OPEN,
  PurchaseRequestLineStatus.PENDING_QUOTE,
  PurchaseRequestLineStatus.AWARDED,
]);

/** Lo solicitado menos lo ya ordenado; sin ese dato, lo solicitado. */
export function remainingToOrder(line: PurchaseRequestLineRecord): number {
  const remaining = Number(line.quantityRequested) - Number(line.orderedQuantity ?? 0);
  return Math.max(0, Math.round(remaining * 100) / 100);
}

export function isUnorderedLine(line: PurchaseRequestLineRecord): boolean {
  return (
    Boolean(line.inventoryItemId) &&
    UNORDERED_LINE_STATUSES.has(line.lineStatus) &&
    remainingToOrder(line) > 0
  );
}

/** Eje de cobertura derivado: raíz del detalle, luego `request` (ambos opcionales). */
function resolveDetailAwardCoverage(
  detail: PurchaseRequestDetailRecord,
): PurchaseRequestAwardCoverage | null {
  return detail.awardCoverage ?? detail.request.awardCoverage ?? null;
}

function hasPendingAwardableLines(detail: PurchaseRequestDetailRecord): boolean {
  const awardedLineIds = new Set(detail.awards.map((award) => award.purchaseRequestLineId));
  return detail.lines.some((line) => isUnorderedLine(line) && !awardedLineIds.has(line.id));
}

/** Productos elegibles aún sin adjudicar (sin award vigente, sin ciclo terminado). */
function countPendingAwardLines(detail: PurchaseRequestDetailRecord): number {
  const awardedLineIds = new Set(detail.awards.map((award) => award.purchaseRequestLineId));
  return detail.lines.filter((line) => isUnorderedLine(line) && !awardedLineIds.has(line.id))
    .length;
}

export function getPurchaseNextAction(
  detail: PurchaseRequestDetailRecord | null,
): PurchaseNextAction | null {
  if (!detail?.request) {
    return null;
  }

  const { request, approvalPolicy, orders, rfq } = detail;

  if (request.status === PurchaseRequestStatus.REJECTED) {
    return {
      message: 'Esta solicitud fue rechazada. No hay más pasos en esta solicitud.',
      suggestedTab: 'summary',
      terminal: true,
    };
  }

  if (request.status === PurchaseRequestStatus.CANCELLED) {
    return {
      message: 'Esta solicitud fue cancelada. No hay más pasos en esta solicitud.',
      suggestedTab: 'summary',
      terminal: true,
    };
  }

  if (rfq?.rfq) {
    if (rfq.rfq.status === PurchaseRfqStatus.DRAFT) {
      return {
        message: 'Invita proveedores y envía la solicitud de cotización.',
        suggestedTab: 'cotizar',
      };
    }

    if (
      rfq.rfq.status === PurchaseRfqStatus.SENT ||
      rfq.rfq.status === PurchaseRfqStatus.RECEIVING
    ) {
      return {
        message: 'Haz seguimiento de invitaciones y respuestas de proveedores.',
        suggestedTab: 'cotizar',
      };
    }
  }

  if (request.status === PurchaseRequestStatus.DRAFT) {
    return {
      message: 'Puedes abrir una ronda de cotización o registrar una cotización sin ronda formal.',
      suggestedTab: 'cotizar',
    };
  }

  if (request.status === PurchaseRequestStatus.PENDING_QUOTES) {
    return {
      message: 'Registra al menos una cotización para poder seguir.',
      suggestedTab: 'cotizar',
    };
  }

  if (request.status === PurchaseRequestStatus.PENDING_APPROVAL) {
    if (approvalPolicy.requiresException) {
      return {
        message: 'Completa el motivo de excepción y aprueba la solicitud.',
        suggestedTab: 'approval',
      };
    }

    if (approvalPolicy.canApprove) {
      return {
        message: 'Aprueba la solicitud para habilitar la orden de compra.',
        suggestedTab: 'approval',
      };
    }

    return {
      message:
        approvalPolicy.blockingReason ?? 'Revisa los requisitos pendientes antes de aprobar.',
      suggestedTab: 'approval',
    };
  }

  // Una orden manual puede cubrir todo sin que la solicitud haya cambiado aún de estado.
  const nothingLeftToOrder =
    orders.some((order) => order.status !== PurchaseOrderStatus.CANCELLED) &&
    !detail.lines.some(isUnorderedLine);

  if (request.status === PurchaseRequestStatus.APPROVED && !nothingLeftToOrder) {
    if (hasPendingAwardableLines(detail)) {
      // Con órdenes parciales ya emitidas, la guía indica cuántos productos
      // quedan por adjudicar (spec §9: `PARTIALLY_ORDERED` = «Órdenes parciales»).
      if (resolveDetailAwardCoverage(detail) === PurchaseRequestAwardCoverage.PARTIALLY_ORDERED) {
        const pending = countPendingAwardLines(detail);
        const productWord = pending === 1 ? 'producto' : 'productos';
        return {
          message: `Ya hay órdenes parciales: quedan ${pending} ${productWord} por adjudicar.`,
          suggestedTab: 'awards',
        };
      }

      return {
        message: 'Adjudica las líneas aprobadas antes de generar la orden.',
        suggestedTab: 'awards',
      };
    }

    return {
      message: 'Genera la orden de compra para iniciar el abastecimiento.',
      suggestedTab: 'orders',
    };
  }

  if (
    request.status === PurchaseRequestStatus.CONVERTED_TO_PO ||
    request.status === PurchaseRequestStatus.APPROVED
  ) {
    const pendingReceipt = orders.some(
      (order) =>
        order.status === PurchaseOrderStatus.APPROVED ||
        order.status === PurchaseOrderStatus.PARTIALLY_RECEIVED,
    );

    if (pendingReceipt) {
      return {
        message: 'Registra la recepción para actualizar el inventario.',
        suggestedTab: 'receipts',
      };
    }

    if (orders.some((order) => order.status === PurchaseOrderStatus.PENDING_APPROVAL)) {
      return {
        message:
          'Hay una orden pendiente de aprobación: debe aprobarla alguien distinto de quien la creó.',
        suggestedTab: 'orders',
      };
    }

    return {
      message: request.closedWithShortage
        ? 'La orden se cerró con faltantes. El flujo de esta solicitud está cerrado.'
        : 'La mercancía ya fue recibida. El flujo de esta solicitud está cerrado.',
      suggestedTab: 'receipts',
      terminal: true,
    };
  }

  return null;
}
