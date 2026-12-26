'use client';

import { AlertTriangle, CheckCircle2, Clock, Loader2 } from 'lucide-react';
import {
  Badge,
  Card,
  CardContent,
  DescriptionItem,
  DescriptionList,
  Panel,
  ProgressMeter,
} from '@iwana/ui';
import { getTenantInitials } from '@iwana/shared';

export interface SectionCompleteness {
  label: string;
  completed: number;
  total: number;
  required: boolean;
}

export type ProvisioningStatus = 'idle' | 'PROVISIONING' | 'ACTIVE' | 'PROVISIONING_FAILED';

interface TenantCreateSummaryProps {
  name: string;
  slug: string;
  contactEmail: string;
  mfaRequiredAll: boolean;
  timezone: string;
  country: string;
  sections: SectionCompleteness[];
  provisioningStatus: ProvisioningStatus;
}

/**
 * Iniciales de identidad de tenant, unificadas con `TenantSeal` (portal) vía
 * `getTenantInitials`. Fuera de `Avatar` por contrato (identidad de tenant,
 * no de persona). `'iW'` es el repliegue de marca transitoria de esta vista.
 */
function getInitials(name: string): string {
  return getTenantInitials(name, 'iW');
}

const PROV_CONFIG = {
  idle: {
    label: 'En espera',
    detail: 'La configuración inicial de la empresa se completará al confirmar.',
    Icon: Clock,
    variant: 'neutral',
    spin: false,
  },
  PROVISIONING: {
    label: 'Configurando...',
    detail: 'Preparando configuración inicial y acceso de la empresa.',
    Icon: Loader2,
    variant: 'primary',
    spin: true,
  },
  ACTIVE: {
    label: 'Activo',
    detail: 'Configuración aplicada y lista para operar.',
    Icon: CheckCircle2,
    variant: 'success',
    spin: false,
  },
  PROVISIONING_FAILED: {
    label: 'Error de configuración',
    detail: 'No fue posible completar la configuración inicial. Intenta nuevamente.',
    Icon: AlertTriangle,
    variant: 'error',
    spin: false,
  },
} as const;

