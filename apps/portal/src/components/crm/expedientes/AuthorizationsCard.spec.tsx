import { fireEvent, render, screen, within } from '@testing-library/react';
import { AuthorizationsCard } from './AuthorizationsCard';
import { SectionStatusBadge } from './SectionStatusBadge';
import type { PendingRow } from './expediente-overview';
import type { AuthorizationItem, Authorizations } from './useExpedienteAuthorizations';

const item = (
  purpose: AuthorizationItem['purpose'],
  label: string,
  status: AuthorizationItem['status'],
): AuthorizationItem => ({ purpose, label, status, statusLabel: 'Sin registrar' });

function authorizations(overrides: Partial<Authorizations> = {}): Authorizations {
  return {
    state: 'ready',
    items: [
      item('DATA_TREATMENT', 'Tratamiento de datos', 'missing'),
      item('COMMERCIAL_CONTACT', 'Contacto comercial', 'missing'),
    ],
    consents: [],
    subscriberAuthorizations: [],
    reload: jest.fn(),
    ...overrides,
  } as Authorizations;
}

const row = (purpose: string, level: PendingRow['level']): PendingRow => ({
  key: `authorization:${purpose}`,
  level,
  text: purpose,
  order: -1,
  fields: [],
  target: { kind: 'authorizations', name: 'Autorizaciones' },
});

const rows = [row('DATA_TREATMENT', 'blocks'), row('COMMERCIAL_CONTACT', 'recommended')];

describe('AuthorizationsCard', () => {
  it('CA-07: sin autorización de datos avisa que bloquea avanzar y ofrece registrarla', () => {
    const onOpen = jest.fn();
    render(
      <AuthorizationsCard
        authorizations={authorizations()}
        pendingRows={rows}
        showStatus
        canRegister
        onOpen={onOpen}
      />,
    );

    expect(screen.getByText('Bloquea avanzar')).toBeInTheDocument();
    expect(screen.getByText('Necesaria para avanzar')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Registrar tratamiento de datos' }));
    expect(onOpen).toHaveBeenCalled();
  });

  it('CA-07: con la autorización vigente la tarjeta queda completa', () => {
    render(
      <AuthorizationsCard
        authorizations={authorizations({
          items: [item('DATA_TREATMENT', 'Tratamiento de datos', 'valid')],
        })}
        pendingRows={[]}
        showStatus
        canRegister
        onOpen={jest.fn()}
      />,
    );

    expect(screen.getByText('Completa')).toBeInTheDocument();
    const list = within(screen.getByRole('list', { name: 'Autorizaciones por finalidad' }));
    expect(list.getByText('Vigente')).toBeInTheDocument();
    expect(list.getByRole('button', { name: 'Ver tratamiento de datos' })).toBeInTheDocument();
  });

  it.each(['blocks', 'recommended'] as const)(
    'si la API declara que falta el tratamiento (%s), no dice «Vigente» ni «Completa»',
    (level) => {
      render(
        <AuthorizationsCard
          authorizations={authorizations({
            items: [item('DATA_TREATMENT', 'Tratamiento de datos', 'valid')],
          })}
          pendingRows={[
            {
              key: `${level}:legalCompliance`,
              level,
              text: 'Autorizaciones: falta autorización de tratamiento de datos',
              order: 5,
              fields: ['dataTreatment'],
              target: { kind: 'section', section: 'authorizations', name: 'Autorizaciones' },
            },
          ]}
          showStatus
          canRegister
          onOpen={jest.fn()}
        />,
      );

      expect(screen.queryByText('Completa')).toBeNull();
      expect(screen.queryByText('Vigente')).toBeNull();
      expect(
        screen.getByRole('button', { name: 'Registrar tratamiento de datos' }),
      ).toBeInTheDocument();
    },
  );

  it('con una fila obligatoria pendiente que no frena tampoco queda «Completa»', () => {
    render(
      <AuthorizationsCard
        authorizations={authorizations({
          items: [item('CONTRACTUAL', 'Tratamiento contractual', 'missing')],
        })}
        pendingRows={[row('CONTRACTUAL', 'complete')]}
        showStatus
        canRegister={false}
        onOpen={jest.fn()}
      />,
    );

    expect(screen.queryByText('Completa')).toBeNull();
    expect(screen.getByText('Falta 1')).toBeInTheDocument();
  });

  it('CA-10: sin permiso de registro solo ofrece «Ver»', () => {
    render(
      <AuthorizationsCard
        authorizations={authorizations()}
        pendingRows={rows}
        showStatus
        canRegister={false}
        onOpen={jest.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: /^Registrar/ })).toBeNull();
    expect(screen.getAllByRole('button', { name: /^Ver/ })).toHaveLength(2);
  });

  it.each([
    ['restricted', 'Tu perfil no permite consultarlas.'],
    ['loading', 'Consultando autorizaciones…'],
    ['error', 'No pudimos consultarlas.'],
  ] as const)('estado %s', (state, text) => {
    const reload = jest.fn();
    render(
      <AuthorizationsCard
        authorizations={authorizations({ state, items: [], reload })}
        pendingRows={[]}
        showStatus
        canRegister
        onOpen={jest.fn()}
      />,
    );

    expect(screen.getByText(text)).toBeInTheDocument();
    if (state === 'error') {
      fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
      expect(reload).toHaveBeenCalled();
    }
  });
});

describe('SectionStatusBadge', () => {
  it.each([
    [[row('a', 'activation'), row('b', 'blocks')], 3, 'Bloquea avanzar'],
    [[row('a', 'activation')], 0, 'Frena la activación'],
    [[row('a', 'complete')], 1, 'Falta 1'],
    [[], 2, 'Faltan 2'],
    [[], 0, 'Completa'],
  ])('con esas filas y %#: %s', (badgeRows, count, text) => {
    render(<SectionStatusBadge rows={badgeRows} missing={count} />);

    expect(screen.getByText(text)).toBeInTheDocument();
  });
});
