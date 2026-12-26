import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { dataSourceOptions } from '@iwana/db';
import { getMetadataArgsStorage } from 'typeorm';

/**
 * Toda entidad de `@iwana/db` que usa la API debe estar registrada, en `dataSourceOptions` o con
 * `forFeature` en un módulo. Si no, la consulta responde 500 con EntityMetadataNotFoundError (caso
 * real: agendar una visita con sede, 2026-12-26). El worker tiene su prueba en `worker-entities`.
 */
const SRC = join(__dirname, '..');
const sources = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.ts') && !file.endsWith('.spec.ts'))
  .map((file) => readFileSync(join(SRC, file), 'utf8'));
const namesIn = (pattern: RegExp) =>
  new Set(
    sources.flatMap((source) =>
      [...source.matchAll(pattern)].flatMap((match) => match[1]!.match(/\w+/gu) ?? []),
    ),
  );
const nameOf = (target: unknown) => (typeof target === 'function' ? target.name : String(target));

describe('registro de entidades de la API', () => {
  it('no usa ninguna entidad de @iwana/db sin registrar', () => {
    const imported = namesIn(/import \{([^}]*)\} from '@iwana\/db'/gu);
    const registered = namesIn(/\.forFeature\(\[([^\]]*)\]/gu);
    for (const entity of Object.values(dataSourceOptions.entities ?? {})) {
      registered.add(nameOf(entity));
    }
    const used = getMetadataArgsStorage()
      .tables.map(({ target }) => nameOf(target))
      .filter((name) => imported.has(name));

    expect(used.length).toBeGreaterThan(50);
    expect(used.filter((name) => !registered.has(name))).toEqual([]);
  });
});
