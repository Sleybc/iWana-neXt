'use client';

import type { RefObject } from 'react';
import { AccessPermissionKey, type ExecutionOrderAllowedAction } from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  CardContent,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@iwana/ui';

import { usePermissions } from '@/components/access-control/permissions-context';
import type { ExecutionOrderDetailResponse } from '@/lib/api-client';
import {
  EXECUTION_ORDER_ASSIGN_NEEDS_PLANNING,
  EXECUTION_ORDER_COMMAND_COPY,
  type ExecutionOrderCommandKind,
} from './execution-order-command-copy';
import {
  START_ALERT_TITLE,
  commitmentContextOf,
  getBlockedCopy,
  getPreStartHelp,
  getStartAlertDescription,
  shouldRenderStartAlert,
} from './execution-order-commitment-copy';
import {
  canInteract,
  canReachServer,
  canSendCommand,
  getExecutionOrderMoment,
  isTerminalStatus,
} from './execution-order-moment';
import { AlertTriangle, ChevronDown, Info } from 'lucide-react';

// B0 — bloque «Siguiente paso» (spec 2027-01-01 §1 y §5.3): solo ayuda o aviso
// y las acciones que llegan en `allowedActions`; sin contenido no se pinta.

export interface ExecutionOrderCommitmentSectionProps {
  order: ExecutionOrderDetailResponse;
  isSubmitting: boolean;
  offline: boolean;
  onStart: (notes?: string | null) => Promise<void>;
  /** Abre el diálogo del comando; sin él no hay botones de comando. */
  onOpenCommand?: ((kind: ExecutionOrderCommandKind) => void) | undefined;
  headingRef?: RefObject<HTMLHeadingElement | null> | undefined;
}

interface NextStepAction {
  key: string;
  label: string;
  run: () => void;
  loading?: boolean;
}

