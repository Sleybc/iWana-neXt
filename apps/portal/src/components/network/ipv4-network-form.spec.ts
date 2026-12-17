import {
  countAssignable,
  deriveAssignableCidr,
  ipToNumber,
  splitExcludedIps,
} from './ipv4-network-form';

describe('ipv4-network-form', () => {
  it.each([
    ['192.0.2.254/24', '192.0.2.0/24'],
    ['198.51.100.20/24', '198.51.100.0/24'],
    ['203.0.113.77/26', '203.0.113.64/26'],
    ['192.0.2.9/16', '192.0.0.0/16'],
  ])('deriva el bloque de %s', (address, cidr) => {
    expect(deriveAssignableCidr(address)).toBe(cidr);
  });

  it.each(['192.0.2.7/32', '192.0.2.7/31', '192.0.2.7/15', '192.0.2.7', 'no-es-ip/24'])(
    'no deriva bloque de %s',
    (address) => {
      expect(deriveAssignableCidr(address)).toBeNull();
    },
  );

  it('cuenta las direcciones asignables con ambos extremos', () => {
    expect(countAssignable('192.0.2.10', '192.0.2.200')).toBe(191);
    expect(countAssignable('192.0.2.200', '192.0.2.10')).toBeNull();
    expect(countAssignable('', '192.0.2.10')).toBeNull();
  });

  it('separa y recorta las IP excluidas', () => {
    expect(splitExcludedIps(' 192.0.2.20 , ,192.0.2.21')).toEqual(['192.0.2.20', '192.0.2.21']);
    expect(splitExcludedIps('  ')).toBeUndefined();
  });

  it('rechaza octetos fuera de rango', () => {
    expect(ipToNumber('192.0.2.256')).toBeNull();
    expect(ipToNumber('192.0.2')).toBeNull();
  });
});
