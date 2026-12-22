import { Disclosure, Panel, ProgressMeter } from '@iwana/ui';
import type { CompletenessResult } from '@/lib/api-client';

/** «Avance por sección» (spec MOD05 ficha §6): una línea y el detalle plegado. */
export function SectionProgressPanel({
  completeness,
}: {
  completeness: CompletenessResult | null;
}) {
  const sections = completeness?.sectionCompleteness ?? [];
  const complete = sections.filter((section) => section.percentage >= 100).length;

  return (
    <Panel title="Avance por sección" density="compact">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
          {complete} de {sections.length || 7} secciones completas
        </p>
        <div className="min-w-0 has-[details[open]]:w-full">
          <Disclosure variant="plain" summary="Ver detalle">
            <ProgressMeter
              label="Avance general"
              value={completeness?.overall ?? 0}
              dimensions={sections.map((section) => ({
                label: section.label,
                value: section.percentage,
              }))}
            />
          </Disclosure>
        </div>
      </div>
    </Panel>
  );
}
