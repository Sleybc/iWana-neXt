'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  CONTROL_METHODS,
  CreateIpv4NetworkBodySchema,
  UpdateIpv4NetworkBodySchema,
} from '@iwana/shared';
import type {
  Ipv4NetworkExtendedDto,
  RouterInterfaceDto,
  UpdateIpv4NetworkBody,
} from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DescriptionItem,
  DescriptionList,
  Input,
  NetworkAddressCell,
  Select,
  SkeletonBlock,
} from '@iwana/ui';
import { useForm } from 'react-hook-form';
import type { FieldErrors } from 'react-hook-form';
import { networkApi } from '@/lib/api-client';
import { splitExcludedIps } from './ipv4-network-form';
import {
  getControlMethodLabel,
  getInterfaceStatusLabel,
  getNetworkApiErrorMessage,
  NETWORK_CATALOG_FIELD_HINTS,
} from './network-catalog-labels';

interface Ipv4NetworkEditDialogProps {
  open: boolean;
  network: Ipv4NetworkExtendedDto | null;
  onClose: () => void;
  /** Tras guardar, antes de cerrar: la pantalla recarga su lista y avisa en su región `status`. */
  onSaved: () => Promise<void>;
  /** Destino del foco si el control que abrió el diálogo ya no existe (§3.16, req. 4). */
  returnFocusFallbackRef?: RefObject<HTMLElement | null>;
}

interface NetworkFormValues {
  interfaceId: string;
  name: string;
  assignableFrom: string;
  assignableTo: string;
  excludedIpsText: string;
  defaultControlMethod: (typeof CONTROL_METHODS)[number];
}

function buildNetworkFormSchema(network: Ipv4NetworkExtendedDto | null) {
  return z
    .object({
      interfaceId: z.string(),
      name: z.string(),
      assignableFrom: z.string(),
      assignableTo: z.string(),
      excludedIpsText: z.string(),
      defaultControlMethod: z.enum(CONTROL_METHODS),
    })
    .superRefine((values, context) => {
      const excludedIps = splitExcludedIps(values.excludedIpsText);
      // El contrato compartido valida; aquí solo se traduce el mensaje de cada campo. El bloque y la
      // puerta de enlace no se editan: se toman de la red para que el rango se valide contra ellos.
      const result = CreateIpv4NetworkBodySchema.safeParse({
        routerId: network?.routerId ?? '',
        name: values.name.trim(),
        cidr: network?.cidr ?? '',
        gateway: network?.gateway ?? '',
        assignableFrom: values.assignableFrom.trim(),
        assignableTo: values.assignableTo.trim(),
        ...(excludedIps ? { excludedIps } : {}),
        defaultControlMethod: values.defaultControlMethod,
      });
      if (result.success) return;

      for (const issue of result.error.issues) {
        const field = issue.path[0];
        const formField = field === 'excludedIps' ? 'excludedIpsText' : field;
        if (
          formField === 'name' ||
          formField === 'assignableFrom' ||
          formField === 'assignableTo' ||
          formField === 'excludedIpsText' ||
          formField === 'defaultControlMethod'
        ) {
          const message =
            formField === 'name' && issue.code === 'too_small'
              ? 'Ingresa un nombre para la red.'
              : formField === 'name' && issue.code === 'too_big'
                ? 'El nombre puede tener hasta 120 caracteres.'
                : formField === 'excludedIpsText' && issue.code === 'too_big'
                  ? 'Puedes excluir hasta 256 direcciones IPv4.'
                  : formField === 'defaultControlMethod'
                    ? 'Selecciona un método de control válido.'
                    : issue.message;
          context.addIssue({ code: 'custom', path: [formField], message });
        }
      }
    });
}

function formDefaults(network: Ipv4NetworkExtendedDto | null): NetworkFormValues {
  return {
    interfaceId: network?.interfaceId ?? '',
    name: network?.name ?? '',
    assignableFrom: network?.assignableFrom ?? '',
    assignableTo: network?.assignableTo ?? '',
    excludedIpsText: network?.excludedIps.join(', ') ?? '',
    defaultControlMethod: network?.defaultControlMethod ?? CONTROL_METHODS[0],
  };
}