export function TenantCreateSummary({
  name,
  slug,
  contactEmail,
  mfaRequiredAll,
  timezone,
  country,
  sections,
  provisioningStatus,
}: TenantCreateSummaryProps) {
  const hasName = name.trim().length > 0;
  const hasContactEmail = contactEmail.trim().length > 0;
  const initials = getInitials(name);
  const prov = PROV_CONFIG[provisioningStatus];
  const { label, detail, Icon, variant, spin } = prov;
  const readinessItems = [
    {
      title: 'Directorio base',
      detail:
        hasName && slug
          ? `La empresa aparecerá como ${name} con el identificador ${slug}.`
          : 'Define nombre comercial e identificador para registrar la empresa en el directorio.',
      ready: hasName && slug.length > 0,
    },
    {
      title: 'Contacto principal',
      detail: hasContactEmail
        ? `Usaremos ${contactEmail} como referencia operativa inicial.`
        : 'Agrega el correo principal para dejar trazabilidad y contacto de arranque.',
      ready: hasContactEmail,
    },
    {
      title: 'Parámetros iniciales',
      detail: `${country || 'CO'} · ${timezone || 'America/Bogota'}`,
      ready: Boolean(country) && Boolean(timezone),
    },
    {
      title: 'Seguridad de acceso',
      detail: mfaRequiredAll
        ? 'La verificación en dos pasos quedará requerida para todas las cuentas de la empresa.'
        : 'La verificación en dos pasos quedará disponible, pero no obligatoria para todas las cuentas.',
      ready: true,
    },
  ] as const;

  return (
    // Nombre y correo admiten valores largos sin espacios: parten dentro de la tarjeta.
    <aside className="min-w-0 space-y-4 wrap-anywhere lg:sticky lg:top-6">
      <Panel title="Resumen de puesta en marcha">
        <div className="flex items-start gap-3">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-iwana-primary text-base font-bold text-white">
            {initials}
          </div>
          <div className="min-w-0 flex-1">
            <p
              className={`font-semibold ${
                hasName
                  ? 'text-iwana-primary dark:text-white/90'
                  : 'italic text-iwana-neutral-700 dark:text-iwana-neutral-400'
              }`}
            >
              {hasName ? name : 'Nombre de la empresa'}
            </p>
            <p
              className={`mt-0.5 font-mono text-xs ${
                slug
                  ? 'text-iwana-secondary-700 dark:text-iwana-secondary-400'
                  : 'text-iwana-neutral-700 dark:text-iwana-neutral-400'
              }`}
            >
              {slug || 'slug-empresa'}
            </p>
            <p className="mt-0.5 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
              {contactEmail || 'correo@empresa.com'}
            </p>
          </div>
        </div>

        <Card variant="soft" density="compact" className="mt-4">
          <CardContent>
            <DescriptionList columns={1} className="[&_dd]:wrap-anywhere">
              <DescriptionItem label="Empresa" empty={!hasName} emptyLabel="Pendiente por definir">
                {name}
              </DescriptionItem>
              <DescriptionItem label="Identificador">
                <span className="font-mono text-xs text-iwana-secondary-700 dark:text-iwana-secondary-400">
                  {slug || 'slug-empresa'}
                </span>
              </DescriptionItem>
              <DescriptionItem
                label="Contacto principal"
                empty={!contactEmail}
                emptyLabel="Pendiente por definir"
              >
                {contactEmail}
              </DescriptionItem>
            </DescriptionList>
          </CardContent>
        </Card>
      </Panel>

      <Panel
        title="Preparación del alta"
        description="Completa primero los datos esenciales y luego agrega contexto legal o de contacto según lo necesite la operación."
      >
        <div className="space-y-3.5">
          {sections.map((section) => {
            const pct = section.total > 0 ? (section.completed / section.total) * 100 : 0;
            const isComplete = section.completed >= section.total;
            return (
              <div key={section.label}>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    {isComplete ? (
                      <CheckCircle2
                        aria-hidden="true"
                        className="h-3.5 w-3.5 shrink-0 text-success-600 dark:text-success-500"
                      />
                    ) : null}
                    <span className="truncate text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                      {section.label}
                    </span>
                    {section.required && !isComplete && (
                      <span
                        aria-hidden="true"
                        className="shrink-0 text-xs font-semibold text-error-700 dark:text-error-400"
                      >
                        *
                      </span>
                    )}
                  </div>
                  <span className="shrink-0 tabular-nums text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    {section.completed}/{section.total}
                  </span>
                </div>
                <ProgressMeter
                  compact
                  value={pct}
                  label={section.label}
                  ariaLabel={`${section.label}: ${section.completed} de ${section.total}`}
                />
              </div>
            );
          })}
        </div>
      </Panel>

      <Panel title="Lo que quedará listo">
        <div className="space-y-3">
          {readinessItems.map((item) => (
            <Card key={item.title} variant="soft" density="compact">
              <CardContent>
                <div className="flex items-start gap-2">
                  <CheckCircle2
                    aria-hidden="true"
                    className={`mt-0.5 h-4 w-4 shrink-0 ${
                      item.ready
                        ? 'text-success-600 dark:text-success-500'
                        : 'text-iwana-neutral-600 dark:text-iwana-neutral-500'
                    }`}
                  />
                  <div>
                    <p className="text-sm font-semibold text-iwana-primary dark:text-white/90">
                      {item.title}
                    </p>
                    <p className="mt-1 text-xs leading-5 text-iwana-neutral-800 dark:text-iwana-neutral-300">
                      {item.detail}
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      </Panel>

      <Panel title="Estado de activación">
        <Badge variant={variant}>
          <Icon
            aria-hidden="true"
            className={spin ? 'animate-spin motion-reduce:animate-none' : ''}
          />
          {label}
        </Badge>
        <p className="mt-2 text-xs text-iwana-neutral-800 dark:text-iwana-neutral-300">{detail}</p>
      </Panel>
    </aside>
  );
}
