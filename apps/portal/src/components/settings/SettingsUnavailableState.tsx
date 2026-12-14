'use client';

import { Clock3, Wrench } from 'lucide-react';
import { Badge, Card, CardContent } from '@iwana/ui';
import { SettingsSectionStatus } from '@iwana/shared';
import { SETTINGS_HUB_COPY } from './mod00-settings-labels';

interface SettingsUnavailableStateProps {
  title: string;
  description: string;
  status: SettingsSectionStatus;
  className?: string;
}

const statusCopy = {
  [SettingsSectionStatus.AVAILABLE]: {
    label: 'Disponible',
    icon: Wrench,
    variant: 'success',
  },
  [SettingsSectionStatus.COMING_SOON]: {
    label: 'Próximamente',
    icon: Clock3,
    variant: 'warning',
  },
  [SettingsSectionStatus.NOT_CONFIGURED]: {
    label: 'No configurado',
    icon: Wrench,
    variant: 'neutral',
  },
} satisfies Record<
  SettingsSectionStatus,
  { label: string; icon: typeof Wrench; variant: 'success' | 'warning' | 'neutral' }
>;

export function SettingsUnavailableState({
  title,
  description,
  status,
  className,
}: SettingsUnavailableStateProps) {
  const config = statusCopy[status];
  const Icon = config.icon;

  return (
    <Card variant="soft" density="compact" {...(className ? { className } : {})}>
      <CardContent className="space-y-3">
        <Badge variant={config.variant} className="gap-2">
          <Icon className="h-3.5 w-3.5" aria-hidden={true} />
          {config.label}
        </Badge>
        <div>
          <p className="text-base font-semibold text-iwana-primary dark:text-white/90">{title}</p>
          <p className="mt-1 text-sm leading-6 text-iwana-neutral-700 dark:text-iwana-neutral-400">
            {description}
          </p>
        </div>
        <p className="text-sm leading-6 text-iwana-neutral-800 dark:text-iwana-neutral-300">
          {SETTINGS_HUB_COPY.unavailableDescription}
        </p>
      </CardContent>
    </Card>
  );
}
