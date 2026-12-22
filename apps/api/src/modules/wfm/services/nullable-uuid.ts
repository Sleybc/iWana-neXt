/** Uuid opcional en forma comparable: `undefined` y `null` son «sin valor», sin distinguir mayúsculas. */
export const nullableUuid = (value: string | null | undefined): string | null =>
  value === undefined || value === null ? null : value.toLowerCase();
