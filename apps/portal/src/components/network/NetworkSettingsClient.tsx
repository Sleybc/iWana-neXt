'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { AccessPermissionKey } from '@iwana/shared';
import type { NetworkSettingsDto, PlanProfileDto } from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  ConfirmDialog,
  EmptyState,
  Input,
  Panel,
  SkeletonBlock,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@iwana/ui';
import { Pencil, Settings2 } from 'lucide-react';
import { usePermissions } from '@/components/access-control/permissions-context';
import { NetworkCatalogDrawerFrame } from '@/components/network/NetworkCatalogDrawerFrame';
import { collectListPages } from '@/lib/list-meta';
import { ApiError, commercialApi, networkApi } from '@/lib/api-client';
import type { PlanCatalogItem } from '@/lib/api-client';
import { formatNetworkDate } from './network-provisioning-labels';

const PLAN_PAGE_SIZE = 100;

function mapSettingsError(error: unknown, fallback: string): string {
  if (error instanceof ApiError && error.status === 403) {
    return 'No tienes acceso a los ajustes de red.';
  }
  return fallback;
}

function mapSettingsMutationError(error: unknown, fallback: string): string {
  if (error instanceof ApiError && error.status === 403) {
    return 'No tienes permiso para cambiar este ajuste.';
  }
  return fallback;
}

