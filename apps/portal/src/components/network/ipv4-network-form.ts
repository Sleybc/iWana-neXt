import { Ipv4AddressWithPrefixSchema } from '@iwana/shared';

/** Lógica pura del alta y la edición de una red IPv4 (sin estado ni red). */

export function splitExcludedIps(value: string): string[] | undefined {
  const addresses = value
    .split(',')
    .map((address) => address.trim())
    .filter((address) => address.length > 0);
  return addresses.length > 0 ? addresses : undefined;
}

export function ipToNumber(value: string): number | null {
  const parts = value.split('.');
  if (parts.length !== 4) return null;
  let result = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/u.test(part)) return null;
    const octet = Number(part);
    if (octet < 0 || octet > 255) return null;
    result = (result << 8) | octet;
  }
  return result >>> 0;
}

function numberToIp(value: number): string {
  return [24, 16, 8, 0].map((shift) => (value >>> shift) & 255).join('.');
}

/** Bloque `/16` a `/30` que contiene la IP con prefijo; `null` si no define un rango para servicios. */
export function deriveAssignableCidr(addressWithPrefix: string): string | null {
  const parsed = Ipv4AddressWithPrefixSchema.safeParse(addressWithPrefix);
  if (!parsed.success) return null;
  const [host, prefixRaw] = parsed.data.split('/');
  const prefix = Number(prefixRaw);
  if (!host || prefix < 16 || prefix > 30) return null;
  const hostNumber = ipToNumber(host);
  if (hostNumber === null) return null;
  const mask = (0xffffffff << (32 - prefix)) >>> 0;
  return `${numberToIp(hostNumber & mask)}/${prefix}`;
}

/** Direcciones del rango asignable (ambos extremos incluidos); `null` si falta uno o está invertido. */
export function countAssignable(from: string, to: string): number | null {
  const start = ipToNumber(from.trim());
  const end = ipToNumber(to.trim());
  return start !== null && end !== null && end >= start ? end - start + 1 : null;
}
