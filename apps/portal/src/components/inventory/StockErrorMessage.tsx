import { STOCK_COMMITTED_NEXT_STEP_TEXT } from './inventory-labels';

/**
 * El backend explica el rechazo pero no el próximo paso. La guía solo sirve si hay material
 * reservado: con «0.00 comprometidos», despachar o cancelar salidas no libera nada.
 */
export function StockErrorMessage({ message }: { message: string }) {
  const committed =
    /comprometid|reservad/i.test(message) &&
    !/(?<![\d.])0(\.0+)? (comprometidos|reservados)/i.test(message);

  return (
    <>
      <p>{message}</p>
      {committed ? <p className="mt-1">{STOCK_COMMITTED_NEXT_STEP_TEXT}</p> : null}
    </>
  );
}
