import { BusinessHoursWeekday } from '@iwana/shared';
import {
  accessControlApi,
  assuranceApi,
  billingApi,
  commercialApi,
  organizationApi,
  subscriberTagsApi,
  tasksApi,
  tenantSelfApi,
  type OrganizationCompanyBusinessHoursDay,
} from '@/lib/api-client';
import {
  BUSINESS_HOURS_WEEKDAY_LABELS,
  BUSINESS_HOURS_WEEKDAY_ORDER,
} from './mod00-settings-labels';
import { readSettingsCache } from './settings-cache';

/** Valor actual de una fila del índice. `attention`: falta configurarlo o conviene revisarlo. */
export interface SettingsValue {
  text: string;
  tone?: 'attention';
}

export type SettingsValueId =
  | 'companyName'
  | 'sites'
  | 'hours'
  | 'brand'
  | 'profiles'
  | 'twoStep'
  | 'tags'
  | 'slaPolicies'
  | 'workTemplates'
  | 'billing'
  | 'taxes';

/** Tope de página del API para sedes. */
const SITES_PAGE_LIMIT = 100;
/** El listado de perfiles se corta en el servidor sin informar el total. */
const PROFILES_SERVER_CAP = 100;

const count = (total: number, one: string, many: string): SettingsValue => ({
  text: `${total} ${total === 1 ? one : many}`,
});

function lengthOf(list: readonly unknown[]): number {
  if (!Array.isArray(list)) throw new TypeError('Listado no reconocido');
  return list.length;
}

export function formatCompanyHours(
  days: readonly OrganizationCompanyBusinessHoursDay[],
): SettingsValue {
  const groups: Array<{ first: BusinessHoursWeekday; last: number; size: number; hours: string }> =
    [];

  BUSINESS_HOURS_WEEKDAY_ORDER.forEach((weekday, index) => {
    const day = days.find((candidate) => candidate.weekday === weekday);
    if (!day?.isOpen) return;

    const hours =
      day.opensAt && day.closesAt
        ? ` ${day.opensAt.slice(0, 5)} a ${day.closesAt.slice(0, 5)}`
        : '';
    const group = groups.at(-1);

    if (group && group.hours === hours && group.last === index - 1) {
      group.last = index;
      group.size += 1;
      return;
    }

    groups.push({ first: weekday, last: index, size: 1, hours });
  });

  if (groups.length === 0) return { text: 'Sin horario definido', tone: 'attention' };

  const text = groups
    .map(({ first, last, size, hours }, index) => {
      const from = BUSINESS_HOURS_WEEKDAY_LABELS[first];
      const to = BUSINESS_HOURS_WEEKDAY_LABELS[BUSINESS_HOURS_WEEKDAY_ORDER[last]!].toLowerCase();
      const start = index === 0 ? from : from.toLowerCase();
      const range = size === 1 ? start : `${start} ${size === 2 ? 'y' : 'a'} ${to}`;

      return `${range}${hours}`;
    })
    .join('; ');

  return { text };
}

/**
 * Cada lector usa un método que ya existe en `api-client`. Devuelve `null` si la respuesta no da un
 * dato fiable y rechaza si la fuente falla: en los dos casos la fila muestra su descripción.
 */
const readers: Record<SettingsValueId, (owner: string) => Promise<SettingsValue | null>> = {
  companyName: async (owner) => {
    const name = (await readProfile(owner)).name?.trim();
    return name ? { text: name } : null;
  },
  brand: async (owner) => {
    const profile = await readProfile(owner);
    return profile.logoLightUrl || profile.logoDarkUrl
      ? { text: 'Logo cargado' }
      : { text: 'Sin logo propio', tone: 'attention' };
  },
  twoStep: async (owner) => {
    const settings = await readSettingsCache(owner, 'tenantSettings', () =>
      tenantSelfApi.getSettings(),
    );
    return settings.features.mfa_required_all
      ? { text: 'Obligatoria' }
      : { text: 'Opcional', tone: 'attention' };
  },
  sites: async (owner) => {
    const { data, meta } = await readSettingsCache(owner, 'sites', () =>
      organizationApi.list({ page: 1, limit: SITES_PAGE_LIMIT }),
    );
    // El total del listado incluye las inactivas: solo se cuentan las activas si llegaron todas.
    if (!meta || lengthOf(data) < meta.total) return null;

    const active = data.filter((site) => site.isActive).length;
    return {
      ...count(active, 'activa', 'activas'),
      ...(active === 0 ? { tone: 'attention' as const } : {}),
    };
  },
  hours: async (owner) =>
    formatCompanyHours(
      await readSettingsCache(owner, 'hours', () => organizationApi.getCompanyHours()),
    ),
  profiles: async (owner) => {
    const total = lengthOf(
      await readSettingsCache(owner, 'accessProfiles', () => accessControlApi.listProfiles()),
    );
    return total < PROFILES_SERVER_CAP ? count(total, 'perfil', 'perfiles') : null;
  },
  tags: async (owner) =>
    count(
      lengthOf(await readSettingsCache(owner, 'tags', () => subscriberTagsApi.list())),
      'etiqueta',
      'etiquetas',
    ),
  slaPolicies: async (owner) => {
    const total = lengthOf(
      await readSettingsCache(owner, 'slaPolicies', () => assuranceApi.slaPolicies.list()),
    );
    return total > 0
      ? count(total, 'regla', 'reglas')
      : { text: 'Sin plazos definidos', tone: 'attention' };
  },
  workTemplates: async (owner) => {
    const { data } = await readSettingsCache(owner, 'workTemplates', () =>
      tasksApi.executionOrderTemplates.inUse(),
    );
    const total = data.filter((item) => item.current).length;
    const text = `${total} de ${data.length} trabajos con plantilla`;
    return total > 0 ? { text } : { text, tone: 'attention' };
  },
  billing: async (owner) => {
    const { periodTiming, paymentTermDays } = await readSettingsCache(owner, 'billingPolicy', () =>
      billingApi.getPolicy(),
    );
    const timing = { ANTICIPADO: 'Anticipada', VENCIDO: 'Al final del periodo' }[periodTiming];
    if (!timing || typeof paymentTermDays !== 'number') return null;

    return { text: `${timing} · ${count(paymentTermDays, 'día', 'días').text} para pagar` };
  },
  taxes: async (owner) => {
    // `limit: 1`: solo interesa `meta.total`.
    const { meta } = await readSettingsCache(owner, 'taxes', () =>
      commercialApi.listTaxDefinitions({ limit: 1 }),
    );
    return count(meta.total, 'impuesto', 'impuestos');
  },
};

function readProfile(owner: string) {
  return readSettingsCache(owner, 'profile', () => tenantSelfApi.getProfile());
}

export function loadSettingsValue(
  owner: string,
  id: SettingsValueId,
): Promise<SettingsValue | null> {
  return readers[id](owner);
}
