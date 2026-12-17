/**
 * Tras guardar, la guardia de salida (`useLeaveGuard`) retira su entrada de historial de forma
 * asíncrona (`history.go(-1)`). Se navega al terminar para que «atrás» desde el destino no caiga en
 * una copia del formulario ya guardado; quien llama usa `replace` por la misma razón.
 */
export function leaveAfterSave(go: () => void): void {
  let done = false;
  const run = () => {
    if (done) return;
    done = true;
    go();
  };
  const onSentinel =
    (window.history.state as Record<string, unknown> | null)?.__iwanaLeaveGuard === true;
  if (!onSentinel) {
    run();
    return;
  }
  window.addEventListener('popstate', run, { once: true });
  window.setTimeout(run, 800);
}
