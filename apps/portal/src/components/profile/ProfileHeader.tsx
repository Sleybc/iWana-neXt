import { useId } from 'react';
import { Avatar, Badge, Card, CardContent } from '@iwana/ui';
import { formatFullName } from '@iwana/shared';
import type { UserProfile } from '@/lib/api-client';
import { getPortalUserStatusLabel, getPortalUserStatusVariant } from '@/lib/user-labels';

interface ProfileHeaderProps {
  profile: UserProfile;
  roleLabel: string;
}

/**
 * Encabezado visual del perfil del usuario autenticado.
 * Avatar de persona según contrato (iniciales canónicas o icono, nunca email).
 */
export function ProfileHeader({ profile, roleLabel }: ProfileHeaderProps) {
  const rawName = formatFullName(profile.firstName, profile.lastName);
  const fullName = rawName || 'Sin nombre configurado';
  const nameId = useId();

  return (
    <Card>
      <CardContent className="flex items-center gap-4">
        <div className="relative shrink-0">
          <Avatar size="xl" name={rawName} labelledById={nameId} />
        </div>

        <div className="min-w-0 flex-1">
          <p
            id={nameId}
            className="text-xl font-semibold wrap-anywhere text-iwana-primary dark:text-white/90"
          >
            {fullName}
          </p>
          {profile.jobTitle && (
            <p className="mt-0.5 text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
              {profile.jobTitle}
            </p>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Badge variant="primary">{roleLabel}</Badge>
            <Badge variant={getPortalUserStatusVariant(profile.status)}>
              {getPortalUserStatusLabel(profile.status)}
            </Badge>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
