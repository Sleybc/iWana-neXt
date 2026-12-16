import { CustomerSegment } from '../customer-segment.enum';
import { PersonType } from '../person-type.enum';
import { ServiceUsage } from './service-usage.enum';
import { deriveSubscriberServiceUsage, isStratumRequired } from './stratum-requirement';

describe('uso del servicio y estrato obligatorio (ADR-093 D1-D2)', () => {
  it.each([
    [PersonType.NATURAL, CustomerSegment.RESIDENTIAL, ServiceUsage.RESIDENTIAL, true],
    [PersonType.NATURAL, CustomerSegment.SOHO, ServiceUsage.NON_RESIDENTIAL, false],
    [PersonType.NATURAL, CustomerSegment.GOVERNMENT, ServiceUsage.NON_RESIDENTIAL, false],
    [PersonType.JURIDICA, CustomerSegment.RESIDENTIAL, ServiceUsage.NON_RESIDENTIAL, false],
    [PersonType.JURIDICA, CustomerSegment.CORPORATE, ServiceUsage.NON_RESIDENTIAL, false],
    // Segmento ausente en persona natural: falla cerrado, se exige el estrato.
    [PersonType.NATURAL, null, ServiceUsage.RESIDENTIAL, true],
    [PersonType.NATURAL, undefined, ServiceUsage.RESIDENTIAL, true],
    [PersonType.NATURAL, '', ServiceUsage.RESIDENTIAL, true],
  ])('%s + %s → %s (estrato obligatorio: %s)', (personType, segment, usage, required) => {
    expect(deriveSubscriberServiceUsage(personType, segment)).toBe(usage);
    expect(isStratumRequired(personType, segment)).toBe(required);
  });
});
