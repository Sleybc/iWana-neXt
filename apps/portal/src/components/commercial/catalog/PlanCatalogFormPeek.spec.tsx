import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useForm } from 'react-hook-form';
import { InstallationRule, NetworkType, VatTreatment } from '@iwana/shared';
import { PlanCatalogFormPeek } from './PlanCatalogFormPeek';
import type { PlanFormValues } from './plan-catalog-helpers';
import type { PlanCatalogItem } from '@/lib/api-client';

const api = { getPriceHistory: jest.fn() };
jest.mock('@/lib/api-client', () => ({
  commercialApi: { getPriceHistory: (...args: unknown[]) => api.getPriceHistory(...args) },
}));

const existingPlan = {
  id: 'plan-1',
  name: 'Hogar 300',
  technology: 'GPON',
  vatConcept: null,
  networkType: NetworkType.FIXED,
  installationRule: InstallationRule.ON_DEMAND,
  downloadSpeedMbps: 300,
  uploadSpeedMbps: 300,
  basePrice: 89900,
  installationFee: 0,
  currentPrice: '89900',
  isActive: true,
  activeContractsCount: 12,
  createdAt: '2026-05-01T10:00:00.000Z',
  updatedAt: '2026-05-02T11:00:00.000Z',
} as PlanCatalogItem;

/**
 * Spec de regresión de la modalidad de velocidad con radios nativos.
 * El peek recibe muchas props; se monta con react-hook-form real y se dejan
 * como noop los handlers que no participan del flujo bajo prueba. No se aserta
 * contra vocabulario de secciones distintas al radiogroup (otro agente puede
 * estar ajustando textos del formulario en paralelo).
 */

const baseFormValues: PlanFormValues = {
  name: 'Hogar 300',
  technology: 'GPON',
  vatConcept: '',
  networkType: NetworkType.FIXED,
  speedMode: 'SYMMETRIC',
  downloadSpeedMbps: 300,
  uploadSpeedMbps: 300,
  basePrice: 89900,
  installationEnabled: false,
  installationFee: 0,
  installationRule: InstallationRule.ON_DEMAND,
  installationVat: { treatment: VatTreatment.STANDARD, legalBasis: '' },
};

function RenderFormPeek({
  speedMode = 'SYMMETRIC',
  technologyInUse = false,
  onClose = () => undefined,
  editingPlan = null,
  canEdit = true,
  canEditPrice = true,
  canReadPrices = false,
}: {
  speedMode?: PlanFormValues['speedMode'];
  technologyInUse?: boolean;
  onClose?: () => void;
  editingPlan?: PlanCatalogItem | null;
  canEdit?: boolean;
  canEditPrice?: boolean;
  canReadPrices?: boolean;
}) {
  const { control, register, handleSubmit, setValue, formState } = useForm<PlanFormValues>({
    defaultValues: { ...baseFormValues, speedMode },
  });
  const noop = () => undefined;

  return (
    <PlanCatalogFormPeek
      open
      onClose={onClose}
      canEdit={canEdit}
      canEditPrice={canEditPrice}
      canReadPrices={canReadPrices}
      timeZone={null}
      editingPlan={editingPlan}
      serverMessage={null}
      isDirty={false}
      onToggleActive={noop}
      statusBusy={false}
      statusButtonRef={{ current: null }}
      onChangePrice={noop}
      priceRefreshKey={0}
      control={control}
      register={register}
      handleSubmit={handleSubmit}
      setValue={setValue}
      onSubmit={async () => undefined}
      errors={formState.errors}
      isSubmitting={false}
      speedMode={speedMode}
      installationEnabled={false}
      selectTechnologyOptions={['GPON']}
      effectiveTechnologyOptions={['GPON']}
      technologiesInActivePlans={new Set(technologyInUse ? ['gpon'] : [])}
      technologyDraft=""
      setTechnologyDraft={noop}
      editingTechnologyOriginal={null}
      setEditingTechnologyOriginal={noop}
      editingTechnologyDraft=""
      setEditingTechnologyDraft={noop}
      onAddTechnology={noop}
      onStartEditTechnology={noop}
      onSaveEditedTechnology={noop}
      onDeleteTechnology={noop}
    />
  );
}

