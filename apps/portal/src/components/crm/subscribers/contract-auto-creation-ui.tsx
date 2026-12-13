// Cierre de venta fase 2 (spec 2026-11-11 B, D-F2, CA-2, CA-3): textos y avisos del contrato
// automático. Fuente única para la ficha, la tarjeta de servicio, el detalle y el paso «Contrato».
import Link from 'next/link';
import type { ContractAutoCreationIssue, ContractAutoCreationMissingField } from '@iwana/shared';
import { Alert, AlertDescription, AlertTitle, Button } from '@iwana/ui';
import { FISCAL_MISSING_FIELD_LABELS } from './subscriber-fiscal';

export const CONTRACT_AUTO_CREATION_FIELD_LABELS: Record<ContractAutoCreationMissingField, string> =
  {
    PLAN: 'Plan de la oportunidad',
    INSTALLATION_ADDRESS: 'Dirección del punto de servicio',
    SERVICE_USAGE: 'Uso del servicio (tipo de persona, segmento y estrato)',
    CONTRACTUAL_AUTHORIZATION: 'Autorización de tratamiento contractual',
    ...FISCAL_MISSING_FIELD_LABELS,
  };

/** IVA y RUT se completan en Tributario; el resto, en Datos. */
export function contractAutoCreationCompletionTab(
  missing: readonly ContractAutoCreationMissingField[],
): 'tributario' | 'datos' {
  return missing.some((field) => field === 'VAT_RESPONSIBILITY' || field === 'RUT_RESPONSIBILITIES')
    ? 'tributario'
    : 'datos';
}

export const BILLING_CYCLE_MISSING_COPY = {
  title: 'Falta ciclo de facturación',
  reason: 'Asigna el ciclo de facturación del contrato antes de firmarlo.',
} as const;

interface ContractAutoCreationIssueNoticeProps {
  issue: ContractAutoCreationIssue;
  onCompleteData: () => void;
  /** Destino del alta manual; null si el usuario no puede crear contratos. */
  createContractHref: string | null;
  className?: string;
}

/**
 * Aviso «No se pudo crear el contrato automáticamente» con lo que falta (CA-3). Vive en el
 * encabezado compacto de la ficha (spec MOD05 UISP §3, CA-7): banner de una línea y la lista de
 * faltantes en un detalle plegable, como el aviso fiscal, para no desplazar las tarjetas.
 */
export function ContractAutoCreationIssueNotice({
  issue,
  onCompleteData,
  createContractHref,
  className,
}: ContractAutoCreationIssueNoticeProps) {
  return (
    <Alert
      variant="warning"
      density="compact"
      {...(className ? { className } : {})}
      action={
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={onCompleteData}>
            Completar datos
          </Button>
          {createContractHref ? (
            <Button asChild size="sm">
              <Link href={createContractHref}>Crear contrato</Link>
            </Button>
          ) : null}
        </div>
      }
    >
      <div className="flex flex-wrap items-start gap-x-3">
        <AlertTitle>No se pudo crear el contrato automáticamente</AlertTitle>
        <details className="group text-sm text-iwana-neutral-800 dark:text-iwana-neutral-200">
          <summary className="inline-flex min-h-11 cursor-pointer items-center underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus md:min-h-6">
            Ver qué falta para el contrato ({issue.missing.length})
          </summary>
          <div className="pb-1">
            Completa estos datos o crea el contrato a mano:
            <ul
              aria-label="Datos que faltan para el contrato"
              className="mt-1 list-disc space-y-0.5 pl-5"
            >
              {issue.missing.map((field) => (
                <li key={field}>{CONTRACT_AUTO_CREATION_FIELD_LABELS[field]}</li>
              ))}
            </ul>
          </div>
        </details>
      </div>
    </Alert>
  );
}

/** Aviso «Falta ciclo de facturación» con su motivo (CA-2). */
export function BillingCycleMissingNotice({
  className,
  announce = false,
}: {
  className?: string;
  /** true donde el aviso aparece tras una acción (409 de la firma) y debe anunciarse. */
  announce?: boolean;
}) {
  return (
    <Alert
      variant="warning"
      density="compact"
      live={announce ? 'polite' : 'off'}
      {...(className ? { className } : {})}
    >
      <AlertTitle>{BILLING_CYCLE_MISSING_COPY.title}</AlertTitle>
      <AlertDescription>{BILLING_CYCLE_MISSING_COPY.reason}</AlertDescription>
    </Alert>
  );
}
