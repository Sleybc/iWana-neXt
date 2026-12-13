'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { CONTROL_METHODS, CreateRouterBodySchema, UpdateRouterBodySchema } from '@iwana/shared';
import type {
  ControlMethod,
  CreateRouterBody,
  RouterDto,
  RouterSiteOptionDto,
  UpdateRouterBody,
} from '@iwana/shared';
import { z } from 'zod';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  CheckboxGroup,
  Input,
  Select,
  Textarea,
} from '@iwana/ui';
import { useForm } from 'react-hook-form';
import type { CoverageAdminConfig, CoverageNodeConfig } from '@/lib/api-client';
import { networkApi, tenantSelfApi } from '@/lib/api-client';
import { NetworkCatalogDrawerFrame } from './NetworkCatalogDrawerFrame';
import {
  getNetworkApiErrorMessage,
  getControlMethodLabel,
  getOrganizationSiteTypeLabel,
  NETWORK_CATALOG_FIELD_HINTS,
} from './network-catalog-labels';

interface NetworkRouterDrawerProps {
  open: boolean;
  router: RouterDto | null;
  canManage: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onRouterCreated?: (router: RouterDto) => void;
}

type RouterFormValues = CreateRouterBody;

const routerFormSchema = CreateRouterBodySchema.superRefine((values, context) => {
  if (!values.name.trim()) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['name'],
      message: 'El nombre es obligatorio.',
    });
  }
});