describe('PlanCatalogFormPeek — Modalidad de velocidad', () => {
  it('expone un grupo nativo controlado con la opción seleccionada', () => {
    render(<RenderFormPeek />);

    expect(screen.getByRole('group', { name: 'Modalidad de velocidad' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Simétrica' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Asimétrica' })).not.toBeChecked();
  });

  it('usa el cambio por teclado nativo sin añadir roles ARIA al grupo', async () => {
    const user = userEvent.setup();
    const { container } = render(<RenderFormPeek />);
    const simetrica = screen.getByRole('radio', { name: 'Simétrica' });
    simetrica.focus();
    await user.keyboard('{ArrowRight}');

    const asimetrica = screen.getByRole('radio', { name: 'Asimétrica' });
    expect(asimetrica).toBeChecked();
    expect(asimetrica).toHaveFocus();
    expect(container.querySelector('[role="radiogroup"]')).toBeNull();
    expect(container.querySelector('[role="radio"]')).toBeNull();
  });

  it('actualiza la selección al hacer clic', async () => {
    const user = userEvent.setup();
    render(<RenderFormPeek />);

    await user.click(screen.getByRole('radio', { name: 'Asimétrica' }));

    expect(screen.getByRole('radio', { name: 'Asimétrica' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Simétrica' })).not.toBeChecked();
  });
});

it('permite consultar con teclado el motivo de bloqueo dentro del panel', async () => {
  const user = userEvent.setup();
  const onClose = jest.fn();
  render(<RenderFormPeek technologyInUse onClose={onClose} />);
  await user.click(screen.getByText('Gestionar tecnologías'));
  expect(screen.getByRole('button', { name: 'Eliminar tecnología GPON' })).toBeDisabled();
  const label = 'Por qué no se puede eliminar la tecnología GPON';
  const trigger = screen.getByRole('button', { name: label });
  screen.getByRole('button', { name: 'Editar tecnología GPON' }).focus();
  await user.tab();
  expect(trigger).toHaveFocus();
  await user.keyboard('{Enter}');
  const panel = screen.getByRole('dialog', { name: 'Nuevo plan' });
  expect(within(panel).getByRole('dialog', { name: label })).toHaveTextContent(
    'Hay planes activos que usan esta tecnología.',
  );
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog', { name: label })).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
  expect(onClose).not.toHaveBeenCalled();
});

describe('PlanCatalogFormPeek — guarda del velo', () => {
  const veil = () => document.querySelector<HTMLElement>('[data-portal-veil]');
  const pressVeil = () =>
    act(() => void veil()?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));

  it('con un campo tocado el velo no cierra el panel', async () => {
    const user = userEvent.setup();
    const onClose = jest.fn();
    render(<RenderFormPeek onClose={onClose} />);
    await user.type(screen.getAllByRole('textbox')[0] as HTMLElement, 'x');
    pressVeil();
    await act(async () => {});
    expect(onClose).not.toHaveBeenCalled();
  });

  it('sin campos tocados el velo sí cierra el panel', async () => {
    const onClose = jest.fn();
    render(<RenderFormPeek onClose={onClose} />);
    pressVeil();
    await act(async () => {});
    expect(onClose).toHaveBeenCalled();
  });

  it('«Usar tecnología» cambia el valor sin despachar input: aun así marca la capa y el velo no cierra', async () => {
    const user = userEvent.setup();
    const onClose = jest.fn();
    render(<RenderFormPeek onClose={onClose} />);
    await user.click(screen.getByText('Gestionar tecnologías'));
    await user.click(screen.getByRole('button', { name: 'Usar tecnología GPON' }));
    pressVeil();
    await act(async () => {});
    expect(onClose).not.toHaveBeenCalled();
  });

  it('en «Nuevo plan» «Cancelar» está habilitado y cierra (ningún plan se está eliminando)', async () => {
    const user = userEvent.setup();
    const onClose = jest.fn();
    render(<RenderFormPeek onClose={onClose} />);
    const cancel = screen.getByRole('button', { name: 'Cancelar' });
    expect(cancel).toBeEnabled();
    await user.click(cancel);
    expect(onClose).toHaveBeenCalled();
  });

  it('en edición «Cancelar» pasa a «Cerrar»', () => {
    render(<RenderFormPeek editingPlan={existingPlan} />);
    expect(screen.getByRole('button', { name: 'Cerrar' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Cancelar' })).not.toBeInTheDocument();
  });
});

describe('PlanCatalogFormPeek — panel de un plan existente', () => {
  beforeEach(() => api.getPriceHistory.mockResolvedValue([]));

  it('titula con el nombre, ofrece «Desactivar» y «Cambiar precio»; ya no elimina', () => {
    render(<RenderFormPeek editingPlan={existingPlan} />);

    expect(screen.getByRole('dialog', { name: 'Hogar 300' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Desactivar' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cambiar precio' })).toBeInTheDocument();
    expect(screen.queryByText(/Eliminar plan/)).not.toBeInTheDocument();
    expect(screen.queryByText(/irreversible/i)).not.toBeInTheDocument();
  });

  it('un plan inactivo ofrece «Activar»', () => {
    render(<RenderFormPeek editingPlan={{ ...existingPlan, isActive: false }} />);
    expect(screen.getByRole('button', { name: 'Activar' })).toBeInTheDocument();
  });

  it('el historial se pide solo con prices.read', async () => {
    const { unmount } = render(<RenderFormPeek editingPlan={existingPlan} />);
    await act(async () => {});
    expect(api.getPriceHistory).not.toHaveBeenCalled();
    unmount();

    render(<RenderFormPeek editingPlan={existingPlan} canReadPrices />);
    await act(async () => {});
    expect(api.getPriceHistory).toHaveBeenCalledWith('plan-1');
  });

  it('sin ninguna clave de edición es de solo lectura: «Solo lectura», «Cerrar» y sin acciones', () => {
    render(
      <RenderFormPeek
        editingPlan={existingPlan}
        canEdit={false}
        canEditPrice={false}
        canReadPrices
      />,
    );

    expect(screen.getByText('Solo lectura')).toBeInTheDocument();
    expect(screen.getByText('Contratos activos')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cerrar' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Desactivar' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cambiar precio' })).not.toBeInTheDocument();
  });
});
