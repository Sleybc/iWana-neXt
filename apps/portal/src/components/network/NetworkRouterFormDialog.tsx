'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { CONTROL_METHODS, CreateRouterBodySchema, UpdateRouterBodySchema } from '@iwana/shared';
import type {
  ControlMethod,
  CreateRouterBody,
  RouterDto,
  RouterSiteOptionDto,
  UpdateRouterBody,
} from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  CheckboxGroup,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Select,
  Textarea,
} from '@iwana/ui';
import { useForm } from 'react-hook-form';
import type { FieldError, FieldErrors, Resolver } from 'react-hook-form';
import type { CoverageAdminConfig, CoverageNodeConfig } from '@/lib/api-client';
import { ApiError, networkApi, tenantSelfApi } from '@/lib/api-client';
import {
  getNetworkApiErrorMessage,
  getControlMethodLabel,
  getOrganizationSiteTypeLabel,
} from './network-catalog-labels';

interface NetworkRouterFormDialogProps {
  open: boolean;
  /** `null` crea; con un router edita (solo envía los campos cambiados y `version`). */
  router: RouterDto | null;
  canManage: boolean;
  onClose: () => void;
  /** Tras guardar, antes de cerrar: la pantalla recarga su lista y avisa en su región `status`. */
  onSaved: (router: RouterDto) => Promise<void>;
  /** Solo alta: «Guardar y agregar red» entrega el router recién creado. */
  onRouterCreated?: (router: RouterDto) => void;
  /** Tras un conflicto de versión, al cerrar: la pantalla vuelve a cargar su lista. */
  onStale?: () => void;
  /** Destino del foco si el control que abrió el diálogo ya no existe (§3.16, req. 4). */
  returnFocusFallbackRef?: RefObject<HTMLElement | null>;
}

type RouterFormValues = CreateRouterBody;

const EMPTY_FORM: RouterFormValues = {
  name: '',
  managementHost: '',
  supportedControlMethods: [CONTROL_METHODS[0]],
};

/** Textos de validación visibles (R4, R12): el esquema compartido trae mensajes técnicos. */
const FIELD_MESSAGES: Partial<Record<keyof RouterFormValues, string>> = {
  name: 'El nombre es obligatorio.',
  managementHost:
    'Escribe una dirección IPv4 completa, como 203.0.113.11, o un nombre de dominio completo.',
  supportedControlMethods: 'Elige al menos un método de control.',
  notes: 'Las notas admiten hasta 1000 caracteres.',
};

function optionalValue(value: string | undefined): string | undefined {
  const normalized = (value ?? '').trim();
  return normalized || undefined;
}

function toCreateBody(values: RouterFormValues): CreateRouterBody {
  const site = optionalValue(values.organizationSiteId);
  const node = optionalValue(values.commercialNodeId);
  const notes = optionalValue(values.notes);
  return {
    name: values.name.trim(),
    managementHost: values.managementHost.trim(),
    supportedControlMethods: values.supportedControlMethods,
    ...(site ? { organizationSiteId: site } : {}),
    ...(node ? { commercialNodeId: node } : {}),
    ...(notes ? { notes } : {}),
  };
}

// El contrato compartido valida; el diálogo solo traduce el mensaje de cada campo.
const resolver: Resolver<RouterFormValues> = async (values) => {
  const result = CreateRouterBodySchema.safeParse(toCreateBody(values));
  if (result.success) return { values, errors: {} };
  const errors: Record<string, FieldError> = {};
  for (const issue of result.error.issues) {
    const key = issue.path[0];
    if (typeof key !== 'string' || key in errors) continue;
    errors[key] = {
      type: issue.code,
      message: FIELD_MESSAGES[key as keyof RouterFormValues] ?? 'Revisa este dato.',
    };
  }
  return { values: {}, errors: errors as FieldErrors<RouterFormValues> };
};

function mapRouterValues(router: RouterDto): RouterFormValues {
  return {
    name: router.name,
    managementHost: router.managementHost,
    supportedControlMethods: router.supportedControlMethods,
    ...(router.organizationSiteId ? { organizationSiteId: router.organizationSiteId } : {}),
    ...(router.commercialNodeId ? { commercialNodeId: router.commercialNodeId } : {}),
    ...(router.notes !== null ? { notes: router.notes } : {}),
  };
}

/**
 * «Nuevo router» y «Editar router» en un `Dialog md` (flujo 1 de la spec 2026-12-13, §3.29 y §3.16).
 * Reemplaza al panel lateral: velo inerte con campos tocados, envío con `aria-busy` y cuerpo
 * `inert`, foco inicial en el nombre y retorno al control que lo abrió los resuelve el DS.
 */
