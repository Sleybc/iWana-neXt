import { BusinessHoursWeekday as D } from '@iwana/shared';
import { clearSettingsCache } from './settings-cache';
import { formatCompanyHours, loadSettingsValue, type SettingsValueId } from './settings-values';
import {
  assuranceApi,
  billingApi,
  commercialApi,
  organizationApi,
  tasksApi,
  tenantSelfApi,
} from '@/lib/api-client';

jest.mock('@/lib/api-client', () => ({
  accessControlApi: { listProfiles: jest.fn() },
  assuranceApi: { slaPolicies: { list: jest.fn() } },
  tasksApi: { executionOrderTemplates: { inUse: jest.fn() } },
  billingApi: { getPolicy: jest.fn() },
  commercialApi: { listTaxDefinitions: jest.fn() },
  organizationApi: { list: jest.fn(), getCompanyHours: jest.fn() },
  subscriberTagsApi: { list: jest.fn() },
  tenantSelfApi: { getProfile: jest.fn(), getSettings: jest.fn() },
}));

const load = (id: SettingsValueId) => loadSettingsValue('empresa:persona', id);
const site = (isActive: boolean) => ({ isActive });
const day = (weekday: D, opensAt = '08:00', closesAt = '17:00') => ({
  weekday,
  isOpen: true,
  opensAt,
  closesAt,
});

describe('valores de las filas (spec §2, CA-3)', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    clearSettingsCache();
  });

  it('cuenta las sedes activas cuando el listado llega completo', async () => {
    jest.mocked(organizationApi.list).mockResolvedValue({
      data: [site(true), site(true), site(false)],
      meta: { total: 3 },
    } as never);

    await expect(load('sites')).resolves.toEqual({ text: '2 activas' });
    expect(organizationApi.list).toHaveBeenCalledWith({ page: 1, limit: 100 });
  });

  it('deja las sedes sin valor si el listado viene paginado: el total incluye las inactivas', async () => {
    jest.mocked(organizationApi.list).mockResolvedValue({
      data: [site(true)],
      meta: { total: 101 },
    } as never);

    await expect(load('sites')).resolves.toBeNull();
  });

  it('avisa cuando no hay sedes activas', async () => {
    jest.mocked(organizationApi.list).mockResolvedValue({ data: [], meta: { total: 0 } } as never);

    await expect(load('sites')).resolves.toEqual({ text: '0 activas', tone: 'attention' });
  });

  it.each([
    [0, { text: 'Sin plazos definidos', tone: 'attention' }],
    [1, { text: '1 regla' }],
    [3, { text: '3 reglas' }],
  ])(
    'con %i reglas de tiempos de atención lo dice y no repite la petición',
    async (total, value) => {
      jest.mocked(assuranceApi.slaPolicies.list).mockResolvedValue(Array(total).fill({}) as never);

      await expect(load('slaPolicies')).resolves.toEqual(value);
      await load('slaPolicies');
      expect(assuranceApi.slaPolicies.list).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    [0, { text: '0 de 5 trabajos con plantilla', tone: 'attention' }],
    [2, { text: '2 de 5 trabajos con plantilla' }],
  ])('cuenta los trabajos con plantilla (%i)', async (total, value) => {
    jest.mocked(tasksApi.executionOrderTemplates.inUse).mockResolvedValue({
      data: Array.from({ length: 5 }, (_, index) => ({ current: index < total ? {} : null })),
    } as never);

    await expect(load('workTemplates')).resolves.toEqual(value);
  });

  it('usa el total de impuestos, no la longitud de la página', async () => {
    jest
      .mocked(commercialApi.listTaxDefinitions)
      .mockResolvedValue({ data: [{}], meta: { total: 27 } } as never);

    await expect(load('taxes')).resolves.toEqual({ text: '27 impuestos' });
    expect(commercialApi.listTaxDefinitions).toHaveBeenCalledWith({ limit: 1 });
  });

  it('pide la empresa una sola vez para el nombre y la marca', async () => {
    jest.mocked(tenantSelfApi.getProfile).mockResolvedValue({
      name: 'Empresa de prueba',
      logoLightUrl: null,
      logoDarkUrl: null,
    } as never);

    await expect(Promise.all([load('companyName'), load('brand')])).resolves.toEqual([
      { text: 'Empresa de prueba' },
      { text: 'Sin logo propio', tone: 'attention' },
    ]);
    expect(tenantSelfApi.getProfile).toHaveBeenCalledTimes(1);
  });

  it.each([
    [true, { text: 'Obligatoria' }],
    [false, { text: 'Opcional', tone: 'attention' }],
  ])('verificación obligatoria=%s', async (required, expected) => {
    jest
      .mocked(tenantSelfApi.getSettings)
      .mockResolvedValue({ features: { mfa_required_all: required } } as never);

    await expect(load('twoStep')).resolves.toEqual(expected);
  });

  it.each([
    ['ANTICIPADO', 14, 'Anticipada · 14 días para pagar'],
    ['VENCIDO', 1, 'Al final del periodo · 1 día para pagar'],
  ])('resume la política %s', async (periodTiming, paymentTermDays, text) => {
    jest.mocked(billingApi.getPolicy).mockResolvedValue({ periodTiming, paymentTermDays } as never);

    await expect(load('billing')).resolves.toEqual({ text });
  });

  it.each<[SettingsValueId, () => void]>([
    ['twoStep', () => jest.mocked(tenantSelfApi.getSettings).mockResolvedValue({} as never)],
    ['taxes', () => jest.mocked(commercialApi.listTaxDefinitions).mockResolvedValue({} as never)],
    ['hours', () => jest.mocked(organizationApi.getCompanyHours).mockRejectedValue(new Error('x'))],
  ])('una respuesta inservible de %s rechaza: la fila queda sin valor', async (id, arrange) => {
    arrange();

    await expect(load(id)).rejects.toThrow();
  });

  describe('horario de la empresa', () => {
    it('agrupa los días seguidos con el mismo horario', () => {
      expect(
        formatCompanyHours([
          day(D.SATURDAY, '08:00:00', '12:00:00'),
          ...[D.MONDAY, D.TUESDAY, D.WEDNESDAY, D.THURSDAY, D.FRIDAY].map((d) => day(d)),
          { weekday: D.SUNDAY, isOpen: false, opensAt: null, closesAt: null },
        ]),
      ).toEqual({ text: 'Lunes a viernes 08:00 a 17:00; sábado 08:00 a 12:00' });
    });

    it('nombra dos días seguidos y no une días separados', () => {
      expect(formatCompanyHours([day(D.MONDAY), day(D.TUESDAY), day(D.THURSDAY)])).toEqual({
        text: 'Lunes y martes 08:00 a 17:00; jueves 08:00 a 17:00',
      });
    });

    it('sin días abiertos avisa', () => {
      expect(formatCompanyHours([])).toEqual({
        text: 'Sin horario definido',
        tone: 'attention',
      });
    });
  });
});
