'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { zodResolver } from '@hookform/resolvers/zod';
import { AssistedCreateIpv4NetworkBodySchema, Ipv4AddressWithPrefixSchema } from '@iwana/shared';
import type {
  AssistedCreateIpv4NetworkBody,
  ControlMethod,
  RouterDto,
  RouterInterfaceDto,
  RouterInterfaceIpv4AddressDto,
} from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  DescriptionItem,
  DescriptionList,
  EmptyState,
  FormActionBar,
  FormErrorSummary,
  FormPage,
  FormPageSection,
  Input,
  PageHeader,
  SegmentedControl,
  Select,
  SkeletonBlock,
  buttonVariants,
  guardLeave,
  useToast,
} from '@iwana/ui';
import { Network as NetworkIcon } from 'lucide-react';
import { useForm } from 'react-hook-form';
import type { Resolver } from 'react-hook-form';
import { z } from 'zod';
import { ApiError, networkApi } from '@/lib/api-client';
import { collectListPages } from '@/lib/list-meta';
import { requestArrivalFocus, useArrivalFocus } from './arrival-focus';
import { countAssignable, deriveAssignableCidr, splitExcludedIps } from './ipv4-network-form';
import {
  getCatalogIpProtectionState,
  getControlMethodLabel,
  getInterfaceStatusLabel,
  getNetworkApiErrorMessage,
  NETWORK_CATALOG_FIELD_HINTS,
} from './network-catalog-labels';
import { NETWORK_PATHS, resolveNetworkReturnTo } from './network-return-to';

type NetworkSourceMode = 'INTERFACE_ADDRESS' | 'IP_PREFIX' | 'MANUAL_CIDR';

interface FormValues {
  routerId: string;
  interfaceId: string;
  sourceMode: NetworkSourceMode;
  sourceAddressId: string;
  addressWithPrefix: string;
  cidr: string;
  gateway: string;
  assignableFrom: string;
  assignableTo: string;
  excludedIpsText: string;
  defaultControlMethod: ControlMethod | '';
  name: string;
}

const formSchema = z.object({
  routerId: z.string().min(1, 'Selecciona un router.'),
  interfaceId: z.string(),
  sourceMode: z.enum(['INTERFACE_ADDRESS', 'IP_PREFIX', 'MANUAL_CIDR']),
  sourceAddressId: z.string(),
  addressWithPrefix: z.string(),
  cidr: z.string().min(1, 'Ingresa el bloque IPv4.'),
  gateway: z.string().min(1, 'Ingresa la puerta de enlace.'),
  assignableFrom: z.string().min(1, 'Ingresa la primera dirección asignable.'),
  assignableTo: z.string().min(1, 'Ingresa la última dirección asignable.'),
  excludedIpsText: z.string(),
  defaultControlMethod: z.string().min(1, 'Selecciona un método de control.'),
  name: z.string().max(120, 'El nombre puede tener hasta 120 caracteres.'),
});

const INITIAL_VALUES: FormValues = {
  routerId: '',
  interfaceId: '',
  sourceMode: 'MANUAL_CIDR',
  sourceAddressId: '',
  addressWithPrefix: '',
  cidr: '',
  gateway: '',
  assignableFrom: '',
  assignableTo: '',
  excludedIpsText: '',
  defaultControlMethod: '',
  name: '',
};

const CHOOSE_BASE_MESSAGE = 'Elige la dirección base para continuar.';
const CHOOSE_REGISTERED_MESSAGE = 'Elige una dirección registrada o cambia a ingreso manual.';
const NO_BLOCK_MESSAGE =
  'Esta dirección no define un bloque para los servicios. Ingresa el bloque IPv4 y confirma la puerta de enlace.';

/** Por qué una dirección registrada no sirve de base; se lee en pantalla, no solo en la opción apagada. */
function unusableAddressReason(prefixLength: number): string {
  return prefixLength === 32
    ? 'No define un bloque para los servicios.'
    : 'El bloque derivado debe tener una máscara entre /16 y /30.';
}

const RETURN_TO_ALLOWED = [NETWORK_PATHS.routers, NETWORK_PATHS.networks];

/** Orden de lectura de los campos: el del resumen de errores y el del foco al primero inválido. */
const FIELD_ORDER = [
  'routerId',
  'interfaceId',
  'sourceAddressId',
  'addressWithPrefix',
  'cidr',
  'gateway',
  'assignableFrom',
  'assignableTo',
  'excludedIpsText',
  'defaultControlMethod',
  'name',
] as const satisfies readonly (keyof FormValues)[];

const FIELD_LABELS: Record<(typeof FIELD_ORDER)[number], string> = {
  routerId: 'Router',
  interfaceId: 'Interfaz asociada',
  sourceAddressId: 'Dirección base de la red',
  addressWithPrefix: 'IP con prefijo',
  cidr: 'Bloque de direcciones',
  gateway: 'Puerta de enlace',
  assignableFrom: 'Primera dirección asignable',
  assignableTo: 'Última dirección asignable',
  excludedIpsText: 'IP excluidas',
  defaultControlMethod: 'Método de control',
  name: 'Nombre de la red',
};

/** Campo del formulario al que apunta cada código del servidor (R5: el campo señalado recibe su error). */
const SERVER_FIELD_BY_CODE: Partial<Record<string, (typeof FIELD_ORDER)[number]>> = {
  NETWORK_OVERLAP: 'cidr',
  GATEWAY_INVALID: 'gateway',
  ASSIGNABLE_RANGE_INVALID: 'assignableFrom',
  EXCLUDED_IP_IN_USE: 'excludedIpsText',
  EXCLUDED_IP_OUTSIDE_BLOCK: 'excludedIpsText',
  CONTROL_METHOD_NOT_SUPPORTED: 'defaultControlMethod',
};

