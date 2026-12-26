// otplib@13 trae ESM (@scure/base) que el runner CJS de Jest no carga.
jest.mock('otplib', () => ({
  TOTP: jest.fn(),
  NobleCryptoPlugin: jest.fn(),
  ScureBase32Plugin: jest.fn(),
}));

import { Test } from '@nestjs/testing';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { WfmController } from './wfm.controller';
import type { WfmDashboardSummary } from './services/wfm-dashboard.service';
import { WFM_DASHBOARD_SUMMARY_OPENAPI } from './wfm-dashboard-summary.openapi';

type Node = {
  required?: string[];
  properties?: Record<string, Node>;
  items?: Node;
  nullable?: boolean;
};

// `Record<keyof …>` hace que ts-jest falle si el tipo gana o pierde un campo.
const SUMMARY_KEYS: Record<keyof WfmDashboardSummary, true> = {
  todayCount: true,
  overdueCount: true,
  upcomingCount: true,
  todayBreakdown: true,
  overdueBreakdown: true,
  upcomingByDay: true,
  activeCount: true,
  enRouteCount: true,
  atRiskCount: true,
  pendingInbox: true,
  alerts: true,
  technicianLoad: true,
};

describe('wfm-dashboard-summary.openapi', () => {
  const root = WFM_DASHBOARD_SUMMARY_OPENAPI as Node;

  it('declara como requeridos todos los campos del resumen', () => {
    expect([...root.required!].sort()).toEqual(Object.keys(SUMMARY_KEYS).sort());
  });

  it('admite la bandeja pendiente en null', () => {
    expect(root.properties!['pendingInbox']!.nullable).toBe(true);
  });

  it('declara los tres desgloses con sus campos obligatorios', () => {
    const properties = root.properties!;

    expect(properties['todayBreakdown']!.required).toEqual(['notStarted', 'enRoute', 'inProgress']);
    expect(properties['overdueBreakdown']!.required).toEqual(['today', 'previousDays']);
    expect(properties['upcomingByDay']!.items!.required).toEqual(['date', 'count']);
  });
});

describe('GET /wfm/events en el documento generado', () => {
  it('overdue es un parámetro opcional que solo admite true', async () => {
    const moduleRef = await Test.createTestingModule({ controllers: [WfmController] })
      .useMocker(() => ({}))
      .compile();
    const app = moduleRef.createNestApplication();
    const document = SwaggerModule.createDocument(app, new DocumentBuilder().build());
    await app.close();

    const parameters = (document.paths['/wfm/events']?.get?.parameters ?? []) as Array<{
      name: string;
      in: string;
      required?: boolean;
      schema?: unknown;
    }>;
    const overdue = parameters.find((parameter) => parameter.name === 'overdue');

    expect(overdue).toMatchObject({
      in: 'query',
      required: false,
      schema: { type: 'string', enum: ['true'] },
    });
  });
});
