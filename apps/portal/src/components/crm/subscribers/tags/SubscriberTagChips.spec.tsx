/**
 * Chips de etiquetas (ADR-110 D8, plan transversal importación UISP, bloque T).
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { ApiError } from '@/lib/api-client';
import { SubscriberTagChips } from './SubscriberTagChips';
import { subscriberTagErrorMessage } from './subscriber-tag-ui';

function chip(n: number, color = '#2563EB') {
  return { id: `00000000-0000-4000-8000-00000000000${n}`, name: `Etiqueta ${n}`, color };
}

describe('SubscriberTagChips', () => {
  it('sin etiquetas no pinta nada', () => {
    const { container } = render(<SubscriberTagChips tags={[]} />);
    expect(container).toBeEmptyDOMElement();
    const { container: undefinedTags } = render(<SubscriberTagChips tags={undefined} />);
    expect(undefinedTags).toBeEmptyDOMElement();
  });

  it('pinta cada chip con su color y texto contrastado', () => {
    render(<SubscriberTagChips tags={[chip(1, '#000000'), chip(2, '#FFFF00')]} />);
    const list = screen.getByRole('list', { name: 'Etiquetas' });
    const dark = within(list).getByText('Etiqueta 1').parentElement as HTMLElement;
    const light = within(list).getByText('Etiqueta 2').parentElement as HTMLElement;
    expect(dark).toHaveStyle({ backgroundColor: '#000000' });
    expect(dark).toHaveClass('text-white');
    expect(light).toHaveStyle({ backgroundColor: '#FFFF00' });
    expect(light).toHaveClass('text-black');
    expect(screen.queryByText(/^\+/)).not.toBeInTheDocument();
  });

  it('cada chip encoge dentro de su elemento para no montarse sobre el siguiente', () => {
    render(<SubscriberTagChips tags={[chip(1)]} />);
    expect(screen.getByText('Etiqueta 1').parentElement).toHaveClass('max-w-[min(10rem,100%)]');
  });

  it('muestra 3 y resume el resto con «+N» accesible', () => {
    render(<SubscriberTagChips tags={[1, 2, 3, 4, 5].map((n) => chip(n))} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(4);
    expect(screen.queryByText('Etiqueta 4')).not.toBeInTheDocument();
    const label = 'Consultar 2 etiquetas ocultas';
    const more = screen.getByRole('button', { name: label });
    expect(more).toHaveTextContent('+2');
    fireEvent.click(more);
    const notice = screen.getByRole('dialog', { name: label });
    expect(
      within(notice)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Etiqueta 4', 'Etiqueta 5']);
  });
});

describe('subscriberTagErrorMessage', () => {
  it.each([
    ['SUBSCRIBER_TAG_NAME_TAKEN', 409, /Ya existe una etiqueta con ese nombre/],
    ['SUBSCRIBER_TAG_CATALOG_FULL', 409, /máximo de etiquetas/],
    ['SUBSCRIBER_TAG_NOT_FOUND', 404, /ya no existe/],
    ['PRIVACY_TITULAR_ANONYMIZED', 409, /anonimizados/],
    ['PRIVACY_DATA_BLOCKED', 409, /bloqueados/],
    ['FORBIDDEN', 403, /No tienes acceso para cambiar etiquetas/],
  ])('traduce %s', (code, status, expected) => {
    expect(subscriberTagErrorMessage(new ApiError(status, code, 'x'))).toMatch(expected);
  });

  it('un error desconocido da el mensaje genérico', () => {
    expect(subscriberTagErrorMessage(new Error('red'))).toBe(
      'No pudimos guardar el cambio. Reintenta en unos minutos.',
    );
  });
});