function getApiFieldName(issuePath: PropertyKey[]): keyof FormValues | null {
  const field = issuePath[0];
  if (
    field === 'interfaceId' ||
    field === 'source' ||
    field === 'assignableFrom' ||
    field === 'assignableTo' ||
    field === 'defaultControlMethod' ||
    field === 'name'
  ) {
    return field === 'source' ? 'sourceAddressId' : field;
  }
  if (field === 'excludedIps') return 'excludedIpsText';
  return null;
}

function modeLabel(mode: NetworkSourceMode): string {
  switch (mode) {
    case 'INTERFACE_ADDRESS':
      return 'Dirección registrada';
    case 'IP_PREFIX':
      return 'IP con prefijo';
    case 'MANUAL_CIDR':
      return 'Bloque y puerta de enlace';
  }
}

function modeHelp(mode: NetworkSourceMode): string {
  switch (mode) {
    case 'INTERFACE_ADDRESS':
      return 'Usa una dirección ya registrada en la interfaz para proponer el bloque y la puerta de enlace.';
    case 'IP_PREFIX':
      return 'Escribe una IP con prefijo para proponer el bloque y la puerta de enlace. No registra una dirección local ni una interfaz.';
    case 'MANUAL_CIDR':
      return 'Escribe el bloque y la puerta de enlace tal como están en el router.';
  }
}

function MutedText({ className, ...props }: React.ComponentProps<'p'>) {
  return (
    <p
      className={`text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400 ${className ?? ''}`.trim()}
      {...props}
    />
  );
}

/**
 * «Nueva red IPv4» como página de formulario (flujo 2 de la spec 2026-12-13, §2; contrato DS §3.13).
 * Una sola página con cuatro secciones: conserva la lógica de sugerencia del asistente anterior
 * (bloque, puerta de enlace y nombre sugeridos; lo editado a mano no se pisa). La guardia de salida
 * y el pie fijo los pone `FormPage`; al guardar navega a `returnTo` (lista blanca) o a la lista.
 */
