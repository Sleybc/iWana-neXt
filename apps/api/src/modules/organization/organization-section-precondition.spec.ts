import { OrganizationCompanyBusinessHours, TenantContext, runInTenantSchema } from '@iwana/db';
import { BusinessHoursWeekday, SECTION_CHANGED, type ExpectedBusinessHour } from '@iwana/shared';
import { createGlobalValidationPipe } from '../../common/pipes/global-validation.pipe';
import {
  replaceCompanyBusinessHoursSchema,
  replaceSiteBusinessHoursSchema,
  UpdateOrganizationSiteDto,
} from './dto/organization-site.dto';
import { OperatorContractProfileService } from './operator-contract-profile.service';
import { OrganizationService } from './organization.service';

jest.mock('@iwana/db', () => {
  const actual = jest.requireActual('@iwana/db');
  return { ...actual, TenantContext: { getOrThrow: jest.fn() }, runInTenantSchema: jest.fn() };
});

/** Spec 2026-12-26 §15: edición simultánea de las secciones de Organización. */
describe('Organización — precondición de sección', () => {
  const conflict = {
    status: 409,
    response: { code: SECTION_CHANGED, message: expect.any(String) },
  };
  const audit = { log: jest.fn() };
  const events = { emitAsync: jest.fn() };
  const service = new OrganizationService(
    {} as never,
    audit as never,
    {} as never,
    events as never,
  );
  const monday = {
    weekday: BusinessHoursWeekday.MONDAY,
    isOpen: true,
    opensAt: '08:00:00',
    closesAt: '17:00:00',
  };
  const saturday = {
    weekday: BusinessHoursWeekday.SATURDAY,
    isOpen: false,
    opensAt: null,
    closesAt: null,
  };
  const updatedAt = new Date('2026-12-27T10:00:00.123Z');
  let stored: ExpectedBusinessHour[];
  let manager: Record<'query' | 'find' | 'findOne' | 'create' | 'save' | 'delete', jest.Mock>;

  beforeEach(() => {
    jest.clearAllMocks();
    stored = [monday, saturday];
    manager = {
      query: jest.fn().mockResolvedValue([]),
      find: jest.fn(async () => stored),
      findOne: jest.fn().mockResolvedValue({ id: 'site-1', updatedAt }),
      create: jest.fn((_entity, value) => value),
      save: jest.fn(),
      delete: jest.fn(),
    };
    (TenantContext.getOrThrow as jest.Mock).mockReturnValue({
      tenantId: 'tenant-1',
      schemaName: 'tenant_one',
    });
    (runInTenantSchema as jest.Mock).mockImplementation(async (_ds, _schema, work) =>
      work({ manager, query: manager.query }),
    );
  });

  const expectNothingWritten = () => {
    expect(manager.delete).not.toHaveBeenCalled();
    expect(manager.save).not.toHaveBeenCalled();
    expect(audit.log).not.toHaveBeenCalled();
    expect(events.emitAsync).not.toHaveBeenCalled();
  };

  describe.each([
    [
      'horario de empresa',
      (expectedBusinessHours: ExpectedBusinessHour[]) =>
        service.replaceCompanyHours({ businessHours: [], expectedBusinessHours } as never),
    ],
    [
      'horario de sede',
      (expectedBusinessHours: ExpectedBusinessHour[]) =>
        service.replaceBusinessHours('site-1', {
          businessHours: [],
          expectedBusinessHours,
        } as never),
    ],
  ])('%s', (name, replace) => {
    beforeEach(() => {
      // El detalle de la sede no se ejerce aquí.
      jest.spyOn(service as never, 'loadSiteDetail').mockResolvedValue({} as never);
    });
    afterEach(() => jest.restoreAllMocks());

    it.each<[string, ExpectedBusinessHour[]]>([
      ['otra hora', [{ ...monday, closesAt: '18:00' }, saturday]],
      ['un día de menos', [monday]],
      ['otro estado del día', [monday, { ...monday, weekday: saturday.weekday }]],
      ['vacío cuando ya hay horario', []],
    ])('409 y no escribe con %s', async (_case, expected) => {
      await expect(replace(expected)).rejects.toMatchObject(conflict);
      expectNothingWritten();
    });

    it('HH:mm, otro orden, claves desordenadas y campos ausentes no son un cambio', async () => {
      await replace([
        { isOpen: false, weekday: saturday.weekday },
        { closesAt: '17:00', opensAt: '08:00', isOpen: true, weekday: monday.weekday },
      ]);

      expect(manager.delete).toHaveBeenCalledTimes(1);
    });

    it('un día cerrado guardado con horas no bloquea a quien lo cargó así o sin ellas', async () => {
      stored = [{ ...saturday, opensAt: '08:00:00', closesAt: '12:00:00' }];

      await replace([{ weekday: saturday.weekday, isOpen: false, opensAt: '', closesAt: null }]);

      expect(manager.delete).toHaveBeenCalledTimes(1);
    });

    it('toma el candado antes de leer', async () => {
      await replace([monday, saturday]);

      expect(manager.query.mock.calls[0]?.[0]).toContain('pg_advisory_xact_lock');
      expect(manager.query.mock.invocationCallOrder[0]).toBeLessThan(
        manager.find.mock.invocationCallOrder[0]!,
      );
      expect(name).toBeDefined();
    });
  });

  describe('horario de una sede que hereda', () => {
    const replace = (expectedBusinessHours: ExpectedBusinessHour[]) =>
      service.replaceBusinessHours('site-1', {
        businessHours: [],
        expectedBusinessHours,
      } as never);

    beforeEach(() => {
      manager.find.mockImplementation(async (entity) =>
        entity === OrganizationCompanyBusinessHours ? stored : [],
      );
      jest.spyOn(service as never, 'loadSiteDetail').mockResolvedValue({} as never);
    });
    afterEach(() => jest.restoreAllMocks());

    it('se compara con la semana de la empresa, con los candados sede y luego empresa', async () => {
      await replace([monday, saturday]);

      expect(manager.query.mock.calls.map(([, params]) => params[0])).toEqual([
        'organization-site-business-hours',
        'organization-company-business-hours',
      ]);
      expect(manager.delete).toHaveBeenCalledTimes(1);
    });

    it('409 si la empresa cambió, y también con [] cuando la empresa tiene horario', async () => {
      await expect(replace([monday])).rejects.toMatchObject(conflict);
      await expect(replace([])).rejects.toMatchObject(conflict);
      expectNothingWritten();
    });
  });

  it('datos de la sede: 409 si updatedAt no es el cargado, con la fila bloqueada', async () => {
    await expect(
      service.update('site-1', {
        name: 'Otra',
        expectedUpdatedAt: '2026-12-27T09:00:00.000Z',
      }),
    ).rejects.toMatchObject(conflict);

    expect(manager.findOne).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ lock: { mode: 'for_no_key_update' } }),
    );
    expectNothingWritten();
  });

  describe('datos del operador', () => {
    const row = { updated_at: updatedAt };
    const input = { customerServiceChannels: [] };
    const run = async (saved: typeof row | null, expectedUpdatedAt: string | null) => {
      const query = jest.fn(async (sql: string) =>
        sql.includes('SELECT quality') && saved ? [saved] : [],
      );
      (runInTenantSchema as jest.Mock).mockImplementation(async (_ds, _schema, work) =>
        work({ query }),
      );
      const profiles = new OperatorContractProfileService(
        {} as never,
        audit as never,
        {
          getOperatorIdentity: jest.fn().mockResolvedValue({ legalName: null, nit: null }),
        } as never,
      );
      return {
        query,
        result: profiles.update({ ...input, expectedUpdatedAt } as never, { userId: 'u' }),
      };
    };

    it.each<[string, typeof row | null, string | null]>([
      ['null cuando ya se guardó', row, null],
      ['una fecha cuando nunca se guardó', null, updatedAt.toISOString()],
      ['una fecha anterior', row, '2026-12-27T09:00:00.000Z'],
    ])('409 sin escribir ni auditar con %s', async (_case, saved, expected) => {
      const { query, result } = await run(saved, expected);

      await expect(result).rejects.toMatchObject(conflict);
      expect(query.mock.calls.some(([sql]) => String(sql).includes('INSERT'))).toBe(false);
      expect(audit.log).not.toHaveBeenCalled();
    });
  });

  describe('400 sin la precondición', () => {
    it.each([
      ['empresa', replaceCompanyBusinessHoursSchema],
      ['sede', replaceSiteBusinessHoursSchema],
    ])('horario de %s', (_name, schema) => {
      expect(schema.safeParse({ businessHours: [] }).success).toBe(false);
      expect(schema.safeParse({ businessHours: [], expectedBusinessHours: [] }).success).toBe(true);
    });

    const pipe = createGlobalValidationPipe();
    const validateSite = (body: object) =>
      pipe.transform(body, { type: 'body', metatype: UpdateOrganizationSiteDto });

    it.each([
      ['ausente', {}],
      ['null', { expectedUpdatedAt: null }],
      ['ilegible', { expectedUpdatedAt: 'ayer' }],
    ])('datos de la sede con expectedUpdatedAt %s', async (_case, extra) => {
      await expect(validateSite({ name: 'Sede', ...extra })).rejects.toMatchObject({ status: 400 });
    });

    it('datos de la sede: la fecha ISO que devuelve el GET pasa', async () => {
      await expect(
        validateSite({ expectedUpdatedAt: updatedAt.toISOString() }),
      ).resolves.toMatchObject({ expectedUpdatedAt: updatedAt.toISOString() });
    });
  });
});
