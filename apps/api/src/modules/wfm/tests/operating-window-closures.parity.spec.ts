import type { DataSource } from 'typeorm';
import {
  type BusinessHoursClosureRow,
  listClosuresInRange,
} from '../../organization/ports/business-hours-closure';
import { SiteBusinessHoursReadAdapter } from '../../organization/ports/site-business-hours-read.adapter';
import { OperatingWindowResolverService } from '../services/operating-window-resolver.service';

const SITE_A = '22222222-2222-4222-8222-222222222222';
const TENANT = 'tenant-001';

const row = (overrides: Partial<BusinessHoursClosureRow>): BusinessHoursClosureRow => ({
  organizationSiteId: null,
  exceptionDate: '2026-12-25',
  isRecurring: false,
  isOpen: false,
  name: 'Cierre',
  ...overrides,
});

/** Con los mismos datos, la lectura de cierres y el resolvedor coinciden en cada fecha y en su nombre. */
describe('Cierres: la lectura por rango y el resolvedor aplican la misma regla', () => {
  const rows: BusinessHoursClosureRow[] = [
    row({ id: 'a', exceptionDate: '2000-12-25', isRecurring: true, name: 'Navidad' }),
    row({ id: 'b', exceptionDate: '2026-12-25', name: 'Navidad extendida' }),
    row({ id: 'c', exceptionDate: '2000-01-01', isRecurring: true, name: 'Año nuevo' }),
    row({
      id: 'd',
      exceptionDate: '2000-01-01',
      isRecurring: true,
      name: 'Año nuevo sede',
      organizationSiteId: SITE_A,
    }),
    row({ id: 'e', exceptionDate: '2000-02-29', isRecurring: true, name: 'Bisiesto' }),
    row({ id: 'f', exceptionDate: '2026-12-31', isOpen: true, name: 'Apertura extraordinaria' }),
    row({ id: 'g', exceptionDate: '2026-12-31', name: 'Beta' }),
    row({ id: 'h', exceptionDate: '2026-12-31', name: 'Alfa' }),
  ];
  const resolver = new OperatingWindowResolverService(
    {} as DataSource,
    new SiteBusinessHoursReadAdapter(),
  );
  const manager = {
    find: jest.fn(async (entity: { name: string }) =>
      entity.name === 'OrganizationBusinessHoursException' ? [...rows].reverse() : [],
    ),
    findOne: jest.fn().mockResolvedValue(null),
  };

  it.each([
    ['sin sede', null],
    ['con sede', SITE_A],
  ])(
    '%s: mismas fechas y mismos nombres en un rango que cruza diciembre y enero',
    async (_l, site) => {
      const from = '2026-12-20';
      const to = '2027-02-19';
      const closures = new Map(
        listClosuresInRange(rows, from, to, site).map((c) => [c.date, c.name]),
      );

      for (
        let day = Date.parse(`${from}T00:00:00Z`);
        day <= Date.parse(`${to}T00:00:00Z`);
        day += 86_400_000
      ) {
        const dateLocal = new Date(day).toISOString().slice(0, 10);
        const result = await resolver.resolveWithManager(manager as never, {
          tenantId: TENANT,
          organizationSiteId: site,
          dateLocal,
          timezone: 'America/Bogota',
        });
        const closed = result.source === 'HOLIDAY_BLACKOUT';
        expect({ dateLocal, closed, name: closed ? result.reason : undefined }).toEqual({
          dateLocal,
          closed: closures.has(dateLocal),
          name: closures.get(dateLocal),
        });
      }
      expect(closures.get('2026-12-31')).toBe('Alfa');
    },
  );
});
