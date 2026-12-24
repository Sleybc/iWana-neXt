import { ExpedienteStatus } from '../../enums/crm/expediente-status.enum';
import { isManualStageChangeAllowed } from './index';

const STATUSES = Object.values(ExpedienteStatus);
const CLOSED: ExpedienteStatus[] = [ExpedienteStatus.DESCARTADO, ExpedienteStatus.CLIENTE_ACTIVO];
const OPEN = STATUSES.filter((status) => !CLOSED.includes(status));

describe('isManualStageChangeAllowed', () => {
  it.each(STATUSES)('trata %s → %s como «sin cambio»', (status) => {
    expect(isManualStageChangeAllowed(status, status)).toBe(true);
  });

  it('no deja salir de «Descartado»', () => {
    for (const to of STATUSES.filter((status) => status !== ExpedienteStatus.DESCARTADO)) {
      expect(isManualStageChangeAllowed(ExpedienteStatus.DESCARTADO, to)).toBe(false);
    }
  });

  it('desde «Cliente activo» solo deja descartar', () => {
    for (const to of STATUSES.filter((status) => status !== ExpedienteStatus.CLIENTE_ACTIVO)) {
      expect(isManualStageChangeAllowed(ExpedienteStatus.CLIENTE_ACTIVO, to)).toBe(
        to === ExpedienteStatus.DESCARTADO,
      );
    }
  });

  it('entre etapas abiertas y desde ellas permite saltar o retroceder', () => {
    for (const from of OPEN) {
      for (const to of STATUSES) {
        expect(isManualStageChangeAllowed(from, to)).toBe(true);
      }
    }
  });
});