export function NetworkSettingsClient() {
  const { hasPermission } = usePermissions();
  const canManage = hasPermission(AccessPermissionKey.NETWORK_CATALOG_MANAGE);
  const [plans, setPlans] = useState<PlanCatalogItem[]>([]);
  const [profiles, setProfiles] = useState<PlanProfileDto[]>([]);
  const [plansLoading, setPlansLoading] = useState(true);
  const [plansError, setPlansError] = useState<string | null>(null);
  const [settings, setSettings] = useState<NetworkSettingsDto | null>(null);
  const [settingsLoading, setSettingsLoading] = useState(true);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsSuccess, setSettingsSuccess] = useState('');
  const [confirmingValue, setConfirmingValue] = useState<boolean | null>(null);
  const [editingPlan, setEditingPlan] = useState<PlanCatalogItem | null>(null);
  const [draftAddressList, setDraftAddressList] = useState('');
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileSuccess, setProfileSuccess] = useState('');
  const switchRef = useRef<HTMLButtonElement>(null);

  const loadPlans = useCallback(async () => {
    setPlansLoading(true);
    setPlansError(null);
    try {
      const [planResponse, profileResponse] = await Promise.all([
        collectListPages((page) => commercialApi.getPlans({ page, limit: PLAN_PAGE_SIZE }), {
          limit: PLAN_PAGE_SIZE,
        }),
        networkApi.listPlanProfiles(),
      ]);
      setPlans(planResponse.data);
      setProfiles(profileResponse);
    } catch (error) {
      setPlansError(
        mapSettingsError(error, 'No pudimos cargar los planes y sus listas PCQ. Reintenta.'),
      );
    } finally {
      setPlansLoading(false);
    }
  }, []);

  const loadSettings = useCallback(async () => {
    setSettingsLoading(true);
    setSettingsError(null);
    try {
      setSettings(await networkApi.getSettings());
    } catch (error) {
      setSettingsError(
        mapSettingsError(error, 'No pudimos cargar el requisito de certificación. Reintenta.'),
      );
    } finally {
      setSettingsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPlans();
    void loadSettings();
  }, [loadPlans, loadSettings]);

  const profilesByPlanId = useMemo(
    () => new Map(profiles.map((profile) => [profile.planId, profile])),
    [profiles],
  );

  const openProfileEditor = (plan: PlanCatalogItem) => {
    const profile = profilesByPlanId.get(plan.id);
    setEditingPlan(plan);
    setDraftAddressList(profile?.pcqAddressList ?? '');
    setProfileError(null);
    setProfileSuccess('');
  };

  const saveProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editingPlan) return;
    const value = draftAddressList.trim();
    if (!/^[A-Za-z0-9._-]{1,64}$/u.test(value)) {
      setProfileError('Usa de 1 a 64 letras, números, puntos, guiones o guiones bajos.');
      return;
    }
    setProfileSaving(true);
    setProfileError(null);
    try {
      const saved = await networkApi.savePlanProfile(editingPlan.id, { pcqAddressList: value });
      setProfiles((current) => [
        ...current.filter((profile) => profile.planId !== saved.planId),
        saved,
      ]);
      setEditingPlan(null);
      setProfileSuccess('Lista de direcciones PCQ guardada.');
    } catch (error) {
      setProfileError(
        mapSettingsMutationError(
          error,
          'No fue posible guardar la lista de direcciones PCQ. Revisa el valor e intenta nuevamente.',
        ),
      );
    } finally {
      setProfileSaving(false);
    }
  };

  const updateSetting = async () => {
    if (confirmingValue === null) return;
    setSettingsSaving(true);
    setSettingsError(null);
    setSettingsSuccess('');
    try {
      const updated = await networkApi.updateSettings({
        enforceProvisioningOnInstallClose: confirmingValue,
      });
      setSettings(updated);
      setSettingsSuccess('Ajuste actualizado.');
      setConfirmingValue(null);
    } catch (error) {
      setSettingsError(
        mapSettingsMutationError(error, 'No fue posible actualizar el ajuste. Reintenta.'),
      );
    } finally {
      setSettingsSaving(false);
    }
  };

  return (
    <main className="space-y-6">
      <header className="space-y-2">
        <p className="portal-eyebrow">Red</p>
        <h1 className="text-xl font-semibold text-iwana-primary dark:text-white">Ajustes de red</h1>
        <p className="max-w-3xl text-sm leading-6 text-iwana-neutral-800 dark:text-iwana-neutral-300">
          Configura las listas de direcciones de los planes y el requisito para cerrar
          instalaciones.
        </p>
      </header>

      {profileSuccess ? (
        <Alert variant="success">
          <AlertTitle>Cambios guardados</AlertTitle>
          <AlertDescription>{profileSuccess}</AlertDescription>
        </Alert>
      ) : null}

      <Panel
        title="Listas de direcciones PCQ por plan"
        description="Relaciona cada plan con la lista de direcciones que usará el equipo de red."
        busy={plansLoading}
      >
        {plansError ? (
          <Alert
            variant="error"
            action={
              <Button type="button" variant="secondary" onClick={() => void loadPlans()}>
                Reintentar
              </Button>
            }
          >
            <AlertTitle>No pudimos cargar los planes</AlertTitle>
            <AlertDescription>{plansError}</AlertDescription>
          </Alert>
        ) : plansLoading ? (
          <div className="space-y-3" aria-busy="true">
            <p className="sr-only" role="status" aria-live="polite">
              Cargando planes y listas de direcciones
            </p>
            {[0, 1, 2].map((row) => (
              <SkeletonBlock key={row} className="h-14" />
            ))}
          </div>
        ) : plans.length === 0 ? (
          <EmptyState
            variant="embedded"
            icon={<Settings2 />}
            title="Todavía no hay planes disponibles para configurar"
            message="Cuando haya planes en el catálogo comercial, podrás asociarles una lista de direcciones PCQ."
          />
        ) : (
          <Table caption="Planes y listas de direcciones PCQ">
            <TableHeader>
              <TableRow>
                <TableHead>Plan</TableHead>
                <TableHead>Lista de direcciones PCQ</TableHead>
                {canManage ? <TableHead>Acciones</TableHead> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {plans.map((plan) => {
                const profile = profilesByPlanId.get(plan.id);
                return (
                  <TableRow key={plan.id}>
                    <TableCell rowHeader>
                      <span className="font-medium">{plan.name}</span>
                    </TableCell>
                    <TableCell>
                      {profile?.pcqAddressList ? (
                        <span className="font-mono">{profile.pcqAddressList}</span>
                      ) : (
                        <span className="text-iwana-neutral-700 dark:text-iwana-neutral-400">
                          Sin configurar
                        </span>
                      )}
                    </TableCell>
                    {canManage ? (
                      <TableCell>
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={() => openProfileEditor(plan)}
                        >
                          <Pencil aria-hidden="true" />
                          {profile ? 'Editar' : 'Configurar'}
                        </Button>
                      </TableCell>
                    ) : null}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Panel>

      <Panel
        title="Aprovisionamiento certificado"
        description="Decide si una instalación ejecutada necesita un servicio certificado antes de cerrar la orden."
        busy={settingsLoading}
      >
        {settingsError ? (
          <Alert
            variant="error"
            action={
              <Button type="button" variant="secondary" onClick={() => void loadSettings()}>
                Reintentar
              </Button>
            }
          >
            <AlertTitle>No pudimos cargar el ajuste</AlertTitle>
            <AlertDescription>{settingsError}</AlertDescription>
          </Alert>
        ) : settingsLoading || !settings ? (
          <div className="space-y-3" aria-busy="true">
            <p className="sr-only" role="status" aria-live="polite">
              Cargando ajustes de red
            </p>
            <SkeletonBlock className="h-16" />
            <SkeletonBlock className="h-10 w-64" />
          </div>
        ) : (
          <div className="space-y-4">
            {settingsSuccess ? (
              <Alert variant="success">
                <AlertTitle>Ajuste actualizado</AlertTitle>
                <AlertDescription>{settingsSuccess}</AlertDescription>
              </Alert>
            ) : null}
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <p id="network-enforce-label" className="text-sm font-medium">
                  Exigir el aprovisionamiento certificado para cerrar instalaciones
                </p>
                <p
                  id="network-enforce-description"
                  className="max-w-3xl text-sm leading-6 text-iwana-neutral-800 dark:text-iwana-neutral-300"
                >
                  Al activarlo, las órdenes de instalación con resultado ejecutado requieren un
                  servicio certificado para cerrarse. También aplica a órdenes que ya están en
                  curso. Las órdenes no ejecutadas no requieren certificación.
                </p>
                <p className="text-sm font-medium">
                  {settings.enforceProvisioningOnInstallClose ? 'Activado' : 'Desactivado'}
                </p>
              </div>
              {canManage ? (
                <Switch
                  ref={switchRef}
                  checked={settings.enforceProvisioningOnInstallClose}
                  aria-labelledby="network-enforce-label"
                  aria-describedby="network-enforce-description"
                  onCheckedChange={(next) => {
                    setSettingsSuccess('');
                    setConfirmingValue(next);
                  }}
                />
              ) : null}
            </div>
            <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
              {settings.updatedAt
                ? `Último cambio: ${formatNetworkDate(settings.updatedAt)} · ${settings.updatedBy?.name?.trim() || 'Nombre no disponible'}`
                : 'Sin cambios registrados'}
            </p>
          </div>
        )}
      </Panel>

      {profileError ? (
        <p className="sr-only" role="alert">
          {profileError}
        </p>
      ) : null}
      <NetworkCatalogDrawerFrame
        open={editingPlan !== null}
        title={
          editingPlan
            ? `${profilesByPlanId.has(editingPlan.id) ? 'Editar' : 'Configurar'} lista PCQ · ${editingPlan.name}`
            : 'Lista PCQ'
        }
        description="Asocia la lista de direcciones PCQ con este plan."
        formId="network-plan-profile-form"
        submitLabel="Guardar lista"
        submitting={profileSaving}
        onSubmit={(event) => void saveProfile(event)}
        onClose={() => {
          if (!profileSaving) setEditingPlan(null);
        }}
      >
        {editingPlan ? (
          <div className="space-y-4">
            {profileError ? (
              <Alert variant="error">
                <AlertTitle>No fue posible guardar la lista</AlertTitle>
                <AlertDescription>{profileError}</AlertDescription>
              </Alert>
            ) : null}
            <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
              Plan: <span className="font-medium">{editingPlan.name}</span>
            </p>
            <Input
              label="Lista de direcciones PCQ"
              helperText="Usa de 1 a 64 letras, números, puntos, guiones o guiones bajos."
              error={profileError ?? undefined}
              value={draftAddressList}
              onChange={(event) => {
                setDraftAddressList(event.target.value);
                setProfileError(null);
              }}
              maxLength={64}
              autoComplete="off"
              spellCheck={false}
            />
          </div>
        ) : null}
      </NetworkCatalogDrawerFrame>

      <ConfirmDialog
        open={confirmingValue !== null}
        onOpenChange={(open) => {
          if (!open && !settingsSaving) setConfirmingValue(null);
        }}
        title={confirmingValue ? '¿Activar el requisito?' : '¿Desactivar el requisito?'}
        description={
          confirmingValue
            ? 'El cierre de una instalación ejecutada quedará pendiente hasta certificar el aprovisionamiento. La regla también aplicará a las órdenes que ya están en curso.'
            : 'El cierre dejará de bloquearse por falta de la certificación del aprovisionamiento.'
        }
        confirmLabel={confirmingValue ? 'Activar requisito' : 'Desactivar requisito'}
        loading={settingsSaving}
        onConfirm={() => void updateSetting()}
        returnFocusFallbackRef={switchRef}
      >
        {settingsError ? (
          <Alert variant="error" live="off">
            <AlertTitle>No fue posible actualizar el ajuste</AlertTitle>
            <AlertDescription>{settingsError}</AlertDescription>
          </Alert>
        ) : null}
      </ConfirmDialog>
    </main>
  );
}