export function ExecutionOrderCommitmentSection({
  order,
  isSubmitting,
  offline,
  onStart,
  onOpenCommand,
  headingRef,
}: ExecutionOrderCommitmentSectionProps) {
  const { hasPermission } = usePermissions();
  const canSupervise = hasPermission(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_SUPERVISE);
  // La lista de personas es la de la agenda y exige su permiso.
  const canListPeople = hasPermission(AccessPermissionKey.WFM_PLANNING_READ);
  const moment = getExecutionOrderMoment(order.status);
  const interactive = canInteract(order, offline);
  // El estado solo retira: devolver a programación y ampliar el plazo del historial son de
  // órdenes cerradas y el resto, de vivas.
  const reachable = (action: ExecutionOrderAllowedAction) =>
    action === 'CREATE_FOLLOW_UP' || action === 'EXTEND_RETENTION'
      ? isTerminalStatus(order.status) && canReachServer(order, offline)
      : canSendCommand(order, offline);
  const offered = (action: ExecutionOrderAllowedAction) =>
    onOpenCommand !== undefined &&
    reachable(action) &&
    order.allowedActions?.includes(action) === true;

  const commandAction = (kind: ExecutionOrderCommandKind): NextStepAction[] =>
    offered(EXECUTION_ORDER_COMMAND_COPY[kind].action)
      ? [
          {
            key: kind,
            label: EXECUTION_ORDER_COMMAND_COPY[kind].title,
            run: () => onOpenCommand?.(kind),
          },
        ]
      : [];
  const canStart = order.allowedActions?.includes('START') === true;
  const startAction: NextStepAction[] =
    interactive && canStart
      ? [
          {
            key: 'start',
            label: 'Iniciar ejecución',
            run: () => void onStart('Inicio de ejecución en campo'),
            loading: isSubmitting,
          },
        ]
      : [];
  // Nadie recibe las dos; si llegaran, manda la de quien ejecuta.
  const unblockAction = commandAction('unblock');
  const primaries = [
    ...(unblockAction.length > 0 ? unblockAction : commandAction('unblockSupervised')),
    ...startAction,
    ...(canListPeople ? commandAction('assign') : []),
  ];
  const primary = primaries[0];
  const secondaries = [
    ...primaries.slice(1),
    ...(canListPeople ? commandAction('reassign') : []),
    ...commandAction('block'),
    ...commandAction('followUp'),
  ];
  // Destructiva: siempre dentro del menú, separada de las demás.
  const annul = commandAction('annul')[0];
  const single = secondaries.length === 1 ? secondaries[0] : undefined;
  // Ampliar el plazo va siempre en el menú, aunque sea la única acción.
  const extend = commandAction('extendRetention');
  const menuItems = [...(single ? [] : secondaries), ...extend];
  // Solo ampliar el plazo de una orden terminada no es un «siguiente paso».
  const onlyExtend =
    extend.length > 0 && primary === undefined && secondaries.length === 0 && annul === undefined;
  const hasActions =
    primary !== undefined || single !== undefined || menuItems.length > 0 || annul !== undefined;
  const needsPlanning = !canListPeople && (offered('ASSIGN') || offered('REASSIGN'));

  const context = commitmentContextOf(order, canSupervise);
  const showStartAlert = interactive && shouldRenderStartAlert(context);
  // Sin permiso para asignar, el aviso reemplaza la ayuda que invita a hacerlo.
  const preStartHelp =
    moment === 'pre-start' && interactive && !needsPlanning ? getPreStartHelp(context) : null;
  const blockedCopy = moment === 'blocked' ? getBlockedCopy(context) : null;
  const visible =
    blockedCopy !== null || hasActions || needsPlanning || showStartAlert || preStartHelp !== null;

  return (
    <>
      {visible ? (
        <section aria-labelledby="eo-commitment-heading">
          <Card density="compact">
            <CardContent>
              <h3
                id="eo-commitment-heading"
                ref={headingRef}
                tabIndex={-1}
                className="text-sm font-semibold text-iwana-primary dark:text-white/90"
              >
                {onlyExtend ? 'Acciones' : 'Siguiente paso'}
              </h3>
              {blockedCopy ? (
                <Alert variant="warning" icon={<AlertTriangle />} live="polite" className="mt-3">
                  <AlertTitle>{blockedCopy.title}</AlertTitle>
                  <AlertDescription>{blockedCopy.description}</AlertDescription>
                </Alert>
              ) : null}
              {needsPlanning ? (
                <p className="mt-3 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                  {EXECUTION_ORDER_ASSIGN_NEEDS_PLANNING}
                </p>
              ) : null}
              {hasActions ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  {primary ? (
                    <Button
                      key={primary.key}
                      type="button"
                      disabled={isSubmitting}
                      loading={primary.loading ?? false}
                      onClick={primary.run}
                    >
                      {primary.label}
                    </Button>
                  ) : null}
                  {single ? (
                    <Button
                      key={single.key}
                      type="button"
                      variant="secondary"
                      disabled={isSubmitting}
                      onClick={single.run}
                    >
                      {single.label}
                    </Button>
                  ) : null}
                  {menuItems.length > 0 || annul ? (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button type="button" variant="secondary" disabled={isSubmitting}>
                          Más acciones
                          <ChevronDown aria-hidden="true" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="start">
                        {menuItems.map((action) => (
                          <DropdownMenuItem key={action.key} onClick={action.run}>
                            {action.label}
                          </DropdownMenuItem>
                        ))}
                        {annul ? (
                          <>
                            {menuItems.length > 0 ? <DropdownMenuSeparator /> : null}
                            <DropdownMenuItem variant="danger" onClick={annul.run}>
                              {annul.label}
                            </DropdownMenuItem>
                          </>
                        ) : null}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ) : null}
                </div>
              ) : null}
              {preStartHelp ? (
                <p className="mt-2 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                  {preStartHelp}
                </p>
              ) : null}
              {showStartAlert ? (
                <Alert variant="primary" icon={<Info />} live="polite" className="mt-3">
                  <AlertTitle>{START_ALERT_TITLE}</AlertTitle>
                  <AlertDescription>
                    {getStartAlertDescription(order.assignee != null)}
                  </AlertDescription>
                </Alert>
              ) : null}
            </CardContent>
          </Card>
        </section>
      ) : null}

      {startAction.length > 0 && (
        <Alert variant="primary" icon={<Info />} live="polite">
          <AlertTitle>Inicia la ejecución para habilitar el checklist</AlertTitle>
          <AlertDescription>
            Aquí consultarás los requisitos; el registro queda bloqueado hasta el inicio. Pulsa
            Iniciar ejecución en Siguiente paso para comenzar.
          </AlertDescription>
        </Alert>
      )}
    </>
  );
}
