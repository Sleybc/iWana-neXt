import { RELEASE_NOTES } from '@iwana/shared';
import { PageHeader } from '@/components/layout/PageHeader';
import { formatDateOnlyEsCo } from '@/lib/format-date';

export const metadata = {
  title: 'Novedades | Portal Empresarial',
  description: 'Cambios recientes de iWana neXt por versión.',
};

/** Ruta abierta a cualquier usuario autenticado: sin permiso, como el perfil. */
export default function NovedadesPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Novedades" subtitle="Lo que cambió en cada versión de iWana neXt." />
      <ul className="space-y-4">
        {RELEASE_NOTES.map((release) => (
          <li
            key={release.version}
            className="rounded-2xl border border-gray-200 bg-white px-6 py-5 shadow-iwana-soft dark:border-dark-border dark:bg-dark-surface-2"
          >
            <h2 className="flex flex-wrap items-baseline gap-x-3 text-base font-semibold text-iwana-primary dark:text-white">
              Versión {release.version}
              <span className="text-sm font-normal text-gray-600 dark:text-gray-400">
                {formatDateOnlyEsCo(release.date)}
              </span>
            </h2>
            <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-gray-700 dark:text-gray-300">
              {release.highlights.map((highlight) => (
                <li key={highlight}>{highlight}</li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </div>
  );
}
