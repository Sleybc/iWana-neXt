import { clearSettingsCache, invalidateSettingsSource, readSettingsCache } from './settings-cache';

describe('settings-cache', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    clearSettingsCache();
  });
  afterEach(() => jest.useRealTimers());

  const read = (owner: string, load: () => Promise<number>) =>
    readSettingsCache(owner, 'tags', load);

  it('no repite la petición dentro de 60 s y sí después', async () => {
    const load = jest.fn().mockResolvedValue(1);

    await read('empresa:persona', load);
    jest.advanceTimersByTime(59_999);
    await read('empresa:persona', load);
    expect(load).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(1);
    await read('empresa:persona', load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it.each(['otra-empresa:persona', 'empresa:otra-persona'])(
    'no sirve a %s lo leído por otra sesión',
    async (owner) => {
      await read('empresa:persona', jest.fn().mockResolvedValue(1));

      await expect(read(owner, jest.fn().mockResolvedValue(2))).resolves.toBe(2);
    },
  );

  it('invalidar una sección vuelve a pedirla, junto con los pendientes, y no las demás', async () => {
    const tags = jest.fn().mockResolvedValue(1);
    const priority = jest.fn().mockResolvedValue(2);
    const taxes = jest.fn().mockResolvedValue(3);
    const readAll = async () => {
      await read('a', tags);
      await readSettingsCache('a', 'priority', priority);
      await readSettingsCache('a', 'taxes', taxes);
    };

    await readAll();
    invalidateSettingsSource('tags');
    await readAll();

    expect(tags).toHaveBeenCalledTimes(2);
    expect(priority).toHaveBeenCalledTimes(2);
    expect(taxes).toHaveBeenCalledTimes(1);
  });

  it('vaciar la caché olvida lo leído', async () => {
    const load = jest.fn().mockResolvedValue(1);

    await read('a', load);
    clearSettingsCache();
    await read('a', load);

    expect(load).toHaveBeenCalledTimes(2);
  });

  it('un fallo no se guarda', async () => {
    const load = jest.fn().mockRejectedValueOnce(new Error('caído')).mockResolvedValueOnce(4);

    await expect(read('a', load)).rejects.toThrow('caído');
    await expect(read('a', load)).resolves.toBe(4);
  });
});
