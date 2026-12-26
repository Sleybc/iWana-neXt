import type { ControlMethod, ProvisioningOrderContextDto } from '@iwana/shared';
import { Button, Input, cn, toneTextVariants, type InputProps } from '@iwana/ui';

type ProvisioningPlan = ProvisioningOrderContextDto['plan'];

/** Con un contrato elegido manda su plan: si no lo trae no hay plan, nunca el de otro. */
export function getSelectedPlan(
  context: ProvisioningOrderContextDto,
  contractId: string,
): ProvisioningPlan {
  if (!contractId) return context.plan;
  return context.contracts.find((contract) => contract.id === contractId)?.plan ?? null;
}

export function formatPlanSpeed(plan: ProvisioningPlan): string {
  return plan
    ? `${plan.downloadMbps ?? '—'} / ${plan.uploadMbps ?? '—'} Mbps`
    : 'Sin plan asociado';
}

export function getControlParameterLabel(method: ControlMethod): string {
  return method === 'SIMPLE_QUEUE_STATIC_IP' ? 'Nombre de la cola' : 'Lista de direcciones PCQ';
}

export function getSuggestedControlParameter(
  method: ControlMethod,
  queueName: string,
  plan: ProvisioningPlan,
): string {
  return method === 'SIMPLE_QUEUE_STATIC_IP' ? queueName : (plan?.pcqAddressList ?? '');
}

interface ControlParameterFieldProps extends Omit<InputProps, 'label' | 'value' | 'onChange'> {
  id: string;
  method: ControlMethod;
  value: string;
  /** Lista PCQ del plan vigente; vacía si no hay. */
  planList: string;
  onValueChange: (value: string) => void;
  onUsePlanList: () => void;
}

/**
 * Parámetro del método de control. Si la lista PCQ escrita no es la del plan, lo avisa sin bloquear.
 * La región `status` está siempre montada y su texto no depende de lo tecleado: se anuncia al
 * aparecer o al cambiar de plan, no en cada tecla.
 */
export function ControlParameterField({
  id,
  method,
  value,
  planList,
  onValueChange,
  onUsePlanList,
  ...inputProps
}: ControlParameterFieldProps) {
  const noticeId = `${id}-plan-list`;
  const differs = method === 'PCQ_ADDRESS_LIST' && value.trim() !== planList;

  return (
    <div className="space-y-1">
      <Input
        {...inputProps}
        id={id}
        label={getControlParameterLabel(method)}
        value={value}
        {...(differs ? { 'aria-describedby': noticeId } : {})}
        onChange={(event) => onValueChange(event.target.value)}
        autoComplete="off"
        spellCheck={false}
      />
      <p
        id={noticeId}
        role="status"
        className={cn('text-xs', toneTextVariants({ tone: 'warning' }))}
      >
        {!differs ? null : planList ? (
          <>
            La lista del plan es <span className="break-all font-mono">{planList}</span>.
          </>
        ) : (
          'No hay una lista registrada para el plan. Revisa la que escribiste.'
        )}
      </p>
      {differs && planList ? (
        <Button
          type="button"
          variant="link"
          disabled={inputProps.disabled}
          onClick={() => {
            onUsePlanList();
            // El botón desaparece: el foco vuelve al campo que acaba de cambiar.
            document.getElementById(id)?.focus();
          }}
        >
          Usar la lista del plan
        </Button>
      ) : null}
    </div>
  );
}
