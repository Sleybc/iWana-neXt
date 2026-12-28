// Extiende los matchers de Jest con los de @testing-library/jest-dom
import '@testing-library/jest-dom';

// jsdom no implementa AbortSignal.timeout (disponible en Node 17.3+/browsers
// modernos). El cliente central lo usa como timeout duro de fetch (ADR-081,
// C-2); sin el polyfill la suite unitaria de la consola falla en el entorno jsdom.
if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout !== 'function') {
  (AbortSignal as unknown as { timeout: (ms: number) => AbortSignal }).timeout = (ms: number) => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(new DOMException('Timeout', 'TimeoutError'));
    }, ms);
    controller.signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
    return controller.signal;
  };
}
