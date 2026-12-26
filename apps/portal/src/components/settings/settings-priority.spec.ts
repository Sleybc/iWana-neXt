import {
  SettingsPriorityEvaluation,
  SettingsPriorityKey,
  SettingsPriorityLevel,
  SettingsPriorityState,
  SettingsSectionKey,
  type SettingsPriorityItem,
  type SettingsPriorityResponse,
} from '@iwana/shared';
import { SETTINGS_AREAS } from './settings-map';
import { getPendingSettings } from './settings-priority';

const item = (key: SettingsPriorityKey, targetPath: string): SettingsPriorityItem => ({
  key,
  level: SettingsPriorityLevel.HIGH,
  sectionKey: SettingsSectionKey.ACCESS,
  targetPath,
});

const twoStep = item(
  SettingsPriorityKey.MFA_POLICY_DISABLED,
  '/dashboard/settings/access#politicas-de-autenticacion',
);
const hours = item(
  SettingsPriorityKey.COMPANY_HOURS_NOT_CONFIGURED,
  '/dashboard/settings/calendar#horario-base',
);

const response = (over: Partial<SettingsPriorityResponse> = {}): SettingsPriorityResponse => ({
  state: SettingsPriorityState.ACTION_REQUIRED,
  item: twoStep,
  items: [twoStep, hours],
  evaluation: SettingsPriorityEvaluation.COMPLETE,
  unknownSources: [],
  ...over,
});

const keys = (priority: SettingsPriorityResponse | null, areas = SETTINGS_AREAS) =>
  getPendingSettings(priority, areas).map((pending) => pending.item.key);

describe('settings-priority presentation and gating', () => {
  const access = '/dashboard/settings/access#politicas-de-autenticacion';
  const REASONS = [
    [
      SettingsPriorityKey.MFA_POLICY_DISABLED,
      access,
      'equipo-seguridad',
      'Activa la verificación en dos pasos',
      'Protege el acceso de toda la empresa haciendo obligatoria la verificación en dos pasos.',
      'Configurar verificación',
    ],
    [
      SettingsPriorityKey.MFA_ENROLLMENT_INCOMPLETE,
      access,
      'equipo-seguridad',
      'Completa la verificación del equipo',
      'Aún hay personas activas sin verificación en dos pasos.',
      'Revisar autenticación',
    ],
    [
      SettingsPriorityKey.NO_ACTIVE_ORGANIZATION_SITE,
      '/dashboard/settings/organization#sedes',
      'empresa',
      'Registra una sede activa',
      'La empresa necesita al menos una sede activa para organizar su operación.',
      'Revisar sedes',
    ],
    [
      SettingsPriorityKey.COMPANY_HOURS_NOT_CONFIGURED,
      '/dashboard/settings/calendar#horario-base',
      'empresa',
      'Define el horario de la empresa',
      'Configura al menos un día abierto para orientar jornadas y atención.',
      'Configurar horario',
    ],
    [
      SettingsPriorityKey.BRANDING_NOT_CUSTOMIZED,
      '/dashboard/settings/branding',
      'empresa',
      'Personaliza la marca de tu empresa',
      'Añade los recursos visuales que identificarán a tu empresa en el portal.',
      'Revisar marca',
    ],
  ] as const;

  it('cubre todos los motivos del contrato', () => {
    expect(REASONS.map(([key]) => key).sort()).toEqual(Object.values(SettingsPriorityKey).sort());
  });

  it.each(REASONS)(
    '%s lleva su copy y su destino',
    (key, targetPath, areaId, title, description, actionLabel) => {
      const pending = item(key, targetPath);

      expect(
        getPendingSettings(response({ item: pending, items: [pending] }), SETTINGS_AREAS),
      ).toEqual([{ item: pending, areaId, copy: { title, description, actionLabel } }]);
    },
  );

  it('devuelve todos los motivos en el orden del servidor, con el área de cada uno', () => {
    expect(
      getPendingSettings(response(), SETTINGS_AREAS).map((p) => [p.item.key, p.areaId]),
    ).toEqual([
      ['MFA_POLICY_DISABLED', 'equipo-seguridad'],
      ['COMPANY_HOURS_NOT_CONFIGURED', 'empresa'],
    ]);
  });

  it('usa `item` cuando la respuesta no trae `items`', () => {
    const { items: _items, ...legacy } = response();

    expect(keys(legacy as SettingsPriorityResponse)).toEqual(['MFA_POLICY_DISABLED']);
  });

  it('omite el motivo cuya sección la sesión no ve', () => {
    const onlyCompany = SETTINGS_AREAS.filter((area) => area.id === 'empresa');

    expect(keys(response(), onlyCompany)).toEqual(['COMPANY_HOURS_NOT_CONFIGURED']);
  });

  it('omite un destino que no corresponde a su sección y un motivo desconocido', () => {
    expect(
      keys(
        response({
          items: [
            { ...twoStep, targetPath: '/dashboard/settings/branding' },
            { ...hours, key: 'MOTIVO_NUEVO' as SettingsPriorityKey },
          ],
        }),
      ),
    ).toEqual([]);
  });

  it.each([SettingsPriorityState.NONE, SettingsPriorityState.UNKNOWN])(
    'hides a non-actionable state: %s',
    (state) => {
      expect(keys(response({ state }))).toEqual([]);
    },
  );

  it('sin respuesta no hay pendientes', () => {
    expect(keys(null)).toEqual([]);
  });
});
