/** Storage que nunca responde y solo termina al abortar; el tope de borrado baja a `ms`. */
export function createHangingStorage(ms = 100) {
  const realTimeout = AbortSignal.timeout.bind(AbortSignal);
  const timeout = jest.spyOn(AbortSignal, 'timeout').mockImplementation(() => realTimeout(ms));
  const hang = (_key: string, options?: { signal?: AbortSignal }) =>
    new Promise<never>((_resolve, reject) => {
      options?.signal?.addEventListener('abort', () => reject(new Error('petición abortada')));
    });
  return {
    storage: { deleteObject: jest.fn(hang), listObjects: jest.fn(hang) },
    hang,
    restore: () => timeout.mockRestore(),
  };
}
