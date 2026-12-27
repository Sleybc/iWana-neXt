import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { TenantContext, runInTenantSchema } from '@iwana/db';
import {
  BusinessHoursWeekday,
  OrganizationSiteAssignmentType,
  OrganizationSiteCapability,
  OrganizationSiteResponsibility,
  OrganizationSiteType,
} from '@iwana/shared';
import { OrganizationService } from './organization.service';

jest.mock('@iwana/db', () => {
  const actual = jest.requireActual('@iwana/db');
  return {
    ...actual,
    TenantContext: { getOrThrow: jest.fn() },
    runInTenantSchema: jest.fn(),
  };
});

/**
 * Ramas de OrganizationService (sede, horarios, excepciones, asignaciones, responsabilidades)
 * contra un manager de memoria: sin base de datos; el SQL real lo cubren las pruebas de integración.
 */
describe('OrganizationService: ramas de sedes, horarios y excepciones', () => {
  const audit = { log: jest.fn() };
  const escalation = {
    ceilingFor: jest.fn().mockResolvedValue(null),
    assertSiteScopeWithin: jest.fn(),
    assertInternalActiveUsers: jest.fn().mockResolvedValue(undefined),
  };
  const service = new OrganizationService({} as never, audit as never, escalation as never);

  type Rows = Record<string, unknown[]>;
  let finds: Rows;
  let findOnes: Record<string, unknown[]>;
  let manager: ReturnType<typeof makeManager>;

  function makeManager() {
    const nameOf = (entity: unknown): string => (entity as { name: string }).name;
    return {
      query: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      find: jest.fn(async (entity: unknown) => finds[nameOf(entity)] ?? []),
      findOne: jest.fn(async (entity: unknown) => {
        const queue = findOnes[nameOf(entity)] ?? [];
        return queue.length > 1 ? queue.shift() : (queue[0] ?? null);
      }),
      create: jest.fn((_entity: unknown, data: object) => ({ ...data })),
      save: jest.fn(async (_entity: unknown, data: unknown) =>
        Array.isArray(data) ? data : { id: 'new-id', createdAt: new Date(), ...(data as object) },
      ),
      delete: jest.fn().mockResolvedValue(undefined),
      softRemove: jest.fn().mockResolvedValue(undefined),
      remove: jest.fn().mockResolvedValue(undefined),
    };
  }

  const siteRow = (over: Record<string, unknown> = {}) => ({
    id: 'site-1',
    tenantId: 'tenant-1',
    name: 'Norte',
    code: 'NORTE',
    siteType: OrganizationSiteType.OFFICE,
    address: null,
    municipality: null,
    department: null,
    country: 'CO',
    latitude: '4.5',
    longitude: null,
    contactName: 'Ana',
    contactPhone: '300',
    isPrimary: false,
    isActive: true,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    ...over,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    finds = {};
    findOnes = { OrganizationSite: [siteRow()] };
    manager = makeManager();
    (TenantContext.getOrThrow as jest.Mock).mockReturnValue({
      tenantId: 'tenant-1',
      schemaName: 'tenant_one',
    });
    (runInTenantSchema as jest.Mock).mockImplementation(
      async (_ds: unknown, _s: string, cb: (qr: { manager: object }) => unknown) => cb({ manager }),
    );
    escalation.ceilingFor.mockResolvedValue(null);
  });

  /** Versión cargada de `siteRow` (edición simultánea). */
  const LOADED = { expectedUpdatedAt: '2026-01-01T00:00:00.000Z' };

  const entityOf = (name: string) =>
    manager.save.mock.calls.filter((call) => (call[0] as { name: string }).name === name);

  describe('create', () => {
    const base = {
      name: '  Sede Centro ',
      siteType: OrganizationSiteType.OFFICE,
      contactName: ' Ana ',
      contactPhone: ' 300 ',
    };

    it('con código explícito lo normaliza, aplica defaults y audita sin viejo valor', async () => {
      findOnes['OrganizationSite'] = [null, siteRow({ id: 'new-id', code: 'CEN' })];
      const detail = await service.create(
        { ...base, code: ' cen ', latitude: 4.5, longitude: -74.1 } as never,
        { userId: 'u1', ipAddress: '1.1.1.1', userAgent: 'ua', requestId: 'r1' } as never,
      );

      expect(manager.query).toHaveBeenCalledWith(expect.stringContaining('pg_advisory_xact_lock'), [
        'organization-site-code',
        'tenant-1',
      ]);
      expect(manager.create.mock.calls[0]![1]).toMatchObject({
        name: 'Sede Centro',
        code: 'CEN',
        country: 'CO',
        latitude: '4.5',
        longitude: '-74.1',
        isPrimary: false,
        isActive: true,
        address: null,
      });
      expect(detail.id).toBe('new-id');
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({ oldValue: null, userId: 'u1', requestId: 'r1' }),
      );
    });

    it('rechaza un código ya usado por otra sede (409)', async () => {
      findOnes['OrganizationSite'] = [siteRow({ id: 'otra' })];
      await expect(service.create({ ...base, code: 'NORTE' } as never)).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(manager.save).not.toHaveBeenCalled();
    });

    it('sin código genera uno a partir de las iniciales sin tildes', async () => {
      findOnes['OrganizationSite'] = [null, null, siteRow({ id: 'new-id' })];
      await service.create({ ...base, name: 'Ñandú Café Norte' } as never);
      expect(manager.create.mock.calls[0]![1]).toMatchObject({ code: 'NCN01' });
    });

    it('un nombre sin letras genera el código base SEDE', async () => {
      findOnes['OrganizationSite'] = [null, null, siteRow({ id: 'new-id' })];
      await service.create({ ...base, name: '***' } as never);
      expect(manager.create.mock.calls[0]![1]).toMatchObject({ code: 'SEDE01' });
    });

    it('escribe capacidades solo cuando vienen en el cuerpo', async () => {
      findOnes['OrganizationSite'] = [null, siteRow({ id: 'new-id' })];
      await service.create({
        ...base,
        code: 'CEN',
        capabilities: [OrganizationSiteCapability.NOC],
      } as never);
      expect(manager.delete).toHaveBeenCalledTimes(1);
      expect(entityOf('OrganizationSiteCapabilityEntity')).toHaveLength(1);
    });
  });

  describe('update', () => {
    it('404 cuando la sede no existe', async () => {
      findOnes['OrganizationSite'] = [null];
      await expect(service.update('x', { name: 'Y' } as never)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('aplica solo los campos enviados, normaliza y audita antes y después', async () => {
      const entity = siteRow();
      findOnes['OrganizationSite'] = [entity];
      await service.update(
        'site-1',
        {
          expectedUpdatedAt: '2026-01-01T00:00:00.000Z',
          name: ' Nueva ',
          siteType: OrganizationSiteType.WAREHOUSE,
          address: ' Calle 1 ',
          municipality: null,
          department: ' Cund ',
          country: ' co ',
          latitude: 1.5,
          longitude: null,
          isActive: false,
          contactName: null,
          contactPhone: ' 311 ',
        } as never,
        { userId: 'u1' } as never,
      );

      expect(entity).toMatchObject({
        name: 'Nueva',
        siteType: OrganizationSiteType.WAREHOUSE,
        address: 'Calle 1',
        municipality: null,
        department: 'Cund',
        country: 'CO',
        latitude: '1.5',
        longitude: null,
        isActive: false,
        contactName: null,
        contactPhone: '311',
      });
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({ entityType: 'organization_site', entityId: 'site-1' }),
      );
    });

    it('cambiar el código a uno ajeno responde 409; el mismo código no consulta', async () => {
      findOnes['OrganizationSite'] = [siteRow(), siteRow(), siteRow({ id: 'otra', code: 'SUR' })];
      await expect(
        service.update('site-1', { code: 'NORTE', ...LOADED } as never, { userId: 'u1' } as never),
      ).resolves.toBeDefined();
      expect(manager.query).not.toHaveBeenCalled();

      findOnes['OrganizationSite'] = [siteRow(), siteRow(), siteRow({ id: 'otra', code: 'SUR' })];
      await expect(
        service.update('site-1', { code: 'sur', ...LOADED } as never, { userId: 'u1' } as never),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('marcar primaria con otra primaria existente responde 409', async () => {
      findOnes['OrganizationSite'] = [
        siteRow(),
        siteRow(),
        siteRow({ id: 'otra', isPrimary: true }),
      ];
      await expect(
        service.update(
          'site-1',
          { isPrimary: true, ...LOADED } as never,
          { userId: 'u1' } as never,
        ),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('marcar primaria sin otra primaria la guarda', async () => {
      const entity = siteRow();
      findOnes['OrganizationSite'] = [entity];
      await service.update(
        'site-1',
        { isPrimary: true, ...LOADED } as never,
        { userId: 'u1' } as never,
      );
      expect(entity.isPrimary).toBe(true);
    });
  });

  describe('remove', () => {
    it('desactiva, borra de forma lógica y audita el borrado', async () => {
      const entity = siteRow();
      findOnes['OrganizationSite'] = [entity];
      await service.remove('site-1', { userId: 'u1' } as never);

      expect(entity.isActive).toBe(false);
      expect(manager.softRemove).toHaveBeenCalledTimes(1);
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'organization_site',
          newValue: { id: 'site-1', isActive: false, deleted: true },
        }),
      );
    });

    it('404 si la sede no existe y no audita', async () => {
      findOnes['OrganizationSite'] = [null];
      await expect(service.remove('x')).rejects.toBeInstanceOf(NotFoundException);
      expect(audit.log).not.toHaveBeenCalled();
    });
  });

  describe('replaceBusinessHours (sede)', () => {
    it('reemplaza el horario: cerrado sin horas, abierto con ellas', async () => {
      await service.replaceBusinessHours(
        'site-1',
        {
          expectedBusinessHours: [],
          businessHours: [
            {
              weekday: BusinessHoursWeekday.MONDAY,
              isOpen: true,
              opensAt: '08:00',
              closesAt: '17:00',
            },
            {
              weekday: BusinessHoursWeekday.SUNDAY,
              isOpen: false,
              opensAt: '08:00',
              closesAt: '17:00',
            },
          ],
        } as never,
        { userId: 'u1' } as never,
      );

      const rows = entityOf('OrganizationSiteBusinessHour')[0]![1] as Array<
        Record<string, unknown>
      >;
      expect(rows[0]).toMatchObject({ isOpen: true, opensAt: '08:00', closesAt: '17:00' });
      expect(rows[1]).toMatchObject({ isOpen: false, opensAt: null, closesAt: null });
      expect(manager.delete).toHaveBeenCalledTimes(1);
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({ entityType: 'organization_site_business_hours' }),
      );
    });

    it('con lista vacía borra el override y no inserta', async () => {
      await service.replaceBusinessHours('site-1', {
        businessHours: [],
        expectedBusinessHours: [],
      } as never);
      expect(manager.delete).toHaveBeenCalledTimes(1);
      expect(entityOf('OrganizationSiteBusinessHour')).toHaveLength(0);
    });

    it('404 si la sede no existe', async () => {
      findOnes['OrganizationSite'] = [null];
      await expect(
        service.replaceBusinessHours('x', { businessHours: [] } as never),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('clearSiteOverride', () => {
    it('sin override no borra ni audita y devuelve la sede', async () => {
      const detail = await service.clearSiteOverride('site-1');
      expect(manager.delete).not.toHaveBeenCalled();
      expect(audit.log).not.toHaveBeenCalled();
      expect(detail.businessHoursMode).toBe('BASE');
    });

    it('con override lo borra y audita el paso a horario base', async () => {
      finds['OrganizationSiteBusinessHour'] = [
        { weekday: BusinessHoursWeekday.MONDAY, isOpen: true, opensAt: '08:00', closesAt: '17:00' },
      ];
      await service.clearSiteOverride('site-1', { userId: 'u1' } as never);
      expect(manager.delete).toHaveBeenCalledTimes(1);
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({ newValue: { businessHoursMode: 'BASE' } }),
      );
    });

    it('404 si la sede no existe', async () => {
      findOnes['OrganizationSite'] = [null];
      await expect(service.clearSiteOverride('x')).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('horario de empresa', () => {
    it('getCompanyHours proyecta los días', async () => {
      finds['OrganizationCompanyBusinessHours'] = [
        {
          weekday: BusinessHoursWeekday.MONDAY,
          isOpen: true,
          opensAt: '08:00',
          closesAt: '17:00',
          id: 'x',
        },
      ];
      await expect(service.getCompanyHours()).resolves.toEqual([
        { weekday: BusinessHoursWeekday.MONDAY, isOpen: true, opensAt: '08:00', closesAt: '17:00' },
      ]);
    });

    it('replaceCompanyHours con lista vacía no inserta y devuelve vacío', async () => {
      await expect(
        service.replaceCompanyHours({ businessHours: [], expectedBusinessHours: [] } as never),
      ).resolves.toEqual([]);
      expect(entityOf('OrganizationCompanyBusinessHours')).toHaveLength(0);
    });

    it('replaceCompanyHours anula las horas de los días cerrados', async () => {
      await service.replaceCompanyHours({
        expectedBusinessHours: [],
        businessHours: [
          {
            weekday: BusinessHoursWeekday.SUNDAY,
            isOpen: false,
            opensAt: '08:00',
            closesAt: '09:00',
          },
        ],
      } as never);
      const rows = entityOf('OrganizationCompanyBusinessHours')[0]![1] as Array<
        Record<string, unknown>
      >;
      expect(rows[0]).toMatchObject({ opensAt: null, closesAt: null });
    });
  });

  describe('excepciones por fecha', () => {
    const exception = (over: Record<string, unknown> = {}) => ({
      id: 'ex-1',
      organizationSiteId: null,
      exceptionDate: '2026-12-25',
      isRecurring: false,
      isOpen: false,
      opensAt: null,
      closesAt: null,
      name: 'Navidad',
      description: null,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      ...over,
    });

    it('getExceptions sin sede devuelve todas las del tenant (y normaliza fechas Date)', async () => {
      finds['OrganizationBusinessHoursException'] = [
        exception({ exceptionDate: new Date('2026-12-24T00:00:00Z') }),
      ];
      const rows = await service.getExceptions();
      expect(rows[0]!.exceptionDate).toBe('2026-12-24');
      expect(manager.find).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ where: { tenantId: 'tenant-1' } }),
      );
    });

    it('createException de empresa: cerrada anula las horas y recorta el nombre', async () => {
      const saved = await service.createException(
        {
          exceptionDate: '2026-12-25',
          isOpen: false,
          opensAt: '08:00',
          closesAt: '09:00',
          name: ' Navidad ',
          description: ' Cierre ',
        } as never,
        { userId: 'u1' } as never,
      );
      expect(manager.create.mock.calls[0]![1]).toMatchObject({
        organizationSiteId: null,
        isRecurring: false,
        opensAt: null,
        closesAt: null,
        name: 'Navidad',
        description: 'Cierre',
      });
      expect(saved.id).toBe('new-id');
      expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ oldValue: null }));
    });

    it('createException de una sede verifica que exista y conserva las horas si abre', async () => {
      await service.createException({
        organizationSiteId: 'site-1',
        exceptionDate: '2026-12-31',
        isOpen: true,
        opensAt: '08:00',
        closesAt: '12:00',
        name: 'Fin de año',
      } as never);
      expect(manager.create.mock.calls[0]![1]).toMatchObject({
        organizationSiteId: 'site-1',
        opensAt: '08:00',
        closesAt: '12:00',
      });
    });

    it('createException con sede inexistente responde 404 y no guarda', async () => {
      findOnes['OrganizationSite'] = [null];
      await expect(
        service.createException({
          organizationSiteId: 'x',
          exceptionDate: '2026-12-31',
          isOpen: false,
          name: 'N',
        } as never),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(manager.save).not.toHaveBeenCalled();
    });

    it('updateException: 404 cuando no existe', async () => {
      findOnes['OrganizationBusinessHoursException'] = [null];
      await expect(service.updateException('x', {} as never)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('updateException aplica los campos enviados y, si abre, las horas', async () => {
      const entity = exception();
      findOnes['OrganizationBusinessHoursException'] = [entity];
      await service.updateException(
        'ex-1',
        {
          organizationSiteId: 'site-1',
          exceptionDate: '2026-12-26',
          isRecurring: true,
          isOpen: true,
          name: ' Boxing ',
          description: null,
          opensAt: '09:00',
          closesAt: '13:00',
        } as never,
        { userId: 'u1' } as never,
      );
      expect(entity).toMatchObject({
        organizationSiteId: 'site-1',
        exceptionDate: '2026-12-26',
        isRecurring: true,
        isOpen: true,
        name: 'Boxing',
        description: null,
        opensAt: '09:00',
        closesAt: '13:00',
      });
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({ oldValue: expect.objectContaining({ isOpen: false }) }),
      );
    });

    it('updateException: pasar a cerrada limpia las horas aunque lleguen', async () => {
      const entity = exception({ isOpen: true, opensAt: '08:00', closesAt: '12:00' });
      findOnes['OrganizationBusinessHoursException'] = [entity];
      await service.updateException('ex-1', { isOpen: false, opensAt: '08:00' } as never);
      expect(entity).toMatchObject({ opensAt: null, closesAt: null });
    });

    it('updateException: sede null desvincula; sede inexistente responde 404', async () => {
      const entity = exception({ organizationSiteId: 'site-1' });
      findOnes['OrganizationBusinessHoursException'] = [entity];
      await service.updateException('ex-1', { organizationSiteId: null } as never);
      expect(entity.organizationSiteId).toBeNull();

      findOnes['OrganizationBusinessHoursException'] = [exception()];
      findOnes['OrganizationSite'] = [null];
      await expect(
        service.updateException('ex-1', { organizationSiteId: 'x' } as never),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('deleteException elimina y audita; 404 si no existe', async () => {
      findOnes['OrganizationBusinessHoursException'] = [exception()];
      await service.deleteException('ex-1', { userId: 'u1' } as never);
      expect(manager.remove).toHaveBeenCalledTimes(1);
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({ newValue: null, entityId: 'ex-1' }),
      );

      findOnes['OrganizationBusinessHoursException'] = [null];
      await expect(service.deleteException('x')).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('replaceAssignments y replaceResponsibilities', () => {
    const userA = '11111111-1111-4111-8111-111111111111';

    it('asignaciones: cierra las previas vigentes con la fecha de hoy y crea las nuevas', async () => {
      const previous = {
        userId: userA,
        isActive: true,
        validTo: null,
        validFrom: '2026-01-01',
        assignmentType: OrganizationSiteAssignmentType.HOME_SITE,
      };
      finds['OrganizationSiteAssignment'] = [previous];
      await service.replaceAssignments(
        'site-1',
        {
          assignments: [
            { userId: userA, assignmentType: OrganizationSiteAssignmentType.HOME_SITE },
          ],
        } as never,
        { userId: 'u1' } as never,
      );

      expect(previous.isActive).toBe(false);
      expect(previous.validTo).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
      const created = manager.create.mock.calls.find(
        (call) => (call[0] as { name: string }).name === 'OrganizationSiteAssignment',
      )![1] as Record<string, unknown>;
      expect(created).toMatchObject({ userId: userA, isActive: true, validTo: null });
      expect(created['validFrom']).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
    });

    it('asignaciones: solo valida a quien queda activo y, si alguno no es elegible, no escribe (B-16)', async () => {
      const userB = '22222222-2222-4222-8222-222222222222';
      const assignments = [
        { userId: userA, assignmentType: OrganizationSiteAssignmentType.HOME_SITE },
        {
          userId: userB,
          assignmentType: OrganizationSiteAssignmentType.HOME_SITE,
          isActive: false,
        },
      ];
      await service.replaceAssignments(
        'site-1',
        { assignments } as never,
        { userId: 'u1' } as never,
      );
      expect(escalation.assertInternalActiveUsers).toHaveBeenLastCalledWith(
        manager,
        expect.any(String),
        [userA],
      );

      manager.save.mockClear();
      escalation.assertInternalActiveUsers.mockRejectedValueOnce(new BadRequestException());
      await expect(
        service.replaceAssignments('site-1', { assignments } as never, { userId: 'u1' } as never),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(manager.save).not.toHaveBeenCalled();
    });

    it('asignaciones: sin previas ni nuevas no escribe y 404 si la sede no existe', async () => {
      await service.replaceAssignments(
        'site-1',
        { assignments: [] } as never,
        { userId: 'u1' } as never,
      );
      expect(manager.save).not.toHaveBeenCalled();

      findOnes['OrganizationSite'] = [null];
      await expect(
        service.replaceAssignments('x', { assignments: [] } as never),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('responsabilidades: cierra las previas, conserva un validTo anterior y crea las nuevas', async () => {
      const open = { userId: userA, validTo: null, validFrom: '2026-01-01' };
      const closed = { userId: userA, validTo: '2026-06-01', validFrom: '2026-01-01' };
      finds['OrganizationSiteResponsibilityEntity'] = [open, closed];
      await service.replaceResponsibilities(
        'site-1',
        {
          responsibilities: [
            {
              userId: userA,
              responsibility: OrganizationSiteResponsibility.FIELD_OPERATIONS,
              validFrom: '2026-12-01',
              validTo: '2026-12-31',
            },
          ],
        } as never,
        { userId: 'u1' } as never,
      );

      expect(open.validTo).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
      expect(closed.validTo).toBe('2026-06-01');
      const created = manager.create.mock.calls.find(
        (call) => (call[0] as { name: string }).name === 'OrganizationSiteResponsibilityEntity',
      )![1];
      expect(created).toMatchObject({ validFrom: '2026-12-01', validTo: '2026-12-31' });
    });

    it('responsabilidades: sin cambios no escribe y 404 si la sede no existe', async () => {
      await service.replaceResponsibilities(
        'site-1',
        { responsibilities: [] } as never,
        { userId: 'u1' } as never,
      );
      expect(manager.save).not.toHaveBeenCalled();

      findOnes['OrganizationSite'] = [null];
      await expect(
        service.replaceResponsibilities('x', { responsibilities: [] } as never),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('listByCapabilityForTenant', () => {
    it('otro tenant responde 400 TENANT_CONTEXT_MISMATCH', async () => {
      await expect(
        service.listByCapabilityForTenant({
          tenantId: 'otro',
          capability: OrganizationSiteCapability.NOC,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('sin capacidades habilitadas devuelve vacío sin consultar sedes', async () => {
      await expect(
        service.listByCapabilityForTenant({
          tenantId: 'tenant-1',
          capability: OrganizationSiteCapability.NOC,
        }),
      ).resolves.toEqual([]);
      expect(manager.find).toHaveBeenCalledTimes(1);
    });

    it('con capacidades devuelve las sedes activas con sus capacidades', async () => {
      finds['OrganizationSiteCapabilityEntity'] = [
        { siteId: 'site-1', capability: OrganizationSiteCapability.NOC, isEnabled: true },
      ];
      finds['OrganizationSite'] = [siteRow()];
      const result = await service.listByCapabilityForTenant({
        tenantId: 'tenant-1',
        capability: OrganizationSiteCapability.NOC,
      });
      expect(result).toEqual([
        expect.objectContaining({ id: 'site-1', capabilities: [OrganizationSiteCapability.NOC] }),
      ]);
    });
  });
});
