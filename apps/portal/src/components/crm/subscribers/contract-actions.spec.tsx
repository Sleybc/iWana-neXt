import { CONTRACT_ACTIONS_BY_STATUS } from './contract-actions';

describe('CONTRACT_ACTIONS_BY_STATUS', () => {
  const summary = (status: keyof typeof CONTRACT_ACTIONS_BY_STATUS) =>
    CONTRACT_ACTIONS_BY_STATUS[status].map(({ action, label, tone }) => [action, label, tone]);

  it('define una sola tabla de acciones por estado, con el tono de cada una', () => {
    expect(summary('DRAFT')).toEqual([['activate', 'Activar', undefined]]);
    expect(summary('ACTIVE')).toEqual([
      ['suspend', 'Suspender', 'warning'],
      ['terminate', 'Terminar', 'danger'],
    ]);
    expect(summary('SUSPENDED')).toEqual([
      ['reactivate', 'Reactivar', undefined],
      ['terminate', 'Terminar', 'danger'],
      ['archive', 'Archivar', undefined],
    ]);
    expect(summary('TERMINATED')).toEqual([['archive', 'Archivar', undefined]]);
    expect(CONTRACT_ACTIONS_BY_STATUS.ARCHIVED).toEqual([]);
  });
});
