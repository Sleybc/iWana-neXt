import Link from 'next/link';
import type { ExpedienteActivationRequirements } from '@/lib/api-client';
import {
  FISCAL_MISSING_FIELD_LABELS,
  FISCAL_MISSING_FIELD_TABS,
  filterFiscalMissingFields,
} from '@/components/crm/subscribers/subscriber-fiscal';

/** Línea para quien no puede abrir la ficha del suscriptor. */
export const REQUEST_COMPLETION_LINE = 'Pide a quien administra suscriptores que los complete.';

export interface SubscriberPendingRow {
  key: string;
  text: string;
  tab: 'tributario' | 'datos';
}

/** Una fila por dato que falta: los fiscales con su pestaña y, si falta, el contacto en «Datos». */
export function buildSubscriberPendingRows(
  requirements: Partial<ExpedienteActivationRequirements> | null | undefined,
): SubscriberPendingRow[] {
  const rows: SubscriberPendingRow[] = filterFiscalMissingFields(requirements?.fiscalMissing).map(
    (field) => {
      const { tab, label } = FISCAL_MISSING_FIELD_TABS[field];
      return {
        key: field,
        text: `${FISCAL_MISSING_FIELD_LABELS[field]} — ficha del suscriptor, pestaña ${label}`,
        tab,
      };
    },
  );
  if (requirements?.contactMissing) {
    rows.push({
      key: 'CONTACT',
      text: 'Teléfono o correo de contacto — ficha del suscriptor, pestaña Datos',
      tab: 'datos',
    });
  }
  return rows;
}

/** Lista de pendientes del suscriptor; sin `subscriberId` va como texto, sin enlaces. */
export function SubscriberPendingList({
  rows,
  subscriberId,
  onNavigate,
}: {
  rows: SubscriberPendingRow[];
  subscriberId: string | null;
  onNavigate?: () => void;
}) {
  return (
    <ul className="mt-1 list-disc space-y-0.5 pl-5">
      {rows.map((row) => (
        <li key={row.key}>
          {subscriberId ? (
            <Link
              href={`/dashboard/crm/subscribers/${subscriberId}?tab=${row.tab}`}
              className="underline underline-offset-2"
              {...(onNavigate ? { onClick: onNavigate } : {})}
            >
              {row.text}
            </Link>
          ) : (
            row.text
          )}
        </li>
      ))}
    </ul>
  );
}
