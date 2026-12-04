// El módulo importa todo el grafo de la API; otplib (ESM) no es transformable en Jest y esta spec
// no ejercita la autenticación.
jest.mock('otplib', () => ({
  TOTP: class {},
  NobleCryptoPlugin: class {},
  ScureBase32Plugin: class {},
}));

import type { NonRealizationSlaService } from '../services/non-realization-sla.service';
import type { ScheduleEventsService } from '../services/schedule-events.service';
import { WfmModule } from '../wfm.module';

describe('WfmModule', () => {
  it('al iniciar conecta el SLA de no realización al servicio de eventos sin dependencia circular', () => {
    const events = {} as ScheduleEventsService;
    const sla = {} as NonRealizationSlaService;

    new WfmModule(events, sla).onModuleInit();

    expect(events.nonRealizationSlaService).toBe(sla);
  });
});