/**
 * «Editar red IPv4» en un `Dialog md` (D2-1, spec 2026-12-13 §2.3): el bloque y la puerta de enlace
 * quedan como datos de solo lectura y los seis campos editables conservan el payload de siempre
 * (solo lo que cambia, con la versión). Reglas R1 a R5 los resuelve el `Dialog` del DS.
 */
export function Ipv4NetworkEditDialog({
  open,
  network,
  onClose,
  onSaved,
  returnFocusFallbackRef,
}: Ipv4NetworkEditDialogProps) {
  const formId = `ipv4-network-edit-${useId()}`;
  const nameFocusRef = useRef<HTMLInputElement | null>(null);
  const submittingRef = useRef(false);
  const [interfaces, setInterfaces] = useState<RouterInterfaceDto[]>([]);
  const [interfacesLoading, setInterfacesLoading] = useState(false);
  const [interfacesError, setInterfacesError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const networkFormSchema = useMemo(() => buildNetworkFormSchema(network), [network]);
  const { register, handleSubmit, reset, watch, formState } = useForm<NetworkFormValues>({
    resolver: zodResolver(networkFormSchema),
    defaultValues: formDefaults(null),
    shouldFocusError: false,
  });
  const values = watch();
  const nameRegistration = register('name');

  useEffect(() => {
    if (!open) return;
    reset(formDefaults(network));
    setSubmitError(null);
  }, [network, open, reset]);

  useEffect(() => {
    if (!open || !network) return;
    let active = true;
    setInterfacesLoading(true);
    setInterfacesError(null);
    void networkApi
      .listRouterInterfaces(network.routerId, { page: 1, limit: 100 })
      .then((result) => {
        if (active) setInterfaces(result.data);
      })
      .catch((error: unknown) => {
        if (active) {
          setInterfacesError(
            getNetworkApiErrorMessage(error, 'No pudimos cargar las interfaces del router.'),
          );
        }
      })
      .finally(() => {
        if (active) setInterfacesLoading(false);
      });
    return () => {
      active = false;
    };
  }, [network, open]);

  const close = () => {
    if (isSubmitting) return;
    onClose();
  };

  const focusFirstInvalid = (errors: FieldErrors<NetworkFormValues>) => {
    // R4: en un diálogo, el foco va al primer campo inválido y no hay resumen.
    const order: (keyof NetworkFormValues)[] = [
      'name',
      'assignableFrom',
      'assignableTo',
      'excludedIpsText',
      'defaultControlMethod',
    ];
    const first = order.find((field) => errors[field]);
    if (first) document.getElementById(`${formId}-${first}`)?.focus();
  };

  const onSubmit = handleSubmit(async (formValues) => {
    if (!network || submittingRef.current) return;
    submittingRef.current = true;
    setIsSubmitting(true);
    setSubmitError(null);
    const excludedIps = splitExcludedIps(formValues.excludedIpsText);
    try {
      const currentInterfaceId = network.interfaceId ?? '';
      const interfaceChanged = formValues.interfaceId !== currentInterfaceId;
      const selectedInterface = interfaces.find((item) => item.id === formValues.interfaceId);
      if (interfaceChanged && formValues.interfaceId && !selectedInterface) {
        throw new Error('No pudimos validar la interfaz seleccionada. Vuelve a cargar la lista.');
      }
      const body: UpdateIpv4NetworkBody = UpdateIpv4NetworkBodySchema.parse({
        name: formValues.name.trim(),
        assignableFrom: formValues.assignableFrom.trim(),
        assignableTo: formValues.assignableTo.trim(),
        ...(excludedIps ? { excludedIps } : { excludedIps: [] }),
        defaultControlMethod: formValues.defaultControlMethod,
        ...(interfaceChanged
          ? formValues.interfaceId && selectedInterface
            ? { interfaceId: selectedInterface.id, interfaceVersion: selectedInterface.version }
            : { interfaceId: null }
          : {}),
        version: network.version,
      });
      await networkApi.updateIpv4Network(network.id, body);
      await onSaved();
      submittingRef.current = false;
      setIsSubmitting(false);
      onClose();
      return;
    } catch (error) {
      setSubmitError(
        getNetworkApiErrorMessage(
          error,
          'No pudimos guardar la red IPv4. Revisa los datos e intenta nuevamente.',
        ),
      );
    }
    submittingRef.current = false;
    setIsSubmitting(false);
  }, focusFirstInvalid);

  const errors = formState.errors;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogContent
        size="md"
        busy={isSubmitting}
        initialFocusRef={nameFocusRef}
        {...(returnFocusFallbackRef ? { returnFocusFallbackRef } : {})}
      >
        <DialogHeader>
          <DialogTitle>Editar red IPv4</DialogTitle>
          <DialogDescription>
            El bloque y la puerta de enlace no se cambian; ajusta el rango y el método de control.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <form
            id={formId}
            noValidate
            aria-busy={isSubmitting || undefined}
            onSubmit={(event) => {
              event.preventDefault();
              void onSubmit(event);
            }}
            className="space-y-4"
          >
            {submitError ? (
              <Alert variant="error">
                <AlertTitle>No se guardaron los cambios</AlertTitle>
                <AlertDescription>{submitError}</AlertDescription>
              </Alert>
            ) : null}

            {network ? (
              <DescriptionList>
                <DescriptionItem label="Router">{network.routerName}</DescriptionItem>
                <DescriptionItem label="Bloque de direcciones">
                  <NetworkAddressCell value={network.cidr} />
                </DescriptionItem>
                <DescriptionItem label="Puerta de enlace">
                  <NetworkAddressCell value={network.gateway} />
                </DescriptionItem>
              </DescriptionList>
            ) : null}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Input
                {...nameRegistration}
                ref={(element) => {
                  nameRegistration.ref(element);
                  nameFocusRef.current = element;
                }}
                id={`${formId}-name`}
                containerClassName="sm:col-span-2"
                label="Nombre de la red"
                requiredIndicator
                helperText={NETWORK_CATALOG_FIELD_HINTS.networkName}
                error={errors.name?.message}
                maxLength={120}
                autoComplete="off"
              />

              <div className="space-y-2 sm:col-span-2">
                <Select
                  {...register('interfaceId')}
                  label="Interfaz asociada"
                  helperText="Opcional. La red conserva su bloque y puerta de enlace al cambiar esta asociación."
                  value={values.interfaceId}
                  aria-busy={interfacesLoading || undefined}
                  disabled={interfacesLoading || Boolean(interfacesError)}
                >
                  <option value="">Sin interfaz asociada</option>
                  {interfaces.map((item) => (
                    <option
                      key={item.id}
                      value={item.id}
                      disabled={item.status !== 'ACTIVE' && item.id !== network?.interfaceId}
                    >
                      {item.name} · {getInterfaceStatusLabel(item.status)}
                    </option>
                  ))}
                </Select>
                {interfacesLoading ? (
                  <>
                    <SkeletonBlock className="h-2 w-full" />
                    <span role="status" className="sr-only">
                      Cargando las interfaces del router…
                    </span>
                  </>
                ) : null}
                {interfacesError ? (
                  <Alert variant="warning">
                    <AlertTitle>No pudimos cargar las interfaces</AlertTitle>
                    <AlertDescription>{interfacesError}</AlertDescription>
                  </Alert>
                ) : null}
              </div>

              <Input
                {...register('assignableFrom')}
                id={`${formId}-assignableFrom`}
                mono
                label="Primera dirección asignable"
                requiredIndicator
                error={errors.assignableFrom?.message}
                inputMode="decimal"
                autoComplete="off"
                spellCheck={false}
              />
              <Input
                {...register('assignableTo')}
                id={`${formId}-assignableTo`}
                mono
                label="Última dirección asignable"
                requiredIndicator
                error={errors.assignableTo?.message}
                inputMode="decimal"
                autoComplete="off"
                spellCheck={false}
              />
              <Input
                {...register('excludedIpsText')}
                id={`${formId}-excludedIpsText`}
                mono
                containerClassName="sm:col-span-2"
                label="IP excluidas"
                helperText={NETWORK_CATALOG_FIELD_HINTS.excludedIps}
                error={errors.excludedIpsText?.message}
                maxLength={8192}
                autoComplete="off"
                spellCheck={false}
              />
              <Select
                {...register('defaultControlMethod')}
                id={`${formId}-defaultControlMethod`}
                label="Método de control"
                required
                value={values.defaultControlMethod}
              >
                {CONTROL_METHODS.map((method) => (
                  <option key={method} value={method}>
                    {getControlMethodLabel(method)}
                  </option>
                ))}
              </Select>
            </div>
          </form>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" disabled={isSubmitting} onClick={close}>
            Cancelar
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={isSubmitting}>
            Guardar cambios
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
