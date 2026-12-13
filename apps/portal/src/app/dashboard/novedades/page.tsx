import { RELEASE_NOTES } from '@iwana/shared';
import { Badge, Card, CardContent, CardHeader, CardTitle } from '@iwana/ui';
import { PageHeader } from '@/components/layout/PageHeader';
import { formatDateOnlyLongEsCo } from '@/lib/format-date';

export const metadata = {
  title: 'Novedades | Portal Empresarial',
  description: 'Cambios recientes de iWana neXt por versión.',
};

/** Ruta abierta a cualquier usuario autenticado: sin permiso, como el perfil. */
export default function NovedadesPage() {
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <PageHeader title="Novedades" subtitle="Lo que cambió en cada versión de iWana neXt." />
      <ul
        aria-label="Versiones publicadas, de la más reciente a la más antigua"
        className="flex flex-col gap-4"
      >
        {RELEASE_NOTES.map((release) => {
          const titleId = `novedad-${release.version}`;
          return (
            <li key={release.version}>
              <Card role="article" aria-labelledby={titleId}>
                <CardHeader className="items-center">
                  <CardTitle as="h2" id={titleId}>
                    <Badge variant="primary" size="md">
                      Versión {release.version}
                    </Badge>
                  </CardTitle>
                  <time
                    dateTime={release.date}
                    className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400"
                  >
                    {formatDateOnlyLongEsCo(release.date)}
                  </time>
                </CardHeader>
                <CardContent>
                  <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                    {release.highlights.map((highlight) => (
                      <li key={highlight}>{highlight}</li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
