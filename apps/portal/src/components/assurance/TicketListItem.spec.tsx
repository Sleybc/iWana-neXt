import { fireEvent, render, screen, within } from '@testing-library/react';
import { SlaBreachStatus, TicketPriority, TicketStatus, TicketType } from '@iwana/shared';
import { TicketListItem, type TicketListItemTicket } from './TicketListItem';

const NOW = Date.parse('2026-11-17T12:00:00.000Z');

function item(overrides: Partial<TicketListItemTicket> = {}): TicketListItemTicket {
  return {
    id: 't-1',
    ticketNumber: 'TK-2026-0001',
    subject: 'Sin conexión en la sede',
    status: TicketStatus.OPEN,
    priority: TicketPriority.HIGH,
    type: TicketType.CUSTOMER_INCIDENT,
    slaBreachStatus: SlaBreachStatus.OK,
    createdAt: '2026-11-12T10:00:00.000Z',
    ...overrides,
  };
}

function renderItem(props: Partial<Parameters<typeof TicketListItem>[0]> = {}) {
  const onOpen = jest.fn();
  render(
    <ul>
      <TicketListItem
        ticket={item()}
        assigneeLabel="Numa Patrón"
        slaDeadline={null}
        now={NOW}
        onOpen={onOpen}
        {...props}
      />
    </ul>,
  );
  return { onOpen, row: screen.getByRole('button', { name: /^Abrir ticket/u }) };
}

