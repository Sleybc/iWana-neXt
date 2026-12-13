'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import type { ServiceProvisioningDto } from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  SkeletonBlock,
} from '@iwana/ui';
import { ApiError, networkApi } from '@/lib/api-client';
import {
  formatNetworkDate,
  getCommercialActivationDetailLabel,
  getCommercialActivationLabel,
  getControlMethodProductLabel,
  getProvisioningStatusLabel,
  NETWORK_PROVISIONING_COPY,
} from '@/components/network/network-provisioning-labels';

interface SubscriberTechnicalServiceSectionProps {
  subscriberId: string;
  /** Detalle de un contrato (página de servicio): solo su aprovisionamiento. */
  contractId?: string;
  density?: 'default' | 'dense';
}

function statusVariant(
  status: ServiceProvisioningDto['status'],
): 'success' | 'warning' | 'error' | 'neutral' {
  if (status === 'ACTIVE' || status === 'CERTIFIED') return 'success';
  if (status === 'RESERVED') return 'warning';
  if (status === 'FAILED') return 'error';
  return 'neutral';
}

export function SubscriberTechnicalServiceSection({
  subscriberId,
  contractId,
  density = 'default',
}: SubscriberTechnicalServiceSectionProps) {
  const titleId = useId();
  const [services, setServices] = useState<ServiceProvisioningDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadServices = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await networkApi.listSubscriberProvisioning(subscriberId);
      const all = Array.isArray(response) ? response : [];
      setServices(contractId ? all.filter((service) => service.contractId === contractId) : all);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 403) {
        setError(NETWORK_PROVISIONING_COPY.subscriberDenied);
      } else {
        setError(NETWORK_PROVISIONING_COPY.subscriberLoadError);
      }
    } finally {
      setLoading(false);
    }
  }, [subscriberId, contractId]);

  useEffect(() => {
    void loadServices();
  }, [loadServices]);

  return (
    <Card
      role="region"
      aria-labelledby={titleId}
      density={density === 'dense' ? 'compact' : 'default'}
    >
      <CardHeader>
        <div className="min-w-0">
          <CardTitle as="h2" id={titleId}>
            Servicio técnico
          </CardTitle>
          <CardDescription>
            Estado de la instalación y la conexión de cada servicio.
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {error ? (
          <Alert
            variant="error"
            action={
              error === NETWORK_PROVISIONING_COPY.subscriberDenied ? undefined : (
                <Button type="button" variant="secondary" onClick={() => void loadServices()}>
                  Reintentar
                </Button>
              )
            }
          >
            <AlertTitle>
              {error === NETWORK_PROVISIONING_COPY.subscriberDenied
                ? 'Sin acceso'
                : 'No pudimos cargar los servicios técnicos'}
            </AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : loading ? (
          <div className="space-y-3" aria-busy="true">
            <p className="sr-only" role="status" aria-live="polite">
              Cargando servicios técnicos
            </p>
            <SkeletonBlock className="h-32 rounded-xl" />
            <SkeletonBlock className="h-32 rounded-xl" />
          </div>
        ) : services.length === 0 ? (
          <EmptyState
            variant="block"
            title="Aún no hay datos de instalación"
            message="Aparecerán cuando se asigne una dirección IP a un servicio."
          />
        ) : (
          // Fichas separadas por línea, sin caja propia: ya están dentro del panel.
          <div className="divide-y divide-line-subtle">
            {services.map((service) => {
              const activationDetail = getCommercialActivationDetailLabel(
                service.commercialActivation.detail,
              );
              return (
                <article key={service.id} className="space-y-3 py-4 first:pt-0 last:pb-0">
                  <header className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-semibold text-iwana-primary dark:text-white/90">
                      {service.executionOrderNumber}
                    </span>
                    <Badge variant={statusVariant(service.status)}>
                      {getProvisioningStatusLabel(service.status)}
                    </Badge>
                    {service.origin === 'REGULARIZED' ? (
                      <Badge variant="info">Regularizado</Badge>
                    ) : null}
                  </header>
                  <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
                    <Field label="Dirección IP" value={service.ip ?? '—'} mono />
                    <Field label="Router" value={service.router.name} />
                    <Field
                      label="Red"
                      value={
                        // Si la red se llama igual que su rango, no se repite.
                        service.network.name.trim() === service.network.cidr
                          ? service.network.cidr
                          : `${service.network.name} · ${service.network.cidr}`
                      }
                      mono
                    />
                    <Field
                      label="Método"
                      value={getControlMethodProductLabel(service.controlMethod)}
                    />
                    <Field
                      label="Equipo instalado"
                      value={
                        service.cpe
                          ? `${service.cpe.serialNumber}${service.cpe.macAddress ? ` · ${service.cpe.macAddress}` : ''}`
                          : 'Sin equipo asociado'
                      }
                      mono
                    />
                    {/* Un servicio regularizado sin certificación no repite «Regularización directa» ni
                      una fecha vacía: lo cuentan los datos de la regularización. */}
                    {service.origin !== 'REGULARIZED' ||
                    service.certifiedBy ||
                    service.certifiedAt ? (
                      <>
                        <Field
                          label="Certificó"
                          value={
                            service.certifiedBy?.name?.trim() ||
                            (service.certifiedBy
                              ? 'Nombre no disponible'
                              : service.origin === 'REGULARIZED'
                                ? 'Regularización directa'
                                : 'Pendiente')
                          }
                        />
                        <Field
                          label="Fecha de certificación"
                          value={formatNetworkDate(service.certifiedAt)}
                        />
                      </>
                    ) : null}
                    {service.origin === 'REGULARIZED' ? (
                      <>
                        <Field
                          label="Regularizó"
                          value={service.regularizedBy?.name?.trim() || 'Nombre no disponible'}
                        />
                        <Field
                          label="Fecha de regularización"
                          value={formatNetworkDate(service.regularizedAt)}
                        />
                        <Field
                          label="Motivo"
                          value={service.regularizationReason?.trim() || 'Sin motivo registrado'}
                        />
                      </>
                    ) : null}
                  </dl>
                  <div className="border-t border-line-subtle pt-3 ">
                    <p className="text-sm font-medium text-iwana-primary dark:text-white/90">
                      {getCommercialActivationLabel(service.commercialActivation.status)}
                    </p>
                    {(service.commercialActivation.status === 'PENDING' ||
                      service.commercialActivation.status === 'BLOCKED') &&
                    activationDetail ? (
                      <p className="mt-1 text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                        {activationDetail}
                      </p>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function Field({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">{label}</dt>
      <dd
        className={`mt-1 break-words text-iwana-primary dark:text-white/90 ${mono ? 'font-mono' : ''}`}
      >
        {value}
      </dd>
    </div>
  );
}