export function NetworkRouterFormDialog({
  open,
  router,
  canManage,
  onClose,
  onSaved,
  onRouterCreated,
  onStale,
  returnFocusFallbackRef,
}: NetworkRouterFormDialogProps) {
  const formId = `network-router-${useId()}`;
  const nameFocusRef = useRef<HTMLInputElement | null>(null);
  const methodsRef = useRef<HTMLDivElement | null>(null);
  const submittingRef = useRef(false);
  const staleRef = useRef(false);
  const [sites, setSites] = useState<RouterSiteOptionDto[]>([]);
  const [siteOptionsPage, setSiteOptionsPage] = useState(0);
  const [siteOptionsHasMore, setSiteOptionsHasMore] = useState(false);
  const [siteOptionsLoading, setSiteOptionsLoading] = useState(false);
  const [siteOptionsError, setSiteOptionsError] = useState<string | null>(null);
  const [siteOptionsRetryPage, setSiteOptionsRetryPage] = useState(1);
  const [nodes, setNodes] = useState<CoverageNodeConfig[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogWarning, setCatalogWarning] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Botón que guarda: es el que queda `aria-busy`; el otro se desactiva (R3).
  const [savingButton, setSavingButton] = useState<'primary' | 'secondary'>('primary');
  const { register, handleSubmit, reset, setValue, setError, watch, formState } =
    useForm<RouterFormValues>({
      resolver,
      defaultValues: EMPTY_FORM,
      // El foco al primer campo inválido lo resuelve `focusFirstInvalid` (el grupo de casillas no se registra).
      shouldFocusError: false,
    });
  const values = watch();
  const methodsError = formState.errors.supportedControlMethods?.message;
  const nameRegistration = register('name');
  const hostRegistration = register('managementHost');

  const loadRouterSiteOptions = useCallback(
    async (page: number, append: boolean) => {
      if (!canManage) return;
      setSiteOptionsLoading(true);
      setSiteOptionsRetryPage(page);
      setSiteOptionsError(null);
      try {
        const result = await networkApi.listRouterSiteOptions({ page, limit: 100 });
        setSites((current) => (append ? [...current, ...result.data] : result.data));
        setSiteOptionsPage(result.meta.page ?? page);
        setSiteOptionsHasMore(result.meta.hasMore);
      } catch (error) {
        setSiteOptionsError(
          getNetworkApiErrorMessage(
            error,
            'No pudimos cargar las sedes. Vuelve a cargar o continúa sin asociar una.',
          ),
        );
      } finally {
        setSiteOptionsLoading(false);
      }
    },
    [canManage],
  );

  useEffect(() => {
    if (!open) return;
    reset(router ? mapRouterValues(router) : EMPTY_FORM);
    setSubmitError(null);
    staleRef.current = false;
  }, [open, reset, router]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setCatalogLoading(true);
    setCatalogWarning(null);
    setSites([]);
    setSiteOptionsPage(0);
    setSiteOptionsHasMore(false);
    setSiteOptionsError(null);

    void Promise.allSettled([
      canManage ? loadRouterSiteOptions(1, false) : Promise.resolve(),
      tenantSelfApi.getCoverage(),
    ]).then(([, nodeResult]) => {
      if (!active) return;
      if (nodeResult.status === 'fulfilled') {
        const data = nodeResult.value as CoverageAdminConfig;
        setNodes(data.nodes.filter((node) => node.isActive));
      } else {
        setCatalogWarning(
          'No pudimos cargar los nodos comerciales. Puedes continuar sin asociar uno.',
        );
      }
      setCatalogLoading(false);
    });

    return () => {
      active = false;
    };
  }, [canManage, loadRouterSiteOptions, open]);

  const close = () => {
    if (isSubmitting) return;
    const stale = staleRef.current;
    staleRef.current = false;
    onClose();
    if (stale) onStale?.();
  };

  const saveRouter = async (formValues: RouterFormValues, continueToNetwork: boolean) => {
    // R3: un segundo envío mientras guarda se ignora.
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSavingButton(router || continueToNetwork ? 'primary' : 'secondary');
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      let savedRouter: RouterDto;
      if (router) {
        const selectedSiteId = optionalValue(formValues.organizationSiteId);
        const selectedNodeId = optionalValue(formValues.commercialNodeId);
        const selectedNotes = optionalValue(formValues.notes);
        const updateBody: UpdateRouterBody = UpdateRouterBodySchema.parse({
          version: router.version,
          ...(formValues.name.trim() !== router.name ? { name: formValues.name.trim() } : {}),
          ...(formValues.managementHost.trim() !== router.managementHost
            ? { managementHost: formValues.managementHost.trim() }
            : {}),
          ...(JSON.stringify(formValues.supportedControlMethods) !==
          JSON.stringify(router.supportedControlMethods)
            ? { supportedControlMethods: formValues.supportedControlMethods }
            : {}),
          ...(selectedSiteId !== (router.organizationSiteId ?? undefined)
            ? { organizationSiteId: selectedSiteId ?? null }
            : {}),
          ...(selectedNodeId !== (router.commercialNodeId ?? undefined)
            ? { commercialNodeId: selectedNodeId ?? null }
            : {}),
          ...(selectedNotes !== (router.notes ?? undefined) && selectedNotes
            ? { notes: selectedNotes }
            : {}),
        });
        savedRouter = await networkApi.updateRouter(router.id, updateBody);
      } else {
        savedRouter = await networkApi.createRouter(toCreateBody(formValues));
      }
      await onSaved(savedRouter);
      submittingRef.current = false;
      setIsSubmitting(false);
      onClose();
      if (!router && continueToNetwork) onRouterCreated?.(savedRouter);
      return;
    } catch (error) {
      if (error instanceof ApiError && error.code === 'VERSION_CONFLICT') staleRef.current = true;
      if (error instanceof ApiError && error.code === 'ROUTER_NAME_IN_USE') {
        setError('name', { type: 'server', message: 'Ya existe un router con ese nombre.' });
        nameFocusRef.current?.focus();
      }
      setSubmitError(
        getNetworkApiErrorMessage(error, 'No pudimos guardar el router. Intenta nuevamente.'),
      );
    }
    submittingRef.current = false;
    setIsSubmitting(false);
  };

  const focusFirstInvalid = (errors: FieldErrors<RouterFormValues>) => {
    if (errors.name) nameFocusRef.current?.focus();
    else if (errors.managementHost) document.getElementById(`${formId}-host`)?.focus();
    else if (errors.supportedControlMethods)
      methodsRef.current?.querySelector<HTMLElement>('input[type="checkbox"]')?.focus();
    else if (errors.notes) document.getElementById(`${formId}-notes`)?.focus();
  };

  const submitAndContinue = handleSubmit(
    (formValues) => saveRouter(formValues, !router),
    focusFirstInvalid,
  );
  const submitOnly = handleSubmit((formValues) => saveRouter(formValues, false), focusFirstInvalid);

  const selectedSiteId = values.organizationSiteId ?? '';
  const selectedNodeId = values.commercialNodeId ?? '';
  const hasUnknownSite = Boolean(
    router?.organizationSiteId && !sites.some((site) => site.id === router.organizationSiteId),
  );
  const hasUnknownNode = Boolean(
    router?.commercialNodeId && !nodes.some((node) => node.id === router.commercialNodeId),
  );
  const optionsBusy = catalogLoading || siteOptionsLoading;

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
          <DialogTitle>{router ? 'Editar router' : 'Nuevo router'}</DialogTitle>
          <DialogDescription>
            Define cómo identificar el equipo y dónde opera en la empresa.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <form
            id={formId}
            noValidate
            aria-busy={isSubmitting || undefined}
            onSubmit={(event) => {
              event.preventDefault();
              void submitAndContinue(event);
            }}
            className="space-y-4"
          >
            <div role="status" aria-live="polite" className="sr-only">
              {optionsBusy ? 'Cargando sedes y nodos…' : ''}
            </div>
            {submitError ? (
              <Alert variant="error">
                <AlertTitle>No se guardaron los cambios</AlertTitle>
                <AlertDescription>{submitError}</AlertDescription>
              </Alert>
            ) : null}
            {catalogWarning ? (
              <Alert variant="warning">
                <AlertTitle>Referencias no disponibles</AlertTitle>
                <AlertDescription>{catalogWarning}</AlertDescription>
              </Alert>
            ) : null}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Input
                {...nameRegistration}
                ref={(element) => {
                  nameRegistration.ref(element);
                  nameFocusRef.current = element;
                }}
                label="Nombre del router"
                requiredIndicator
                error={formState.errors.name?.message}
                maxLength={120}
                autoComplete="off"
              />

              <Input
                {...hostRegistration}
                id={`${formId}-host`}
                mono
                label="Dirección de gestión"
                requiredIndicator
                helperText="La dirección con la que se administra el equipo. Es distinta de las redes de los clientes."
                error={formState.errors.managementHost?.message}
                maxLength={255}
                autoComplete="off"
                spellCheck={false}
              />

              <div ref={methodsRef} className="sm:col-span-2">
                <CheckboxGroup
                  legend="Métodos de control"
                  required
                  helperText="Elige al menos uno. Las direcciones se configuran a mano en el router."
                  error={methodsError}
                  options={CONTROL_METHODS.map((method) => ({
                    value: method,
                    label: getControlMethodLabel(method),
                  }))}
                  value={values.supportedControlMethods ?? []}
                  onValueChange={(next) =>
                    setValue('supportedControlMethods', next as ControlMethod[], {
                      shouldDirty: true,
                      shouldValidate: true,
                    })
                  }
                />
              </div>

              <div className="space-y-2">
                <Select
                  label="Sede"
                  helperText="Opcional. La sede donde está el equipo."
                  value={selectedSiteId}
                  aria-busy={optionsBusy || undefined}
                  disabled={!canManage || optionsBusy}
                  onChange={(event) =>
                    setValue('organizationSiteId', event.target.value || undefined, {
                      shouldDirty: true,
                    })
                  }
                >
                  <option value="">Sin sede asociada</option>
                  {hasUnknownSite ? (
                    <option value={router?.organizationSiteId ?? ''}>
                      {router?.organizationSite
                        ? `${router.organizationSite.name} · ${getOrganizationSiteTypeLabel(router.organizationSite.siteType)} · ${router.organizationSite.isActive ? 'Activa' : 'Inactiva'}`
                        : 'Sede asociada (nombre no disponible)'}
                    </option>
                  ) : null}
                  {sites
                    .filter(
                      (site) =>
                        site.isActive || (router?.organizationSiteId === site.id && !site.isActive),
                    )
                    .map((site) => (
                      <option key={site.id} value={site.id} disabled={!site.isActive}>
                        {site.name} · {getOrganizationSiteTypeLabel(site.siteType)} ·{' '}
                        {site.isActive ? 'Activa' : 'Inactiva'}
                      </option>
                    ))}
                </Select>
                {siteOptionsError ? (
                  <Alert
                    variant="warning"
                    action={
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={siteOptionsLoading}
                        onClick={() =>
                          void loadRouterSiteOptions(siteOptionsRetryPage, siteOptionsPage > 0)
                        }
                      >
                        Volver a cargar
                      </Button>
                    }
                  >
                    <AlertTitle>No pudimos cargar las sedes</AlertTitle>
                    <AlertDescription>{siteOptionsError}</AlertDescription>
                  </Alert>
                ) : siteOptionsHasMore ? (
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={optionsBusy}
                    onClick={() => void loadRouterSiteOptions(siteOptionsPage + 1, true)}
                  >
                    Cargar más sedes
                  </Button>
                ) : sites.length === 0 && !siteOptionsLoading ? (
                  <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    No hay sedes disponibles para asociar.
                  </p>
                ) : null}
              </div>

              <Select
                label="Nodo comercial"
                helperText="Opcional. El nodo de cobertura al que presta servicio el router."
                value={selectedNodeId}
                aria-busy={catalogLoading || undefined}
                disabled={catalogLoading || (nodes.length === 0 && !hasUnknownNode)}
                onChange={(event) =>
                  setValue('commercialNodeId', event.target.value || undefined, {
                    shouldDirty: true,
                  })
                }
              >
                <option value="">Sin nodo comercial</option>
                {hasUnknownNode ? (
                  <option value={router?.commercialNodeId ?? ''}>
                    Nodo asociado (nombre no disponible)
                  </option>
                ) : null}
                {nodes.map((node) => (
                  <option key={node.id} value={node.id}>
                    {node.name}
                  </option>
                ))}
              </Select>

              <Textarea
                {...register('notes')}
                id={`${formId}-notes`}
                containerClassName="sm:col-span-2"
                label="Notas"
                helperText="Opcional. Hasta 1000 caracteres."
                error={formState.errors.notes?.message}
                maxLength={1000}
                rows={3}
              />
            </div>
          </form>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" disabled={isSubmitting} onClick={close}>
            Cancelar
          </Button>
          {router ? null : (
            <Button
              type="button"
              variant="secondary"
              loading={isSubmitting && savingButton === 'secondary'}
              disabled={isSubmitting && savingButton !== 'secondary'}
              onClick={() => void submitOnly()}
            >
              Guardar router
            </Button>
          )}
          <Button
            type="submit"
            form={formId}
            variant="primary"
            loading={isSubmitting && savingButton === 'primary'}
            disabled={isSubmitting && savingButton !== 'primary'}
            className="max-sm:order-first max-sm:min-w-full"
          >
            {router ? 'Guardar cambios' : 'Guardar y agregar red'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
