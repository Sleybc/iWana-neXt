import { fireEvent, render, screen } from '@testing-library/react';
import { InventoryKpiFilters, InventoryListAnnouncement } from './InventoryKpiFilters';

type AnnouncementProps = React.ComponentProps<typeof InventoryListAnnouncement>;

const announcement = (props: Partial<AnnouncementProps>) => {
  const { container } = render(
    <InventoryListAnnouncement
      resource={{ singular: 'salida', plural: 'salidas' }}
      group={null}
      total={3}
      isLoading={false}
      isRefreshing={false}
      listFailed={false}
      summary={{ data: {}, failed: false }}
      {...props}
    />,
  );
  return container.querySelector('[aria-live="polite"]')!.textContent;
};

describe('InventoryListAnnouncement', () => {
  it.each<[string, Partial<AnnouncementProps>, string]>([
    ['carga inicial', { isLoading: true }, 'Cargando salidas…'],
    ['relectura', { isRefreshing: true, group: 'Aprobadas' }, 'Actualizando…'],
    ['sin grupo', {}, '3 salidas'],
    ['con grupo', { group: 'En preparación' }, 'En preparación: 3 salidas'],
    ['singular', { total: 1 }, '1 salida'],
    [
      'cifras nunca llegadas',
      { summary: { data: null, failed: true } },
      '3 salidas. No se pudieron cargar las cifras',
    ],
    [
      'cifras sin actualizar',
      { summary: { data: {}, failed: true } },
      '3 salidas. No se pudieron actualizar las cifras',
    ],
    ['listado caído', { listFailed: true, group: 'Aprobadas' }, ''],
    [
      'listado y cifras caídos',
      { listFailed: true, summary: { data: null, failed: true } },
      'No se pudieron cargar las cifras',
    ],
  ])('anuncia: %s', (_case, props, expected) => {
    expect(announcement(props)).toBe(expected);
  });
});

describe('InventoryKpiFilters', () => {
  it('tras «Volver a cargar» con éxito, el foco pasa a la tarjeta elegida', () => {
    const onRetry = jest.fn();
    const view = (failed: boolean) => (
      <InventoryKpiFilters
        label="Indicadores de salidas"
        hasData={!failed}
        failed={failed}
        onRetry={onRetry}
        cards={['Solicitadas', 'Aprobadas'].map((label) => ({
          key: label,
          label,
          line: 'Línea',
          value: failed ? null : 1,
          active: label === 'Aprobadas',
          onSelect: jest.fn(),
        }))}
      />
    );
    const { rerender } = render(view(true));

    fireEvent.click(screen.getByRole('button', { name: 'Volver a cargar' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    rerender(view(false));

    expect(screen.getByRole('button', { name: /Aprobadas/ })).toHaveFocus();
  });
});
