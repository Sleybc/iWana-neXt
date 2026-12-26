import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';
import { PurchaseCreateModeHeader } from './PurchaseCreateModeHeader';
import { PurchaseRequestsToolbar } from './PurchaseRequestsToolbar';
import { useReturnFocusOnInbox } from './use-create-mode-focus';

function Harness() {
  const [creating, setCreating] = useState(false);
  const openerRef = useRef<HTMLButtonElement>(null);
  const returnFocusTo = useReturnFocusOnInbox(!creating);

  return creating ? (
    <PurchaseCreateModeHeader
      draftLineCount={0}
      onBack={() => {
        returnFocusTo(openerRef);
        setCreating(false);
      }}
    />
  ) : (
    <PurchaseRequestsToolbar
      filters={{}}
      resultCount={0}
      totalCount={0}
      onFiltersChange={jest.fn()}
      onRefresh={jest.fn()}
      onClearFilters={jest.fn()}
      onOpenComposer={() => setCreating(true)}
      composerButtonRef={openerRef}
    />
  );
}

describe('foco del modo de creación', () => {
  it('muestra la cabecera bajo el submenú, enfoca el título y devuelve el foco al volver', async () => {
    const user = userEvent.setup();
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = jest.fn(function (this: Element) {
      scrolled.push(this);
    });
    render(<Harness />);

    await user.click(screen.getByRole('button', { name: 'Nueva solicitud' }));

    const title = screen.getByRole('heading', { name: 'Nueva solicitud de compra' });
    await waitFor(() => expect(title).toHaveFocus());
    expect(scrolled[0]).toHaveClass('scroll-mt-24');
    expect(scrolled[0]).toContainElement(title);

    await user.click(screen.getByRole('button', { name: 'Volver al listado' }));

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Nueva solicitud' })).toHaveFocus(),
    );
  });
});