const EMPTY_FORM: RouterFormValues = {
  name: '',
  managementHost: '',
  supportedControlMethods: [CONTROL_METHODS[0]],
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

function optionalValue(value: string): string | undefined {
  const normalized = value.trim();
  return normalized || undefined;
}

export function NetworkRouterDrawer({
  open,
  router,
  canManage,
  onClose,
  onSaved,
  onRouterCreated,
}: NetworkRouterDrawerProps) {
  const formId = `network-router-${useId()}`;
  const nameFocusRef = useRef<HTMLInputElement | null>(null);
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
  const { register, handleSubmit, reset, setValue, watch, formState } = useForm<RouterFormValues>({
    resolver: zodResolver(routerFormSchema),
    defaultValues: EMPTY_FORM,
  });
  const values = watch();
  const methodsError = formState.errors.supportedControlMethods?.message;
  const nameRegistration = register('name');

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
            'No pudimos cargar las sedes. Reintenta o continúa sin asociar una.',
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
      const warnings: string[] = [];
      if (nodeResult.status === 'fulfilled') {
        const data = nodeResult.value as CoverageAdminConfig;
        setNodes(data.nodes.filter((node) => node.isActive));
      } else {
        warnings.push('No pudimos cargar los nodos comerciales. Puedes continuar sin asociar uno.');
      }
      setCatalogWarning(warnings.length > 0 ? warnings.join(' ') : null);
      setCatalogLoading(false);
    });

    return () => {
      active = false;
    };
  }, [canManage, loadRouterSiteOptions, open]);

  const saveRouter = async (formValues: RouterFormValues, continueToNetwork: boolean) => {
    setIsSubmitting(true);
    setSubmitError(null);
    const createBody: CreateRouterBody = {
      name: formValues.name.trim(),
      managementHost: formValues.managementHost.trim(),
      supportedControlMethods: formValues.supportedControlMethods,
      ...(optionalValue(formValues.organizationSiteId ?? '')
        ? { organizationSiteId: optionalValue(formValues.organizationSiteId ?? '') }
        : {}),
      ...(optionalValue(formValues.commercialNodeId ?? '')
        ? { commercialNodeId: optionalValue(formValues.commercialNodeId ?? '') }
        : {}),
      ...(optionalValue(formValues.notes ?? '')
        ? { notes: optionalValue(formValues.notes ?? '') }
        : {}),
    };

    try {
      let savedRouter: RouterDto | null = null;
      if (router) {
        const selectedSiteId = optionalValue(formValues.organizationSiteId ?? '');
        const selectedNodeId = optionalValue(formValues.commercialNodeId ?? '');
        const selectedNotes = optionalValue(formValues.notes ?? '');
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
          ...(selectedSiteId !== (router.organizationSiteId ?? '')
            ? { organizationSiteId: selectedSiteId ?? null }
            : {}),
          ...(selectedNodeId !== (router.commercialNodeId ?? '')
            ? { commercialNodeId: selectedNodeId ?? null }
            : {}),
          ...(selectedNotes !== (router.notes ?? '') && selectedNotes
            ? { notes: selectedNotes }
            : {}),
        });
        savedRouter = await networkApi.updateRouter(router.id, updateBody);
      } else {
        savedRouter = await networkApi.createRouter(createBody);
      }
      await onSaved();
      onClose();
      if (!router && continueToNetwork && savedRouter) onRouterCreated?.(savedRouter);
    } catch (error) {
      setSubmitError(
        getNetworkApiErrorMessage(error, 'No pudimos guardar el router. Intenta nuevamente.'),
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const onSubmit = handleSubmit((formValues) => saveRouter(formValues, !router));
  const saveWithoutContinuing = handleSubmit((formValues) => saveRouter(formValues, false));

  const selectedSiteId = values.organizationSiteId ?? '';
  const selectedNodeId = values.commercialNodeId ?? '';
  const hasUnknownSite = Boolean(
    router?.organizationSiteId && !sites.some((site) => site.id === router.organizationSiteId),
  );
  const hasUnknownNode = Boolean(
    router?.commercialNodeId && !nodes.some((node) => node.id === router.commercialNodeId),
  );

  return (
    <NetworkCatalogDrawerFrame
      open={open}
      title={router ? 'Editar router' : 'Registrar router'}
      description="Define cómo identificar el equipo y dónde opera dentro de la empresa."
      formId={formId}
      submitLabel={router ? 'Guardar cambios' : 'Guardar y añadir red'}
      submitting={isSubmitting}
      {...(router
        ? {}
        : {
            secondaryAction: {
              label: 'Guardar router',
              onClick: () => void saveWithoutContinuing(),
            },
          })}
      initialFocusRef={nameFocusRef}
      onSubmit={onSubmit}
      onClose={onClose}
    >
      <div className="space-y-5">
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

        <Input
          {...nameRegistration}
          ref={(element) => {
            nameRegistration.ref(element);
            nameFocusRef.current = element;
          }}
          label="Nombre del router"
          error={formState.errors.name?.message}
          maxLength={120}
          autoComplete="off"
        />

        <Input
          {...register('managementHost')}
          label="Dirección de administración"
          helperText="Ingresa una dirección IPv4 o un nombre de dominio completo."
          error={formState.errors.managementHost?.message}
          maxLength={255}
          autoComplete="url"
        />

        <CheckboxGroup
          legend="Métodos de control admitidos"
          helperText="Selecciona al menos un método. Las direcciones se configurarán manualmente en el router."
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

        <div className="space-y-2">
          <Select
            label="Sede física"
            helperText={NETWORK_CATALOG_FIELD_HINTS.organizationSite}
            value={selectedSiteId}
            disabled={!canManage || catalogLoading || siteOptionsLoading}
            onChange={(event) =>
              setValue('organizationSiteId', event.target.value || undefined, { shouldDirty: true })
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
                  Reintentar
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
              disabled={siteOptionsLoading || catalogLoading}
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
          helperText={NETWORK_CATALOG_FIELD_HINTS.commercialNode}
          value={selectedNodeId}
          disabled={catalogLoading || (nodes.length === 0 && !hasUnknownNode)}
          onChange={(event) =>
            setValue('commercialNodeId', event.target.value || undefined, { shouldDirty: true })
          }
        >
          <option value="">Sin nodo comercial asociado</option>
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
          label="Notas"
          helperText="Opcional, máximo 1000 caracteres."
          error={formState.errors.notes?.message}
          maxLength={1000}
          rows={3}
        />
      </div>
    </NetworkCatalogDrawerFrame>
  );
}
