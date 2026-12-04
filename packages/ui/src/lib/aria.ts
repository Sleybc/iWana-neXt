/**
 * Mezcla ids de descripción internos de un control con los que pasa el consumidor por
 * `aria-describedby`: el id interno nunca se pierde y los repetidos se deduplican en orden.
 */
export function mergeAriaDescribedBy(...parts: Array<string | undefined>): string | undefined {
  const ids = parts
    .flatMap((part) => (part ?? '').split(/\s+/))
    .filter((value, index, all) => value !== '' && all.indexOf(value) === index);

  return ids.length > 0 ? ids.join(' ') : undefined;
}
