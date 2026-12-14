'use client';

import { useEffect, useId, useRef } from 'react';
import type { ReactNode, RefObject } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  CORRECTION_REASONS,
  ConvertLegacyLanBodySchema,
  CreateRouterInterfaceBaseBodySchema,
  CreateRouterInterfaceIpv4AddressBodySchema,
  CorrectRouterInterfaceIpv4AddressBodySchema,
  Ipv4AddressWithPrefixSchema,
} from '@iwana/shared';
import type {
  CreateRouterInterfaceIpv4AddressBody,
  CorrectRouterInterfaceIpv4AddressBody,
  RouterInterfaceIpv4AddressDto,
  RouterInterfaceKind,
} from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Checkbox,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Select,
} from '@iwana/ui';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import type { $ZodIssue, ParseContext } from 'zod/v4/core';
import { getInterfaceKindLabel } from './network-catalog-labels';

const ROUTER_INTERFACE_KINDS: RouterInterfaceKind[] = ['PHYSICAL', 'BRIDGE', 'VLAN', 'OTHER'];

const CORRECTION_REASON_LABELS: Record<(typeof CORRECTION_REASONS)[number], string> = {
  ERROR_DE_REGISTRO: 'Error de registro',
  CAMBIO_DE_EQUIPO: 'Cambio de equipo',
  REASIGNACION_PLANIFICADA: 'Reasignación planificada',
};

const interfaceFormSchema = CreateRouterInterfaceBaseBodySchema.extend({
  addressWithPrefix: Ipv4AddressWithPrefixSchema.optional(),
});
export type InterfaceFormValues = z.infer<typeof interfaceFormSchema>;

/**
 * Traduce por código los mensajes por defecto de Zod (en inglés). Solo se consulta cuando el esquema
 * compartido no trae mensaje propio, así que los textos en español del contrato se conservan.
 */
const ZOD_MESSAGES_ES: ParseContext<$ZodIssue> = {
  error: (issue) => {
    const field = issue.path?.[0];
    if (issue.code === 'too_small') {
      return field === 'name' ? 'El nombre es obligatorio.' : 'Completa este dato.';
    }
    if (issue.code === 'too_big') {
      return field === 'name'
        ? 'El nombre admite hasta 64 caracteres.'
        : 'El texto es demasiado largo.';
    }
    if (issue.code === 'invalid_value') return 'Selecciona una opción de la lista.';
    return 'Revisa este dato.';
  },
};

function getAddressHost(value: string): string {
  return value.split('/')[0]?.trim() ?? '';
}

interface FormDialogFrameProps {
  open: boolean;
  /** `sm` para formularios de uno o dos campos; `md` para los de tres o más (§4.2). */
  size: 'sm' | 'md';
  title: string;
  description: string;
  formId: string;
  submitLabel: string;
  busy: boolean;
  /** Error del servidor ya traducido: queda dentro del diálogo y lo escrito se conserva (R5). */
  error: string | null;
  initialFocusRef?: RefObject<HTMLElement | null>;
  returnFocusFallbackRef?: RefObject<HTMLElement | null>;
  onClose: () => void;
  onSubmit: () => void;
  children: ReactNode;
}

