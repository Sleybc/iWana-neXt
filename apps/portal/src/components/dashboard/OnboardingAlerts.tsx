import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { Panel, Alert, AlertDescription, AlertTitle, Button, SkeletonBlock } from '@iwana/ui';
import type { DashboardAlert } from '@/lib/api-client';

export type OnboardingOperationState = 'unknown' | 'not-started' | 'active';

interface OnboardingAlertsProps {
  alerts: DashboardAlert[];
  isUpdating?: boolean;
  operationState?: OnboardingOperationState;
}

const FIRST_OPERATION_ACTIONS = [
  {
    title: 'Crea tu primer plan',
    meta: 'Define una oferta para comenzar a vender.',
    href: '/dashboard/commercial?tab=plans',
  },
  {
    title: 'Crea tu primera oportunidad',
    meta: 'Inicia el seguimiento comercial de un cliente.',
    href: '/dashboard/crm/expedientes#nueva-oportunidad',
  },
  {
    title: 'Programa tu primera visita',
    meta: 'Lleva tu primera visita a la agenda.',
    href: '/dashboard/scheduling?open=create',
  },
] as const;

function alertVariant(severity: DashboardAlert['severity']): 'primary' | 'warning' | 'error' {
  if (severity === 'error') return 'error';
  if (severity === 'warning') return 'warning';
  return 'primary';
}

function UpdatingNotice() {
  return (
    <p
      className="mb-3 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400"
      aria-live="polite"
    >
      Actualizando
    </p>
  );
}

function PendingStep({ alert, live }: { alert: DashboardAlert; live: 'polite' | 'off' }) {
  return (
    <Alert
      variant={alertVariant(alert.severity)}
      live={live}
      action={
        alert.href ? (
          <Button asChild variant="ghost" size="sm">
            <Link href={alert.href}>Ir a configuración</Link>
          </Button>
        ) : undefined
      }
    >
      <AlertTitle>{alert.title}</AlertTitle>
      {alert.description ? <AlertDescription>{alert.description}</AlertDescription> : null}
    </Alert>
  );
}

/**
 * Próximo paso de configuración (B2b).
 * Sin mapa de severidad local: `Alert` aporta contraste medido (DS §3.4).
 */
export function OnboardingAlerts({
  alerts,
  isUpdating = false,
  operationState = 'unknown',
}: OnboardingAlertsProps) {
  if (alerts.length === 0) {
    if (operationState === 'unknown') {
      return (
        <Panel density="compact" region={false} title="Estado de configuración" busy>
          {isUpdating ? <UpdatingNotice /> : null}
          <div className="space-y-3" role="status" aria-label="Cargando estado de configuración">
            <SkeletonBlock className="h-12 rounded-xl" />
            <SkeletonBlock className="h-12 rounded-xl" />
          </div>
        </Panel>
      );
    }

    if (operationState === 'not-started') {
      return (
        <Panel density="compact" region={false} title="Empieza tu operación">
          {isUpdating ? <UpdatingNotice /> : null}
          <nav aria-label="Primeros pasos de operación">
            <ul className="flex flex-col gap-3">
              {FIRST_OPERATION_ACTIONS.map((action) => (
                <li key={action.href} className="flex flex-col items-start gap-1">
                  <Button asChild variant="secondary" size="sm">
                    <Link href={action.href}>
                      {action.title}
                      <ArrowRight aria-hidden="true" />
                    </Link>
                  </Button>
                  <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    {action.meta}
                  </p>
                </li>
              ))}
            </ul>
          </nav>
        </Panel>
      );
    }

    if (operationState === 'active') return null;

    const _exhaustive: never = operationState;
    return _exhaustive;
  }

  const next = alerts[0]!;
  const rest = alerts.slice(1);
  const pendingCount = alerts.length;

  return (
    <Panel
      density="compact"
      region={false}
      title="Próximo paso de configuración"
      description={
        pendingCount > 1
          ? `${pendingCount} pendientes · empieza por el paso destacado`
          : 'Un paso pendiente para completar la configuración'
      }
    >
      {isUpdating ? <UpdatingNotice /> : null}
      <div className="space-y-3" role="list" aria-label="Pasos de configuración">
        <div role="listitem">
          <PendingStep alert={next} live="polite" />
        </div>

        {rest.length > 0 ? (
          <details className="rounded-xl border border-line-subtle px-3 py-2">
            <summary className="cursor-pointer text-sm font-medium text-iwana-primary dark:text-iwana-primary-300">
              {rest.length === 1
                ? 'Ver el pendiente restante'
                : `Ver los ${rest.length} pendientes restantes`}
            </summary>
            <div className="mt-3 space-y-3">
              {rest.map((alert) => (
                <div key={alert.id} role="listitem">
                  <PendingStep alert={alert} live="off" />
                </div>
              ))}
            </div>
          </details>
        ) : null}
      </div>
    </Panel>
  );
}
