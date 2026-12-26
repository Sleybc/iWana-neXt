'use client';

import { useEffect, useState } from 'react';
import type { SettingsPriorityResponse } from '@iwana/shared';
import { configurationApi } from '@/lib/api-client';
import { readSettingsCache } from './settings-cache';
import type { SettingsArea, SettingsRow } from './settings-map';
import { loadSettingsValue, type SettingsValue, type SettingsValueId } from './settings-values';
import type { SettingsRowValue } from './SettingsIndexRow';

/*
 * Quien use estos hooks se monta con `key={owner}`: al cambiar de sesión o de empresa nacen vacíos.
 */

/** Cada fila carga y falla por su cuenta (CA-2). */
export function useSettingsValues(owner: string, areas: readonly SettingsArea[]) {
  const [values, setValues] = useState<Partial<Record<SettingsValueId, SettingsValue | null>>>({});
  const idsKey = areas
    .flatMap((area) => area.items)
    .flatMap((row) => row.value ?? [])
    .join();

  useEffect(() => {
    let active = true;
    const ids = (idsKey ? idsKey.split(',') : []) as SettingsValueId[];

    for (const id of ids) {
      void loadSettingsValue(owner, id)
        .catch(() => null)
        .then((value) => {
          if (active) setValues((current) => ({ ...current, [id]: value }));
        });
    }

    return () => {
      active = false;
    };
  }, [owner, idsKey]);

  return (row: SettingsRow): SettingsRowValue | undefined => {
    if (!row.value) return undefined;

    const value = values[row.value];
    if (value === undefined) return { status: 'loading' };

    return value ? { status: 'ready', ...value } : undefined;
  };
}

/** Pendientes del servidor; sin `settings.priority.read` no se piden y un fallo no pinta panel. */
export function useSettingsPriority(owner: string, enabled: boolean) {
  const [priority, setPriority] = useState<SettingsPriorityResponse | null>(null);

  useEffect(() => {
    if (!enabled) return undefined;
    let active = true;

    void readSettingsCache(owner, 'priority', () => configurationApi.settingsPriority.get())
      .catch(() => null)
      .then((response) => {
        if (active) setPriority(response);
      });

    return () => {
      active = false;
    };
  }, [owner, enabled]);

  return enabled ? priority : null;
}