describe('TicketListItem (spec §4, dictamen §5.4)', () => {
  it('conserva el botón de apertura y permite consultar detalles por separado', () => {
    const { row, onOpen } = renderItem({ ticket: item({ attachmentCount: 2 }) });
    expect(row).toHaveAccessibleName(
      'Abrir ticket TK-2026-0001: Sin conexión en la sede, Abierto, prioridad alta, con 2 adjuntos',
    );
    expect(within(row).queryAllByRole('button')).toHaveLength(0);
    const label = 'Consultar detalles de TK-2026-0001';
    fireEvent.click(screen.getByRole('button', { name: label }));
    expect(screen.getByRole('dialog', { name: label })).toHaveTextContent('Con 2 adjuntos');
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('pinta número, asunto, estado, prioridad, tipo, responsable y fecha de apertura', () => {
    const { row } = renderItem();
    expect(within(row).getByText('TK-2026-0001')).toBeInTheDocument();
    expect(within(row).getByText('Sin conexión en la sede')).toBeInTheDocument();
    expect(within(row).getByText('Abierto')).toBeInTheDocument();
    expect(within(row).getByText('Alta')).toBeInTheDocument();
    expect(within(row).getByText('Incidente de cliente')).toBeInTheDocument();
    expect(within(row).getByText('Numa Patrón')).toBeInTheDocument();
    expect(within(row).getByText(/^Abierto \d/)).toBeInTheDocument();
    expect(row).not.toHaveTextContent('Sin responsable');
  });

  it('plazo pendiente: «Vence …»; vencido: texto y nombre accesible, no solo color', () => {
    const { row } = renderItem({ slaDeadline: Date.parse('2026-11-18T14:00:00.000Z') });
    expect(within(row).getByText(/^Vence /)).toBeInTheDocument();
    expect(row).not.toHaveAccessibleName(/vencido/);
  });

  it('vencido hace dos horas se dice en la fila y en el nombre', () => {
    const { row } = renderItem({
      ticket: item({ slaBreachStatus: SlaBreachStatus.RESOLUTION_BREACHED }),
      slaDeadline: NOW - 2 * 60 * 60 * 1000,
    });
    expect(within(row).getByText('Vencido hace 2 h')).toBeInTheDocument();
    expect(row).toHaveAccessibleName(/, vencido$/);
  });

  it('el plazo pasado sin estado vencido no se dice vencido: manda slaBreachStatus (P3)', () => {
    const { row } = renderItem({ slaDeadline: NOW - 60 * 60 * 1000 });
    expect(row).not.toHaveAccessibleName(/vencido/);
    expect(within(row).queryByText(/^Vencido/)).not.toBeInTheDocument();
    expect(within(row).queryByText(/^Vence /)).not.toBeInTheDocument();
    expect(within(row).getByText(/^Plazo pasado el /)).toBeInTheDocument();
  });

  it('antecede el nombre del responsable con «Responsable» para lectores de pantalla', () => {
    const { row } = renderItem();
    expect(within(row).getByText('Responsable:')).toHaveClass('sr-only');
  });

  it('muestra el indicador de trabajo de campo con texto', () => {
    const { row } = renderItem({ fieldWork: { kind: 'visit', label: 'Visita solicitada' } });
    expect(within(row).getByText('Visita solicitada')).toBeInTheDocument();
  });

  it('clip de adjuntos solo con adjuntos', () => {
    const { row } = renderItem({ ticket: item({ attachmentCount: 3 }) });
    expect(within(row).getByTestId('ticket-attachment-clip')).toHaveTextContent('Con 3 adjuntos');
    expect(within(row).getByTestId('ticket-attachment-clip')).toHaveAttribute(
      'title',
      '3 adjuntos',
    );
  });

  it('no muestra la descripción y abre con el botón como origen del foco', () => {
    const { row, onOpen } = renderItem();
    fireEvent.click(row);
    expect(onOpen).toHaveBeenCalledWith(row);
  });
});

describe('TicketListItem · relato y comentarios (spec 2026-11-20 §3 F, CA-9, CA-10)', () => {
  it('sin descripción, el relato es el extracto del primer comentario visible', () => {
    const { row } = renderItem({
      ticket: item({ description: '  ', firstCommentExcerpt: 'Cliente reporta caída nocturna' }),
    });
    expect(within(row).getByText('Cliente reporta caída nocturna')).toHaveClass('line-clamp-1');
  });

  it('con descripción, manda la descripción', () => {
    const { row } = renderItem({
      ticket: item({ description: 'Relato propio', firstCommentExcerpt: 'Otro texto' }),
    });
    expect(within(row).getByText('Relato propio')).toBeInTheDocument();
    expect(row).not.toHaveTextContent('Otro texto');
  });

  it('el extracto es texto: no interpreta HTML', () => {
    const { row } = renderItem({
      ticket: item({ firstCommentExcerpt: '<img src=x onerror=alert(1)> hola' }),
    });
    expect(row.querySelector('img')).toBeNull();
    expect(row).toHaveTextContent('<img src=x onerror=alert(1)> hola');
  });

  it('muestra la cantidad de comentarios con texto accesible y la suma al nombre', () => {
    const { row } = renderItem({ ticket: item({ commentCount: 3 }) });
    expect(within(row).getByText('Con 3 comentarios')).toHaveClass('sr-only');
    expect(row).toHaveAccessibleName(expect.stringContaining('con 3 comentarios'));
  });

  it('sin comentarios no muestra el contador', () => {
    const { row } = renderItem({ ticket: item({ commentCount: 0 }) });
    expect(row).not.toHaveTextContent(/comentario/);
  });

  it('fila densa: el plazo también está en la descripción accesible', () => {
    const { row } = renderItem({
      dense: true,
      slaDeadline: Date.parse('2026-11-18T14:00:00.000Z'),
    });
    const visible = within(row).getByText(/^Vence /);
    expect(row).toHaveAccessibleDescription(expect.stringContaining(visible.textContent as string));
  });

  describe('CUN de la PQR (spec MOD10 2026-11-29 §3.1.7)', () => {
    const pqr = { type: TicketType.PQR, pqrCun: '0042260000000007' };

    it('muestra el CUN junto al número y lo dice en el nombre accesible', () => {
      const { row } = renderItem({ ticket: item(pqr) });
      expect(within(row).getByText('CUN 0042260000000007')).toBeVisible();
      expect(row).toHaveAccessibleName(expect.stringContaining('CUN 0042260000000007'));
    });

    it('en la vista dividida también se ve', () => {
      const { row } = renderItem({ ticket: item(pqr), dense: true });
      expect(within(row).getByText('CUN 0042260000000007')).toBeVisible();
    });

    it('sin CUN no pinta nada', () => {
      const { row } = renderItem({ ticket: item({ type: TicketType.PQR, pqrCun: null }) });
      expect(row).not.toHaveTextContent('CUN');
    });
  });
});

describe('TicketListItem · vista dividida (CA-17)', () => {
  const ticket = item({ description: 'Relato del cliente' });

  it('con plazo, la tercera línea es el plazo y el relato queda en el «i»', () => {
    const { row } = renderItem({ ticket, dense: true, slaDeadline: NOW + 3_600_000 });
    expect(within(row).getByText('Sin conexión en la sede')).toBeInTheDocument();
    expect(within(row).getByText(/^Vence /)).toBeInTheDocument();
    expect(row).not.toHaveTextContent('Relato del cliente');
    fireEvent.click(screen.getByRole('button', { name: /^Consultar detalles/ }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Relato del cliente');
  });

  it('sin plazo, la tercera línea es el relato', () => {
    const { row } = renderItem({ ticket, dense: true });
    expect(within(row).getByText('Relato del cliente')).toBeInTheDocument();
  });

  it('el CUN entero se lee en el «i» y en la descripción accesible', () => {
    const cun = '0042260000000007';
    const { row } = renderItem({ ticket: item({ pqrCun: cun }), dense: true });
    expect(row).toHaveAccessibleDescription(expect.stringContaining(`CUN ${cun}`));
    fireEvent.click(screen.getByRole('button', { name: /^Consultar detalles/ }));
    expect(screen.getByRole('dialog')).toHaveTextContent(`CUN ${cun}`);
  });
});