/** Marco único de los diálogos apilados del detalle: cabecera, cuerpo con formulario y pie (R1 a R3). */
function FormDialogFrame({
  open,
  size,
  title,
  description,
  formId,
  submitLabel,
  busy,
  error,
  initialFocusRef,
  returnFocusFallbackRef,
  onClose,
  onSubmit,
  children,
}: FormDialogFrameProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <DialogContent
        size={size}
        busy={busy}
        {...(initialFocusRef ? { initialFocusRef } : {})}
        {...(returnFocusFallbackRef ? { returnFocusFallbackRef } : {})}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <form
            id={formId}
            noValidate
            aria-busy={busy || undefined}
            onSubmit={(event) => {
              event.preventDefault();
              onSubmit();
            }}
            className="space-y-4"
          >
            {error ? (
              <Alert variant="error">
                <AlertTitle>No se guardaron los cambios</AlertTitle>
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            ) : null}
            {children}
          </form>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={busy}>
            {submitLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface DialogCommonProps {
  open: boolean;
  busy: boolean;
  error: string | null;
  returnFocusFallbackRef?: RefObject<HTMLElement | null>;
  onClose: () => void;
}

interface InterfaceFormDialogProps extends DialogCommonProps {
  mode: 'create' | 'convert';
  defaultName: string;
  routerVersion: number;
  allowAddress: boolean;
  onSubmit: (values: InterfaceFormValues) => void;
}

/** «Agregar interfaz» (`sm`) y «Convertir referencia LAN» (`md`, no dibujado: D4-1). */
export function InterfaceFormDialog({
  open,
  mode,
  defaultName,
  routerVersion,
  allowAddress,
  busy,
  error,
  returnFocusFallbackRef,
  onClose,
  onSubmit,
}: InterfaceFormDialogProps) {
  const formId = `router-interface-${useId()}`;
  const { register, handleSubmit, reset, watch, formState } = useForm<InterfaceFormValues>({
    resolver: zodResolver(interfaceFormSchema, ZOD_MESSAGES_ES),
    defaultValues: { name: defaultName, kind: undefined as unknown as RouterInterfaceKind },
  });
  const kindError = formState.errors.kind ? 'Selecciona una clase de interfaz.' : undefined;
  const convert = mode === 'convert';

  useEffect(() => {
    if (open) reset({ name: defaultName, kind: undefined as unknown as RouterInterfaceKind });
  }, [defaultName, open, reset]);

  const submit = handleSubmit((values) => {
    // Valida contra el contrato real antes de enviar; el payload es el de siempre (CA-DT-13).
    if (convert) {
      ConvertLegacyLanBodySchema.parse({
        convertLegacyLan: true,
        routerVersion,
        name: values.name,
        kind: values.kind,
        ...(values.notes ? { notes: values.notes } : {}),
        ...(allowAddress && values.addressWithPrefix
          ? { address: { addressWithPrefix: values.addressWithPrefix } }
          : {}),
      });
    } else {
      CreateRouterInterfaceBaseBodySchema.parse({
        name: values.name,
        kind: values.kind,
        ...(values.notes ? { notes: values.notes } : {}),
      });
    }
    onSubmit(values);
  });

  return (
    <FormDialogFrame
      open={open}
      size={convert ? 'md' : 'sm'}
      title={convert ? 'Convertir referencia LAN' : 'Agregar interfaz'}
      description={
        convert
          ? 'Convierte el dato heredado en una interfaz registrada del router.'
          : 'Registra una interfaz que ya existe en el router.'
      }
      formId={formId}
      submitLabel={convert ? 'Confirmar interfaz' : 'Guardar interfaz'}
      busy={busy}
      error={error}
      {...(returnFocusFallbackRef ? { returnFocusFallbackRef } : {})}
      onClose={onClose}
      onSubmit={() => void submit()}
    >
      <Input
        {...register('name')}
        id={`${formId}-name`}
        mono
        label="Nombre de la interfaz"
        requiredIndicator
        error={formState.errors.name?.message}
        maxLength={64}
        autoComplete="off"
        spellCheck={false}
      />
      <Select
        {...register('kind')}
        id={`${formId}-kind`}
        label="Clase de interfaz"
        required
        {...(kindError ? { error: kindError } : {})}
        errorOrigin="blur"
        value={watch('kind') ?? ''}
      >
        <option value="">Selecciona una clase</option>
        {ROUTER_INTERFACE_KINDS.map((kind) => (
          <option key={kind} value={kind}>
            {getInterfaceKindLabel(kind)}
          </option>
        ))}
      </Select>
      {convert ? (
        allowAddress ? (
          <Input
            // Opcional: un campo vacío no se envía (el esquema rechaza la cadena vacía).
            {...register('addressWithPrefix', {
              setValueAs: (value: string) => value.trim() || undefined,
            })}
            mono
            label="Dirección con prefijo"
            helperText="No se toma del texto anterior. Escríbela solo si la conoces."
            error={formState.errors.addressWithPrefix?.message}
            placeholder="192.0.2.10/24"
            autoComplete="off"
            spellCheck={false}
          />
        ) : (
          <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
            La dirección local podrá registrarse cuando la protección esté activa. La conversión no
            tomará una IP del texto anterior.
          </p>
        )
      ) : null}
    </FormDialogFrame>
  );
}

interface AddressFormDialogProps extends DialogCommonProps {
  onSubmit: (values: CreateRouterInterfaceIpv4AddressBody) => void;
}

/** «Agregar dirección» (`sm`). */
export function AddressFormDialog({
  open,
  busy,
  error,
  returnFocusFallbackRef,
  onClose,
  onSubmit,
}: AddressFormDialogProps) {
  const formId = `router-interface-address-${useId()}`;
  const { register, handleSubmit, reset, formState } =
    useForm<CreateRouterInterfaceIpv4AddressBody>({
      resolver: zodResolver(CreateRouterInterfaceIpv4AddressBodySchema, ZOD_MESSAGES_ES),
      defaultValues: { addressWithPrefix: '' },
    });

  useEffect(() => {
    if (open) reset({ addressWithPrefix: '' });
  }, [open, reset]);

  return (
    <FormDialogFrame
      open={open}
      size="sm"
      title="Agregar dirección"
      description="Registra una dirección de la interfaz."
      formId={formId}
      submitLabel="Guardar dirección"
      busy={busy}
      error={error}
      {...(returnFocusFallbackRef ? { returnFocusFallbackRef } : {})}
      onClose={onClose}
      onSubmit={() => void handleSubmit(onSubmit)()}
    >
      <Input
        {...register('addressWithPrefix')}
        mono
        label="Dirección con prefijo"
        requiredIndicator
        helperText="Se protege como infraestructura: no se asigna a ningún servicio. Puedes registrar un /32."
        error={formState.errors.addressWithPrefix?.message}
        placeholder="192.0.2.10/24"
        autoComplete="off"
        spellCheck={false}
      />
    </FormDialogFrame>
  );
}

interface AddressCorrectionDialogProps extends DialogCommonProps {
  /** `null` cierra el diálogo. */
  address: RouterInterfaceIpv4AddressDto | null;
  onSubmit: (values: CorrectRouterInterfaceIpv4AddressBody) => void;
}

/** «Corregir dirección» (`md`, no dibujado: D4-1), con la casilla de confirmación dentro. */
export function AddressCorrectionDialog({
  open,
  address,
  busy,
  error,
  returnFocusFallbackRef,
  onClose,
  onSubmit,
}: AddressCorrectionDialogProps) {
  const formId = `correct-address-${useId()}`;
  const newAddressRef = useRef<HTMLInputElement | null>(null);
  const { register, handleSubmit, reset, watch, setValue, setError, formState } =
    useForm<CorrectRouterInterfaceIpv4AddressBody>({
      resolver: zodResolver(CorrectRouterInterfaceIpv4AddressBodySchema, ZOD_MESSAGES_ES),
      defaultValues: { newAddress: '', version: 1, reason: CORRECTION_REASONS[0] },
    });
  const newAddressRegistration = register('newAddress');

  useEffect(() => {
    if (!open || !address) return;
    reset({
      newAddress: address.addressWithPrefix,
      version: address.version,
      reason: CORRECTION_REASONS[0],
    });
  }, [address, open, reset]);

  const newAddress = watch('newAddress');
  const reason = watch('reason');
  const confirmReleasedHost = watch('confirmReleasedHost') ?? false;
  const currentHost = address?.host ?? '';
  const hostChanged = getAddressHost(newAddress) !== currentHost;

  const submit = handleSubmit((values) => {
    if (!address) return;
    if (hostChanged && !confirmReleasedHost) {
      setError('confirmReleasedHost', {
        type: 'manual',
        message: `Confirma que la IP ${address.host} dejará de estar protegida antes de guardar.`,
      });
      return;
    }
    onSubmit(
      CorrectRouterInterfaceIpv4AddressBodySchema.parse({
        newAddress: values.newAddress,
        version: values.version,
        reason: values.reason,
        ...(hostChanged ? { confirmReleasedHost: true } : {}),
      }),
    );
  });

  return (
    <FormDialogFrame
      open={open && address !== null}
      size="md"
      title="Corregir dirección"
      description="Cambia la dirección registrada de la interfaz y deja el motivo."
      formId={formId}
      submitLabel="Confirmar corrección"
      busy={busy}
      error={error}
      initialFocusRef={newAddressRef}
      {...(returnFocusFallbackRef ? { returnFocusFallbackRef } : {})}
      onClose={onClose}
      onSubmit={() => void submit()}
    >
      <Input mono label="Dirección actual" value={address?.addressWithPrefix ?? ''} readOnly />
      <Input
        {...newAddressRegistration}
        ref={(element) => {
          newAddressRegistration.ref(element);
          newAddressRef.current = element;
        }}
        mono
        label="Nueva dirección con prefijo"
        requiredIndicator
        error={formState.errors.newAddress?.message}
        autoComplete="off"
        spellCheck={false}
      />
      <Select
        {...register('reason')}
        label="Motivo del cambio"
        required
        {...(formState.errors.reason?.message ? { error: formState.errors.reason.message } : {})}
        value={reason}
      >
        {CORRECTION_REASONS.map((item) => (
          <option key={item} value={item}>
            {CORRECTION_REASON_LABELS[item]}
          </option>
        ))}
      </Select>
      {hostChanged ? (
        <Alert variant="warning">
          <AlertDescription className="mt-0">
            La IP <span className="font-mono">{currentHost}</span> dejará de estar protegida y podrá
            asignarse a un servicio.
          </AlertDescription>
          <Checkbox
            label="Entiendo que la IP anterior dejará de estar protegida."
            checked={confirmReleasedHost}
            onChange={(event) =>
              setValue('confirmReleasedHost', event.target.checked, {
                shouldDirty: true,
                shouldValidate: true,
              })
            }
          />
          {formState.errors.confirmReleasedHost?.message ? (
            <p className="text-sm font-medium text-error-700 dark:text-error-400">
              {formState.errors.confirmReleasedHost.message}
            </p>
          ) : null}
        </Alert>
      ) : null}
      {!hostChanged && newAddress !== (address?.addressWithPrefix ?? '') ? (
        <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
          Cambiar solo el prefijo no libera la dirección IP.
        </p>
      ) : null}
    </FormDialogFrame>
  );
}
