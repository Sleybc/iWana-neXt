/**
 * Sesión compartida entre pestañas de la consola: la cookie es una sola, así que cuando otra persona
 * entra o la sesión se acaba, lo que hay en pantalla se descarta sin preguntar.
 */

/** Propio de la consola: no se cruza con el del portal. El mensaje solo lleva el id o `null`. */
const CHANNEL_NAME = 'iwana-console-auth';

let forcedReload = false;
let channel: BroadcastChannel | null = null;

// Se registra al cargar el módulo, antes que cualquier formulario: en `window` los escuchas de
// `beforeunload` corren por orden de registro (Chromium, aun en captura), así que solo el primero
// puede impedir que las guardias de cambios sin guardar pregunten.
if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', (event) => {
    if (forcedReload) event.stopImmediatePropagation();
  });
  // Restaurada desde la caché de página («atrás»), seguiría oculta y con los datos viejos.
  window.addEventListener('pageshow', (event) => {
    if (forcedReload && event.persisted) window.location.reload();
  });
}

/** Carga completa sin preguntar por cambios sin guardar, con la pantalla ya oculta. */
export function reloadConsoleAt(url: string): void {
  forcedReload = true;
  document.documentElement.style.visibility = 'hidden';
  window.location.replace(url);
}

function getChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  channel ??= new BroadcastChannel(CHANNEL_NAME);
  return channel;
}

/** Avisa al resto de pestañas de quién es la sesión (`null`: cerrada o sin identificar). */
export function broadcastSessionIdentity(userId: string | null): void {
  getChannel()?.postMessage(userId);
}

/** Escucha los avisos de otras pestañas; devuelve cómo dejar de escuchar. */
export function subscribeSessionIdentity(listener: (userId: string | null) => void): () => void {
  const current = getChannel();
  const onMessage = (event: MessageEvent<string | null>) => listener(event.data);
  current?.addEventListener('message', onMessage);
  return () => current?.removeEventListener('message', onMessage);
}
