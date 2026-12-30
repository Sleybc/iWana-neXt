import { fireEvent, render, screen } from '@testing-library/react';
import { PendingPanel } from './PendingPanel';
import type { PendingRow } from './expediente-overview';
import type { Authorizations } from './useExpedienteAuthorizations';

const authorizations = (state: Authorizations['state'] = 'ready'): Authorizations => ({
  state,
  items: [],
  consents: [],
  subscriberAuthorizations: [],
  reload: jest.fn(),
});

const sectionRow = (index: number): PendingRow => ({
  key: `row-${index}`,
  level: 'complete',
  text: `Sección ${index}: falta dato`,
  target: { kind: 'section', section: 'contact', name: `Sección ${index}` },
  order: index,
  fields: [],
});

const handlers = { onOpenSection: jest.fn(), onOpenAuthorizations: jest.fn() };

function renderPanel(props: Partial<React.ComponentProps<typeof PendingPanel>> = {}) {
  return render(
    <PendingPanel
      rows={[]}
      authorizations={authorizations()}
      canManage
      canOpenSubscriber
      {...handlers}
      {...props}
    />,
  );
}

describe('PendingPanel', () => {
  beforeEach(() => jest.clearAllMocks());

  it('cada fila tiene un nombre único que abre su destino', () => {
    renderPanel({
      rows: [
        sectionRow(1),
        {
          key: 'authorization',
          level: 'blocks',
          text: 'Autorizaciones: falta tratamiento de datos',
          target: { kind: 'authorizations', name: 'tratamiento de datos' },
          order: -1,
          fields: [],
        },
      ],
    });

    fireEvent.click(screen.getByRole('button', { name: 'Completar Sección 1' }));
    expect(handlers.onOpenSection).toHaveBeenCalledWith('contact');
    fireEvent.click(screen.getByRole('button', { name: 'Revisar tratamiento de datos' }));
    expect(handlers.onOpenAuthorizations).toHaveBeenCalled();
    expect(screen.getByText('Bloquea avanzar')).toBeInTheDocument();
  });

  it('sin crm.expedientes.manage la acción es «Ver»', () => {
    renderPanel({ rows: [sectionRow(1)], canManage: false });
    expect(screen.getByRole('button', { name: 'Ver Sección 1' })).toBeInTheDocument();
  });

  it('muestra cinco filas y pliega el resto', () => {
    renderPanel({ rows: [1, 2, 3, 4, 5, 6, 7].map(sectionRow) });
    expect(screen.getByText('Ver 2 pendientes más')).toBeInTheDocument();
    expect(screen.getByText('Sección 7: falta dato').closest('details')).not.toBeNull();
    expect(screen.getByText('Sección 5: falta dato').closest('details')).toBeNull();
  });

  it('con un solo pendiente oculto lo dice en singular', () => {
    renderPanel({ rows: [1, 2, 3, 4, 5, 6].map(sectionRow) });
    expect(screen.getByText('Ver 1 pendiente más')).toBeInTheDocument();
  });

  it.each([
    [true, 'Revisar Viabilidad técnica'],
    [false, 'Ver Viabilidad técnica'],
  ])('una fila que se revisa (gestiona=%s) se llama «%s»', (canManage, name) => {
    renderPanel({
      canManage,
      rows: [
        {
          ...sectionRow(1),
          review: true,
          target: { kind: 'section', section: 'technical_feasibility', name: 'Viabilidad técnica' },
        },
      ],
    });
    expect(screen.getByRole('button', { name })).toBeInTheDocument();
  });

  it('las filas del suscriptor sin acceso van como texto, con la petición al pie', () => {
    renderPanel({
      canOpenSubscriber: false,
      rows: [
        {
          key: 'subscriber:CONTACT',
          level: 'activation',
          text: 'Teléfono o correo de contacto — ficha del suscriptor, pestaña Datos',
          target: { kind: 'none' },
          order: 8,
          fields: [],
        },
      ],
    });
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(
      screen.getByText('Pide a quien administra suscriptores que los complete.'),
    ).toBeInTheDocument();
  });

  it.each(['ready', 'restricted'] as const)('vacío con autorizaciones %s', (state) => {
    renderPanel({ authorizations: authorizations(state) });
    expect(screen.getByText('No hay datos pendientes.')).toBeInTheDocument();
  });

  it('mientras carga no afirma que no haya pendientes', () => {
    renderPanel({ authorizations: authorizations('loading') });
    expect(screen.queryByText('No hay datos pendientes.')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Consultando autorizaciones…');
  });

  it('con error permite reintentar', () => {
    const failed = authorizations('error');
    renderPanel({ authorizations: failed });
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(failed.reload).toHaveBeenCalled();
    expect(screen.queryByText('No hay datos pendientes.')).not.toBeInTheDocument();
  });
});
