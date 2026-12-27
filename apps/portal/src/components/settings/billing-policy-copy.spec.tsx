import { render } from '@testing-library/react';
import {
  billingSentences,
  changedFields,
  changeEffect,
  type BillingPolicyDraft,
} from './billing-policy-copy';
import { LiveSentence } from './LiveSentence';

const BASE: BillingPolicyDraft = {
  periodTiming: 'ANTICIPADO',
  generationLeadDays: 5,
  prorationMethod: 'DIAS_REALES',
  firstPeriodMode: 'SEPARADO',
  cutoffMode: 'VENCIMIENTO_MAS_GRACIA',
  paymentTermDays: 10,
  graceDays: 5,
  cutoffEnabled: true,
  minimumUnpaidForCutoff: '0',
  automaticGeneration: true,
  approvalMode: 'BORRADOR',
  generationHour: 6,
  autoApplyCredit: true,
  documentPrefix: 'FE',
};

function text(panel: 'period' | 'due' | 'issue', change: Partial<BillingPolicyDraft> = {}) {
  const draft = { ...BASE, ...change };
  const { container } = render(<LiveSentence parts={billingSentences(draft, BASE)[panel]} />);
  return container.textContent;
}

describe('frases vivas de facturación', () => {
  it('periodo, en sus dos variantes', () => {
    expect(text('period')).toBe(
      'Cobramos por anticipado. Un primer periodo incompleto se calcula por días calendario reales y va en una factura separada.',
    );
    expect(
      text('period', {
        periodTiming: 'VENCIDO',
        prorationMethod: 'MES_30',
        firstPeriodMode: 'JUNTO_AL_SIGUIENTE',
      }),
    ).toBe(
      'Cobramos al final del periodo. Un primer periodo incompleto se calcula por mes comercial de 30 días y se une al siguiente.',
    );
  });

  it('vencimiento: por plazo, día fijo y sin corte programado', () => {
    expect(text('due')).toBe(
      'El cliente tiene 10 días para pagar; la fecha de corte queda 5 días después.',
    );
    expect(text('due', { paymentTermDays: 1, graceDays: 0 })).toBe(
      'El cliente tiene 1 día para pagar; la fecha de corte queda 1 día después.',
    );
    expect(text('due', { cutoffEnabled: false })).toBe(
      'El cliente tiene 10 días para pagar. No se guarda fecha de corte.',
    );
    expect(text('due', { cutoffMode: 'DIA_FIJO_CICLO' })).toBe(
      'El pago vence el día anterior al corte de cada ciclo.',
    );
    expect(text('due', { cutoffMode: 'DIA_FIJO_CICLO', cutoffEnabled: false })).toBe(
      'El pago vence el día anterior al corte de cada ciclo. No se guarda fecha de corte.',
    );
  });

  it('emisión: automática, manual y con 0 o 1 día de anticipación', () => {
    expect(text('issue')).toBe(
      'Las facturas mensuales se generan solas 5 días antes de que empiece el periodo, a las 06:00 y quedan en borrador. El saldo a favor se aplica solo. Numeración con prefijo FE.',
    );
    expect(text('issue', { generationLeadDays: 0, periodTiming: 'VENCIDO' })).toContain(
      'se generan solas el día en que empieza el siguiente, a las 06:00',
    );
    expect(text('issue', { generationLeadDays: 1 })).toContain('1 día antes de que empiece');
    expect(
      text('issue', {
        automaticGeneration: false,
        approvalMode: 'AUTOMATICA',
        autoApplyCredit: false,
      }),
    ).toBe(
      'Las facturas mensuales se generan a mano y se emiten sin revisión, salvo que falten datos del cliente. El saldo a favor no se aplica solo. Numeración con prefijo FE. La primera factura se crea al activar el contrato.',
    );
  });

  it('subraya solo lo cambiado', () => {
    const { container } = render(
      <LiveSentence parts={billingSentences({ ...BASE, graceDays: 8 }, BASE).due} />,
    );
    expect(Array.from(container.querySelectorAll('[data-changed]'), (n) => n.textContent)).toEqual([
      '8 días',
    ]);
  });

  it('compara el monto por valor', () => {
    const saved = { ...BASE, minimumUnpaidForCutoff: '0.00' };
    expect(changedFields(BASE, saved)).toEqual([]);
    expect(changedFields({ ...BASE, minimumUnpaidForCutoff: '0.5' }, saved)).toEqual([
      'minimumUnpaidForCutoff',
    ]);
  });

  it('efectos de periodos y de prefijo, literales', () => {
    expect(changeEffect(['graceDays'])).toBe(
      'Se aplicará a los periodos que se generen desde ahora. Los borradores y las facturas emitidas conservan sus condiciones, y los contratos con condiciones propias mantienen las suyas.',
    );
    expect(changeEffect(['documentPrefix'])).toBe(
      'El prefijo se usará en las próximas facturas que emitas, incluidos los borradores.',
    );
  });

  it('el efecto del proceso diario es su propia línea', () => {
    expect(changeEffect(['generationHour'])).toBe('Rige el proceso diario desde ahora.');
    expect(changeEffect(['graceDays', 'automaticGeneration']).split('\n')).toHaveLength(2);
  });
});