export function NewIpv4NetworkClient() {
  const appRouter = useRouter();
  const searchParams = useSearchParams();
  const { toast } = useToast();
  const formId = `new-ipv4-network-${useId()}`;
  const headingId = `${formId}-title`;
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const originRef = useRef<HTMLDivElement | null>(null);
  const summaryRef = useRef<HTMLDivElement | null>(null);
  const cidrEdited = useRef(false);
  const gatewayEdited = useRef(false);
  const sourceModeManuallySelected = useRef(false);
  const initialFocusDone = useRef(false);
  const submittingRef = useRef(false);
  const routerContextRequestId = useRef(0);
  const addressRequestId = useRef(0);
  const requestedRouterId = searchParams.get('routerId');
  const returnTo = resolveNetworkReturnTo(searchParams.get('returnTo'), RETURN_TO_ALLOWED);
  const destination = returnTo ?? NETWORK_PATHS.networks;

  const [routers, setRouters] = useState<RouterDto[]>([]);
  const [routersLoading, setRoutersLoading] = useState(true);
  const [routersError, setRoutersError] = useState<string | null>(null);
  const [interfaces, setInterfaces] = useState<RouterInterfaceDto[]>([]);
  const [interfacesLoading, setInterfacesLoading] = useState(false);
  const [interfacesError, setInterfacesError] = useState<string | null>(null);
  const [addresses, setAddresses] = useState<RouterInterfaceIpv4AddressDto[]>([]);
  const [addressesLoading, setAddressesLoading] = useState(false);
  const [addressesError, setAddressesError] = useState<string | null>(null);
  const [catalogMetaState, setCatalogMetaState] = useState<'unknown' | 'pending' | 'active'>(
    'unknown',
  );
  const [catalogMetaError, setCatalogMetaError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [saved, setSaved] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [submitAttempt, setSubmitAttempt] = useState(0);
  const [requestedRouterMissing, setRequestedRouterMissing] = useState(false);

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    setError,
    clearErrors,
    trigger,
    watch,
    formState,
  } = useForm<FormValues>({
    resolver: zodResolver(formSchema) as Resolver<FormValues>,
    defaultValues: INITIAL_VALUES,
    // El foco al primer campo inválido lo decide el efecto de `submitAttempt` (R4): resumen con 2 o más errores.
    shouldFocusError: false,
  });
  const values = watch();
  const ids = {
    router: `${formId}-router`,
    interface: `${formId}-interface`,
    sourceAddress: `${formId}-source-address`,
    addressPrefix: `${formId}-address-prefix`,
    cidr: `${formId}-cidr`,
    gateway: `${formId}-gateway`,
    from: `${formId}-from`,
    to: `${formId}-to`,
    excluded: `${formId}-excluded`,
    method: `${formId}-method`,
    name: `${formId}-name`,
  };
  const fieldIds: Record<(typeof FIELD_ORDER)[number], string> = {
    routerId: ids.router,
    interfaceId: ids.interface,
    sourceAddressId: ids.sourceAddress,
    addressWithPrefix: ids.addressPrefix,
    cidr: ids.cidr,
    gateway: ids.gateway,
    assignableFrom: ids.from,
    assignableTo: ids.to,
    excludedIpsText: ids.excluded,
    defaultControlMethod: ids.method,
    name: ids.name,
  };
  const cidrRegistration = register('cidr', {
    onChange: () => {
      cidrEdited.current = true;
    },
  });

  const selectedRouter = useMemo(
    () => routers.find((item) => item.id === values.routerId) ?? null,
    [routers, values.routerId],
  );
  const activeInterfaces = interfaces.filter((item) => item.status === 'ACTIVE');
  const selectedInterface = activeInterfaces.find((item) => item.id === values.interfaceId) ?? null;
  const candidates = useMemo(
    () =>
      addresses.map((address) => ({
        address,
        cidr: deriveAssignableCidr(address.addressWithPrefix),
      })),
    [addresses],
  );
  const validCandidates = useMemo(
    () =>
      candidates.filter(
        (item): item is { address: RouterInterfaceIpv4AddressDto; cidr: string } =>
          item.cidr !== null,
      ),
    [candidates],
  );
  const selectedCandidate = validCandidates.find(
    (item) => item.address.id === values.sourceAddressId,
  );
  const candidateChoiceRequired = values.sourceMode === 'INTERFACE_ADDRESS' && !selectedCandidate;
  const multipleCandidateChoiceRequired =
    values.sourceMode === 'INTERFACE_ADDRESS' && validCandidates.length > 1 && !selectedCandidate;
  const derivedFromCandidate =
    values.sourceMode === 'INTERFACE_ADDRESS' && selectedCandidate ? selectedCandidate : null;
  const derivedFromManualAddress =
    values.sourceMode === 'IP_PREFIX' ? deriveAssignableCidr(values.addressWithPrefix) : null;
  const explicitManualAddress =
    values.sourceMode === 'IP_PREFIX'
      ? Ipv4AddressWithPrefixSchema.safeParse(values.addressWithPrefix.trim())
      : null;
  const explicitManualHost = explicitManualAddress?.success
    ? (explicitManualAddress.data.split('/')[0] ?? '')
    : '';
  const suggestionCidr = derivedFromCandidate?.cidr ?? derivedFromManualAddress;
  const suggestionGateway = derivedFromCandidate
    ? derivedFromCandidate.address.host
    : explicitManualHost;
  const suggestedName = values.cidr
    ? `${selectedInterface ? `${selectedInterface.name} · ` : ''}${values.cidr}`
    : '';
  const assignableCount = countAssignable(values.assignableFrom, values.assignableTo);
  const gatewayOrigin = derivedFromCandidate
    ? gatewayEdited.current
      ? 'Editada por ti'
      : `Propuesto desde ${selectedInterface?.name ?? 'la interfaz'} · ${derivedFromCandidate.address.addressWithPrefix}`
    : explicitManualHost
      ? gatewayEdited.current
        ? 'Editada por ti'
        : `Propuesto desde ${values.addressWithPrefix}`
      : 'Ingresada por ti';

  const loadRouters = useCallback(async () => {
    setRoutersLoading(true);
    setRoutersError(null);
    try {
      const result = await collectListPages(
        (page) => networkApi.listRouters({ page, limit: 100 }),
        { maxPages: 50, limit: 100 },
      );
      const active = result.data.filter((item) => item.status === 'ACTIVE');
      setRouters(active);
      const requested = active.find((item) => item.id === requestedRouterId);
      setRequestedRouterMissing(Boolean(requestedRouterId) && !requested);
      // Con `routerId` válido llega preseleccionado y la página no lo vuelve a pedir.
      reset({ ...INITIAL_VALUES, routerId: requested?.id ?? '' });
    } catch (error) {
      setRoutersError(
        getNetworkApiErrorMessage(error, 'No pudimos cargar los routers disponibles.'),
      );
    } finally {
      setRoutersLoading(false);
    }
  }, [requestedRouterId, reset]);

  const loadRouterContext = useCallback(async (routerId: string) => {
    const requestId = ++routerContextRequestId.current;
    addressRequestId.current += 1;
    if (!routerId) {
      setInterfaces([]);
      setAddresses([]);
      setInterfacesLoading(false);
      setAddressesLoading(false);
      return;
    }
    setInterfacesLoading(true);
    setInterfacesError(null);
    setAddresses([]);
    setAddressesLoading(false);
    setAddressesError(null);
    const [interfacesResult, metaResult] = await Promise.allSettled([
      collectListPages((page) => networkApi.listRouterInterfaces(routerId, { page, limit: 100 }), {
        maxPages: 50,
        limit: 100,
      }),
      networkApi.getCatalogMeta(),
    ]);
    if (requestId !== routerContextRequestId.current) return;
    if (interfacesResult.status === 'fulfilled') {
      setInterfaces(interfacesResult.value.data);
    } else {
      setInterfaces([]);
      setInterfacesError(
        getNetworkApiErrorMessage(
          interfacesResult.reason,
          'No pudimos cargar las interfaces del router.',
        ),
      );
    }
    if (metaResult.status === 'fulfilled') {
      const state = getCatalogIpProtectionState(metaResult.value);
      setCatalogMetaState(state);
      setCatalogMetaError(
        state === 'unknown'
          ? 'No pudimos verificar la protección de direcciones de infraestructura. No registres ni cambies IP locales desde este flujo.'
          : null,
      );
    } else {
      setCatalogMetaState('unknown');
      setCatalogMetaError(
        'No pudimos verificar la protección de direcciones de infraestructura. No registres ni cambies IP locales desde este flujo.',
      );
    }
    setInterfacesLoading(false);
  }, []);

  const loadAddresses = useCallback(async (routerId: string, interfaceId: string) => {
    const requestId = ++addressRequestId.current;
    if (!routerId || !interfaceId) return;
    setAddressesLoading(true);
    setAddressesError(null);
    try {
      const result = await collectListPages(
        (page) =>
          networkApi.listRouterInterfaceAddresses(routerId, interfaceId, { page, limit: 100 }),
        { maxPages: 50, limit: 100 },
      );
      if (requestId !== addressRequestId.current) return;
      setAddresses(result.data);
    } catch (error) {
      if (requestId !== addressRequestId.current) return;
      setAddressesError(
        getNetworkApiErrorMessage(error, 'No pudimos cargar las direcciones de esta interfaz.'),
      );
    } finally {
      if (requestId === addressRequestId.current) setAddressesLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRouters();
  }, [loadRouters]);

  useArrivalFocus(headingRef);

  // Foco al llegar (spec §2.4): «Origen del bloque» con router válido; sin él, «Router».
  useEffect(() => {
    if (initialFocusDone.current || routersLoading || routersError || routers.length === 0) return;
    initialFocusDone.current = true;
    if (values.routerId) {
      originRef.current?.querySelector<HTMLElement>('[role="radio"][tabindex="0"]')?.focus();
    } else {
      document.getElementById(ids.router)?.focus();
    }
    // Solo la primera vez que la página queda lista.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routers.length, routersError, routersLoading]);

  useEffect(() => {
    if (!values.routerId) {
      routerContextRequestId.current += 1;
      addressRequestId.current += 1;
      setInterfaces([]);
      setAddresses([]);
      setInterfacesLoading(false);
      setAddressesLoading(false);
      return;
    }
    void loadRouterContext(values.routerId);
    return () => {
      routerContextRequestId.current += 1;
      addressRequestId.current += 1;
    };
  }, [loadRouterContext, values.routerId]);

  useEffect(() => {
    sourceModeManuallySelected.current = false;
  }, [values.routerId]);

  useEffect(() => {
    if (!values.interfaceId) {
      addressRequestId.current += 1;
      setAddresses([]);
      setAddressesLoading(false);
      setAddressesError(null);
      return;
    }
    setValue('sourceAddressId', '');
    setAddresses([]);
    setAddressesError(null);
    void loadAddresses(values.routerId, values.interfaceId);
    return () => {
      addressRequestId.current += 1;
    };
  }, [loadAddresses, setValue, values.interfaceId, values.routerId]);

  useEffect(() => {
    if (!values.interfaceId || addressesLoading) return;
    const available = validCandidates;
    const selectedAddressIsAvailable = available.some(
      (item) => item.address.id === values.sourceAddressId,
    );
    if (values.sourceMode === 'INTERFACE_ADDRESS') {
      if (selectedAddressIsAvailable) return;
      if (available.length === 1) {
        const candidate = available[0];
        if (candidate) setValue('sourceAddressId', candidate.address.id);
      } else {
        setValue('sourceAddressId', '');
        if (available.length === 0) setValue('sourceMode', 'MANUAL_CIDR');
      }
      return;
    }
    if (sourceModeManuallySelected.current) return;
    if (available.length > 0) {
      setValue('sourceMode', 'INTERFACE_ADDRESS');
      if (available.length === 1) {
        const candidate = available[0];
        if (candidate) setValue('sourceAddressId', candidate.address.id);
      }
    }
  }, [
    addressesLoading,
    setValue,
    validCandidates,
    values.interfaceId,
    values.sourceAddressId,
    values.sourceMode,
  ]);

  useEffect(() => {
    if (suggestionCidr && !cidrEdited.current) {
      setValue('cidr', suggestionCidr, { shouldDirty: false, shouldValidate: true });
    }
    if (suggestionGateway && !gatewayEdited.current) {
      setValue('gateway', suggestionGateway, { shouldDirty: false, shouldValidate: true });
    }
  }, [setValue, suggestionCidr, suggestionGateway]);

  useEffect(() => {
    if (!suggestedName || formState.dirtyFields.name) return;
    setValue('name', suggestedName.slice(0, 120), { shouldDirty: false, shouldValidate: true });
  }, [formState.dirtyFields.name, setValue, suggestedName]);

  // Un solo método: llega elegido (CA-RD-04).
  useEffect(() => {
    if (selectedRouter?.supportedControlMethods.length === 1) {
      setValue('defaultControlMethod', selectedRouter.supportedControlMethods[0] ?? '', {
        shouldDirty: false,
      });
    }
  }, [selectedRouter, setValue]);

  const changeSourceMode = (mode: NetworkSourceMode) => {
    sourceModeManuallySelected.current = true;
    clearErrors(['sourceAddressId', 'addressWithPrefix', 'cidr', 'gateway']);
    setValue('sourceMode', mode, { shouldDirty: true });
    setSubmitError(null);
    if (mode === 'MANUAL_CIDR') {
      cidrEdited.current = true;
      gatewayEdited.current = true;
    }
  };

  // R4: errores del formulario en el orden de lectura, con el texto que ya ve la persona.
  // Sin router elegido solo se pinta la primera sección: los errores de campos ocultos no se listan.
  const errorItems = FIELD_ORDER.filter((field) => selectedRouter || field === 'routerId').flatMap(
    (field) => {
      const message = formState.errors[field]?.message;
      return typeof message === 'string'
        ? [{ fieldId: fieldIds[field], label: FIELD_LABELS[field], message }]
        : [];
    },
  );
  const errorItemsRef = useRef(errorItems);
  errorItemsRef.current = errorItems;

  // Con 2 o más errores el foco va al resumen; con 1, al campo (R4). Tras el render de los errores.
  useEffect(() => {
    if (submitAttempt === 0) return;
    const items = errorItemsRef.current;
    if (items.length >= 2) summaryRef.current?.focus();
    else if (items.length === 1) document.getElementById(items[0]!.fieldId)?.focus();
  }, [submitAttempt]);

  const markAttempt = () => {
    setAttempted(true);
    setSubmitAttempt((count) => count + 1);
  };

  // Tras guardar, la guardia retira su entrada de historial de forma asíncrona (`history.go(-1)`);
  // se navega al terminar para que «atrás» desde el destino no caiga en una copia del formulario.
  const leaveAfterSave = () => {
    let done = false;
    const go = () => {
      if (done) return;
      done = true;
      requestArrivalFocus();
      // `replace`, como «Cancelar»: «atrás» desde el destino vuelve a la pantalla previa al formulario.
      appRouter.replace(destination);
    };
    const onSentinel =
      (window.history.state as Record<string, unknown> | null)?.__iwanaLeaveGuard === true;
    if (!onSentinel) {
      go();
      return;
    }
    window.addEventListener('popstate', go, { once: true });
    window.setTimeout(go, 800);
  };

  const saveForm = handleSubmit(
    async (formValues) => {
      // R3: un segundo envío mientras guarda se ignora.
      if (submittingRef.current) return;
      setAttempted(true);
      setSubmitError(null);
      const selectedInterfaceForSubmit = activeInterfaces.find(
        (item) => item.id === formValues.interfaceId,
      );
      let source: AssistedCreateIpv4NetworkBody['source'];
      if (formValues.sourceMode === 'INTERFACE_ADDRESS') {
        const candidate = validCandidates.find(
          (item) => item.address.id === formValues.sourceAddressId,
        );
        if (!candidate || !selectedInterfaceForSubmit) {
          setError('sourceAddressId', {
            type: 'manual',
            message: multipleCandidateChoiceRequired
              ? CHOOSE_BASE_MESSAGE
              : CHOOSE_REGISTERED_MESSAGE,
          });
          return;
        }
        source = {
          mode: 'INTERFACE_ADDRESS',
          interfaceAddressId: candidate.address.id,
          interfaceAddressVersion: candidate.address.version,
          confirmedCidr: formValues.cidr.trim(),
          confirmedGateway: formValues.gateway.trim(),
        };
      } else if (formValues.sourceMode === 'IP_PREFIX') {
        const parsedAddress = Ipv4AddressWithPrefixSchema.safeParse(
          formValues.addressWithPrefix.trim(),
        );
        if (!parsedAddress.success || !deriveAssignableCidr(formValues.addressWithPrefix.trim())) {
          setError('addressWithPrefix', { type: 'manual', message: NO_BLOCK_MESSAGE });
          return;
        }
        source = {
          mode: 'IP_PREFIX',
          addressWithPrefix: parsedAddress.data,
          confirmedCidr: formValues.cidr.trim(),
          confirmedGateway: formValues.gateway.trim(),
        };
      } else {
        source = {
          mode: 'MANUAL_CIDR',
          cidr: formValues.cidr.trim(),
          gateway: formValues.gateway.trim(),
        };
      }

      submittingRef.current = true;
      setIsSubmitting(true);
      try {
        const excludedIps = splitExcludedIps(formValues.excludedIpsText);
        const body = AssistedCreateIpv4NetworkBodySchema.parse({
          ...(selectedInterfaceForSubmit
            ? {
                interfaceId: selectedInterfaceForSubmit.id,
                interfaceVersion: selectedInterfaceForSubmit.version,
              }
            : {}),
          ...(formValues.name.trim() ? { name: formValues.name.trim() } : {}),
          assignableFrom: formValues.assignableFrom.trim(),
          assignableTo: formValues.assignableTo.trim(),
          ...(excludedIps ? { excludedIps } : {}),
          defaultControlMethod: formValues.defaultControlMethod,
          source,
        });
        await networkApi.createAssistedIpv4Network(formValues.routerId, body);
        // R6: la pantalla cambia, así que el aviso es un Toast (sobrevive a la navegación).
        toast({ title: 'Red IPv4 creada.' });
        setSaved(true);
        leaveAfterSave();
        return;
      } catch (error) {
        if (error instanceof z.ZodError) {
          for (const issue of error.issues) {
            const field = getApiFieldName(issue.path);
            if (field) setError(field, { type: 'manual', message: issue.message });
          }
          setSubmitError('Revisa los campos señalados antes de guardar.');
          setSubmitAttempt((count) => count + 1);
        } else {
          if (error instanceof ApiError && error.code === 'IP_PROTECTION_PENDING') {
            setCatalogMetaState('pending');
          }
          const message = getNetworkApiErrorMessage(
            error,
            'No pudimos guardar la red. El router sigue guardado; puedes volver a intentar solo esta red.',
          );
          const field = error instanceof ApiError ? SERVER_FIELD_BY_CODE[error.code] : undefined;
          if (field) setError(field, { type: 'server', message });
          // El foco se queda en el botón que guardó (CA-RD-12).
          setSubmitError(message);
        }
      } finally {
        submittingRef.current = false;
        setIsSubmitting(false);
      }
    },
    () => {
      markAttempt();
    },
  );

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // CA-RD-08: con varias direcciones candidatas sin elegir, el botón no se apaga; el error va al campo.
    if (multipleCandidateChoiceRequired) {
      void trigger().then(() => {
        setError('sourceAddressId', { type: 'manual', message: CHOOSE_BASE_MESSAGE });
        markAttempt();
      });
      return;
    }
    void saveForm(event);
  };

  const cancel = () => {
    guardLeave(() => {
      requestArrivalFocus();
      appRouter.replace(destination);
    });
  };

  const statusText =
    catalogMetaState === 'active'
      ? 'El servidor habilitó la administración de direcciones IP locales. El estado del catálogo sigue siendo independiente.'
      : catalogMetaState === 'pending'
        ? 'La protección de direcciones de infraestructura está pendiente. Este formulario no registra IP locales.'
        : 'No pudimos verificar la protección de direcciones de infraestructura. El ingreso manual de bloque y puerta de enlace sigue disponible.';

  const sourceModeOptions = [
    ...(selectedInterface && validCandidates.length > 0
      ? [{ value: 'INTERFACE_ADDRESS', label: modeLabel('INTERFACE_ADDRESS') }]
      : []),
    { value: 'IP_PREFIX', label: modeLabel('IP_PREFIX') },
    { value: 'MANUAL_CIDR', label: modeLabel('MANUAL_CIDR') },
  ];
  const noInterfacesLoaded = !interfacesLoading && !interfacesError && interfaces.length === 0;

  const heading = (
    <PageHeader
      headingId={headingId}
      headingRef={headingRef}
      title="Nueva red IPv4"
      description="Registrar una red solo cambia el registro del sistema; no escribe en el router. Los campos con * son obligatorios."
    />
  );

  if (routersLoading) {
    return (
      <main className="space-y-6">
        {heading}
        <div role="status" className="sr-only">
          Cargando los datos de la red…
        </div>
        <div aria-hidden="true" className="max-w-3xl space-y-6">
          <SkeletonBlock className="h-40 w-full" />
          <SkeletonBlock className="h-72 w-full" />
          <SkeletonBlock className="h-64 w-full" />
        </div>
      </main>
    );
  }

  if (routersError) {
    return (
      <main className="space-y-6">
        {heading}
        <Alert
          variant="error"
          action={
            <Button type="button" variant="secondary" onClick={() => void loadRouters()}>
              Volver a cargar
            </Button>
          }
        >
          <AlertTitle as="p">No pudimos cargar los routers</AlertTitle>
          <AlertDescription>{routersError}</AlertDescription>
        </Alert>
      </main>
    );
  }

  if (routers.length === 0) {
    return (
      <main className="space-y-6">
        {heading}
        <EmptyState
          variant="block"
          icon={<NetworkIcon />}
          title="Primero registra un router"
          message="Una red IPv4 pertenece a un router activo. Registra uno o activa uno que ya exista."
          action={
            <Link href={NETWORK_PATHS.routers} className={buttonVariants({ variant: 'primary' })}>
              Ir a routers
            </Link>
          }
        />
      </main>
    );
  }

  return (
    <main className="space-y-6">
      {heading}
      <FormPage
        id={formId}
        labelledBy={headingId}
        dirty={formState.isDirty && !saved}
        busy={isSubmitting}
        onSubmit={onSubmit}
        actions={
          <FormActionBar
            message={formState.isDirty && !saved ? 'Cambios sin guardar' : ''}
            secondary={
              <Button type="button" variant="secondary" disabled={isSubmitting} onClick={cancel}>
                Cancelar
              </Button>
            }
            primary={
              <Button type="submit" variant="primary" loading={isSubmitting}>
                Guardar red
              </Button>
            }
          />
        }
      >
        <FormErrorSummary errors={errorItems} attempted={attempted} ref={summaryRef} />
        {submitError ? (
          <Alert variant="error">
            <AlertTitle as="p">No se guardó la red</AlertTitle>
            <AlertDescription>{submitError}</AlertDescription>
          </Alert>
        ) : null}
        {requestedRouterMissing ? (
          <Alert variant="warning">
            <AlertDescription>El router indicado no está disponible. Elige otro.</AlertDescription>
          </Alert>
        ) : null}

        <FormPageSection
          titleAs="h2"
          title="Router e interfaz"
          description="Elige el router al que pertenece la red y, si quieres, la interfaz que la atiende."
        >
          <Select
            {...register('routerId')}
            id={ids.router}
            label="Router"
            required
            requiredIndicator
            {...(formState.errors.routerId?.message
              ? { error: formState.errors.routerId.message }
              : {})}
            value={values.routerId}
          >
            <option value="">Selecciona un router</option>
            {routers.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </Select>

          {selectedRouter && activeInterfaces.length > 0 ? (
            <Select
              {...register('interfaceId')}
              id={ids.interface}
              label="Interfaz asociada"
              helperText="Opcional. Solo puedes asociar una interfaz activa de este router."
              value={values.interfaceId}
              aria-busy={interfacesLoading || undefined}
              disabled={interfacesLoading}
            >
              <option value="">Sin interfaz asociada</option>
              {activeInterfaces.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} · {getInterfaceStatusLabel(item.status)}
                </option>
              ))}
            </Select>
          ) : null}

          {selectedRouter && interfacesLoading ? (
            <div role="status" className="sr-only">
              Cargando las interfaces del router…
            </div>
          ) : null}
          {selectedRouter && interfacesError ? (
            <Alert
              variant="warning"
              className="md:col-span-2"
              action={
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => void loadRouterContext(values.routerId)}
                >
                  Volver a cargar
                </Button>
              }
            >
              <AlertTitle>No pudimos cargar las interfaces</AlertTitle>
              <AlertDescription>{`${interfacesError} Puedes continuar con ingreso manual.`}</AlertDescription>
            </Alert>
          ) : null}
          {selectedRouter && !interfacesError && noInterfacesLoaded ? (
            <Alert variant="primary" className="md:col-span-2">
              <AlertTitle>Este router aún no tiene interfaces registradas</AlertTitle>
              <AlertDescription>
                Puedes ingresar el bloque IPv4 y la puerta de enlace directamente.
              </AlertDescription>
            </Alert>
          ) : null}
        </FormPageSection>

        {selectedRouter ? (
          <>
            <FormPageSection
              titleAs="h2"
              title="Bloque de direcciones"
              description="Define el bloque y la puerta de enlace con los que se asignarán las direcciones."
            >
              <MutedText className="md:col-span-2">{statusText}</MutedText>
              {catalogMetaError ? (
                <Alert variant="warning" className="md:col-span-2">
                  <AlertTitle>Protección sin verificar</AlertTitle>
                  <AlertDescription>{catalogMetaError}</AlertDescription>
                </Alert>
              ) : null}

              <div className="space-y-1 md:col-span-2" ref={originRef}>
                <p
                  id={`${formId}-origin-label`}
                  className="pb-1 text-sm font-medium text-iwana-primary dark:text-white/90"
                >
                  Origen del bloque
                </p>
                <SegmentedControl
                  aria-labelledby={`${formId}-origin-label`}
                  aria-describedby={`${formId}-origin-help`}
                  options={sourceModeOptions}
                  value={values.sourceMode}
                  onValueChange={(next) => changeSourceMode(next as NetworkSourceMode)}
                />
                <MutedText id={`${formId}-origin-help`}>{modeHelp(values.sourceMode)}</MutedText>
              </div>

              {values.sourceMode === 'INTERFACE_ADDRESS' ? (
                <div className="space-y-2 md:col-span-2">
                  {addressesLoading ? (
                    <div aria-busy="true">
                      <SkeletonBlock className="h-10 w-full" />
                    </div>
                  ) : null}
                  {addressesError ? (
                    <Alert
                      variant="error"
                      action={
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => void loadAddresses(values.routerId, values.interfaceId)}
                        >
                          Volver a cargar
                        </Button>
                      }
                    >
                      <AlertTitle>No pudimos cargar las direcciones de la interfaz</AlertTitle>
                      <AlertDescription>{`${addressesError} Vuelve a cargar o ingresa el bloque y la puerta de enlace.`}</AlertDescription>
                    </Alert>
                  ) : addresses.length > 1 ? (
                    <Select
                      id={ids.sourceAddress}
                      label="Dirección base de la red"
                      required
                      requiredIndicator
                      helperText="Cada opción muestra la interfaz y la dirección de origen."
                      {...(formState.errors.sourceAddressId?.message
                        ? { error: formState.errors.sourceAddressId.message }
                        : {})}
                      value={values.sourceAddressId}
                      onChange={(event) => {
                        clearErrors('sourceAddressId');
                        setSubmitError(null);
                        setValue('sourceAddressId', event.target.value, {
                          shouldDirty: true,
                          shouldValidate: true,
                        });
                      }}
                    >
                      <option value="">Selecciona una dirección</option>
                      {candidates.map(({ address, cidr }) => (
                        <option key={address.id} value={address.id} disabled={cidr === null}>
                          {`${selectedInterface?.name ?? 'Interfaz'} · ${address.addressWithPrefix}`}
                          {cidr === null ? ` · ${unusableAddressReason(address.prefixLength)}` : ''}
                        </option>
                      ))}
                    </Select>
                  ) : addresses.length === 0 && !addressesLoading ? (
                    <MutedText>
                      Esta interfaz no tiene direcciones registradas. Ingresa el bloque y la puerta
                      de enlace.
                    </MutedText>
                  ) : null}
                  {addresses.length > 1
                    ? candidates
                        .filter(({ cidr }) => cidr === null)
                        .map(({ address }) => (
                          <MutedText key={address.id}>
                            {`${address.addressWithPrefix}: ${unusableAddressReason(address.prefixLength)}`}
                          </MutedText>
                        ))
                    : null}
                </div>
              ) : null}

              {values.sourceMode === 'IP_PREFIX' ? (
                <div className="space-y-2 md:col-span-2">
                  <Input
                    {...register('addressWithPrefix', {
                      onChange: (event) => {
                        const address = event.target.value.trim();
                        const parsed = Ipv4AddressWithPrefixSchema.safeParse(address);
                        const cidr = deriveAssignableCidr(address);
                        if (parsed.success && !gatewayEdited.current) {
                          setValue('gateway', parsed.data.split('/')[0] ?? '', {
                            shouldValidate: true,
                          });
                        }
                        if (cidr && !cidrEdited.current) {
                          setValue('cidr', cidr, { shouldValidate: true });
                        }
                      },
                    })}
                    id={ids.addressPrefix}
                    mono
                    label="IP con prefijo"
                    helperText="Solo se usa como propuesta. No registra una dirección local ni una interfaz."
                    error={formState.errors.addressWithPrefix?.message}
                    placeholder="192.0.2.10/24"
                    autoComplete="off"
                    spellCheck={false}
                  />
                  {values.addressWithPrefix && !deriveAssignableCidr(values.addressWithPrefix) ? (
                    <MutedText>{NO_BLOCK_MESSAGE}</MutedText>
                  ) : null}
                </div>
              ) : null}

              {derivedFromCandidate || derivedFromManualAddress ? (
                <MutedText className="md:col-span-2">
                  Propuesto desde{' '}
                  {derivedFromCandidate
                    ? `${selectedInterface?.name ?? 'la interfaz'} · ${selectedCandidate?.address.addressWithPrefix}`
                    : values.addressWithPrefix}
                </MutedText>
              ) : null}

              <Input
                {...cidrRegistration}
                id={ids.cidr}
                mono
                label="Bloque de direcciones (CIDR)"
                requiredIndicator
                helperText={NETWORK_CATALOG_FIELD_HINTS.cidr}
                error={formState.errors.cidr?.message}
                placeholder="192.0.2.0/24"
                autoComplete="off"
                spellCheck={false}
              />
              <Input
                {...register('gateway', {
                  onChange: () => {
                    gatewayEdited.current = true;
                  },
                })}
                id={ids.gateway}
                mono
                label="Puerta de enlace"
                requiredIndicator
                helperText={NETWORK_CATALOG_FIELD_HINTS.gateway}
                error={formState.errors.gateway?.message}
                inputMode="decimal"
                autoComplete="off"
                spellCheck={false}
              />
              {suggestedName && (cidrEdited.current || gatewayEdited.current) ? (
                <div className="md:col-span-2">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      cidrEdited.current = false;
                      gatewayEdited.current = false;
                      setValue('cidr', suggestionCidr ?? '', {
                        shouldDirty: false,
                        shouldValidate: true,
                      });
                      setValue('gateway', suggestionGateway, {
                        shouldDirty: false,
                        shouldValidate: true,
                      });
                    }}
                  >
                    Restaurar sugerencia
                  </Button>
                </div>
              ) : null}
            </FormPageSection>

            <FormPageSection
              titleAs="h2"
              title="Rango para servicios"
              description="Las direcciones de este rango se asignan a los servicios de los clientes."
            >
              <Input
                {...register('assignableFrom')}
                id={ids.from}
                mono
                label="Primera dirección asignable"
                requiredIndicator
                error={formState.errors.assignableFrom?.message}
                inputMode="decimal"
                autoComplete="off"
                spellCheck={false}
              />
              <Input
                {...register('assignableTo')}
                id={ids.to}
                mono
                label="Última dirección asignable"
                requiredIndicator
                error={formState.errors.assignableTo?.message}
                inputMode="decimal"
                autoComplete="off"
                spellCheck={false}
              />
              <Input
                {...register('excludedIpsText')}
                id={ids.excluded}
                mono
                containerClassName="md:col-span-2"
                label="IP excluidas"
                helperText={NETWORK_CATALOG_FIELD_HINTS.excludedIps}
                error={formState.errors.excludedIpsText?.message}
                placeholder="192.0.2.20, 192.0.2.21"
                autoComplete="off"
                spellCheck={false}
              />
              <Select
                {...register('defaultControlMethod')}
                id={ids.method}
                label="Método de control"
                required
                requiredIndicator
                {...(formState.errors.defaultControlMethod?.message
                  ? { error: formState.errors.defaultControlMethod.message }
                  : {})}
                value={values.defaultControlMethod}
              >
                <option value="">
                  {selectedRouter.supportedControlMethods.length > 1
                    ? 'Selecciona un método'
                    : 'Sin método disponible'}
                </option>
                {selectedRouter.supportedControlMethods.map((method) => (
                  <option key={method} value={method}>
                    {getControlMethodLabel(method)}
                  </option>
                ))}
              </Select>
              <div className="space-y-1">
                <Input
                  {...register('name')}
                  id={ids.name}
                  label="Nombre de la red"
                  helperText={
                    formState.dirtyFields.name
                      ? 'Editado por ti.'
                      : suggestedName
                        ? 'Sugerido. Puedes cambiarlo.'
                        : 'Se sugerirá al definir el bloque.'
                  }
                  error={formState.errors.name?.message}
                  maxLength={120}
                  placeholder="Se sugerirá al definir el bloque"
                />
                {suggestedName && formState.dirtyFields.name ? (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() =>
                      setValue('name', suggestedName.slice(0, 120), {
                        shouldDirty: false,
                        shouldValidate: true,
                      })
                    }
                  >
                    Restaurar sugerencia
                  </Button>
                ) : null}
              </div>
            </FormPageSection>

            <FormPageSection
              titleAs="h2"
              title="Revisa antes de guardar"
              description="Un resumen de lo que se va a registrar."
            >
              <div className="md:col-span-2">
                <DescriptionList>
                  <DescriptionItem label="Router">{selectedRouter.name}</DescriptionItem>
                  <DescriptionItem label="Interfaz">
                    {selectedInterface?.name ?? 'Sin interfaz asociada'}
                  </DescriptionItem>
                  <DescriptionItem label="Bloque de direcciones">
                    {values.cidr.trim() || 'Pendiente'}
                  </DescriptionItem>
                  <DescriptionItem label="Puerta de enlace" secondary={gatewayOrigin}>
                    {values.gateway.trim() || 'Pendiente'}
                  </DescriptionItem>
                  <DescriptionItem label="Origen del bloque">
                    {modeLabel(values.sourceMode)}
                  </DescriptionItem>
                  <DescriptionItem
                    label="Rango para servicios"
                    secondary={
                      assignableCount === null
                        ? 'Capacidad estimada pendiente de un rango válido.'
                        : `Capacidad estimada: ${assignableCount.toLocaleString('es-CO')} direcciones. El servidor confirma la disponibilidad al guardar.`
                    }
                  >
                    {values.assignableFrom.trim() || 'Pendiente'} –{' '}
                    {values.assignableTo.trim() || 'Pendiente'}
                  </DescriptionItem>
                </DescriptionList>
              </div>
            </FormPageSection>
          </>
        ) : null}
      </FormPage>
    </main>
  );
}
