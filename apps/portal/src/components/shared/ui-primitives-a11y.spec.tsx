import { useRef } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  Button,
  CheckboxCard,
  DatePicker,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  FormField,
  Input,
  MultiSelect,
  OtpInput,
  Select,
  Tabs,
  TabsList,
  TabsTrigger,
} from '@iwana/ui';

function DialogHarness() {
  return (
    <Dialog>
      <DialogTrigger>Open dialog</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Agenda operativa</DialogTitle>
          <DialogDescription>
            Registra una actividad y confirma su contexto antes de guardarla.
          </DialogDescription>
        </DialogHeader>
        <label htmlFor="dialog-input">Nombre</label>
        <Input id="dialog-input" />
        <DialogClose asChild>
          <Button type="button">Cerrar</Button>
        </DialogClose>
      </DialogContent>
    </Dialog>
  );
}

describe('shared ui primitives', () => {
  it('should render disabled buttons with the contract disabled state', () => {
    render(
      <Button type="button" variant="primary" disabled={true}>
        Guardar
      </Button>,
    );

    const button = screen.getByRole('button', { name: 'Guardar' });

    expect(button).toBeDisabled();
    // contrato 2026-12-08 §3.1: disabled = `opacity-50` + cursor bloqueado (ya no colores explícitos; inactivo exento de 1.4.3)
    expect(button).toHaveClass('disabled:cursor-not-allowed');
    expect(button).toHaveClass('disabled:pointer-events-none');
    expect(button).toHaveClass('disabled:opacity-50');
  });

  it('should render disabled password inputs with the contract disabled state and an inactive toggle', () => {
    render(<Input type="password" label="Clave" disabled={true} placeholder="Temporal" />);

    const input = screen.getByLabelText('Clave');
    const toggle = screen.getByRole('button', { name: 'Mostrar contraseña' });

    expect(input).toBeDisabled();
    // contrato 2026-12-08 §3.2: disabled = fondo neutral-50 + `opacity-50` + cursor bloqueado
    expect(input).toHaveClass('disabled:cursor-not-allowed');
    expect(input).toHaveClass('disabled:bg-iwana-neutral-50');
    expect(input).toHaveClass('disabled:opacity-50');
    expect(toggle).toBeDisabled();
  });

  it('should render input error messages with the AA error token instead of the raw base token', () => {
    render(<Input id="brand-url" label="URL" error="Ingresa una URL válida." />);

    const alert = screen.getByRole('alert');

    expect(alert).toHaveClass('text-error-700');
    expect(alert).toHaveClass('dark:text-error-400');
    expect(alert.className.split(/\s+/)).not.toContain('text-iwana-error');
  });

  it('should render select error messages with the AA error token while keeping the base token on the border', () => {
    render(
      <Select
        label="Área"
        error="Selecciona un área."
        options={[{ value: 'ops', label: 'Operaciones' }]}
      />,
    );

    const message = screen.getByText('Selecciona un área.');
    const trigger = screen.getByRole('combobox', { name: 'Área' });

    expect(message).toHaveClass('text-error-700');
    expect(message).toHaveClass('dark:text-error-400');
    expect(message.className.split(/\s+/)).not.toContain('text-iwana-error');
    // contrato 2026-12-08 §3.2: error de campo = `border-error-600` (dark `error-400`)
    expect(trigger).toHaveClass('border-error-600');
  });

  it('should render multi-select error messages with the AA error token', () => {
    render(
      <MultiSelect
        label="Áreas"
        error="Selecciona al menos un área."
        value={[]}
        onChange={() => undefined}
        options={[{ value: 'ops', label: 'Operaciones' }]}
      />,
    );

    const message = screen.getByText('Selecciona al menos un área.');
    const trigger = screen.getByRole('combobox', { name: 'Áreas' });

    expect(message).toHaveClass('text-error-700');
    expect(message).toHaveClass('dark:text-error-400');
    expect(message.className.split(/\s+/)).not.toContain('text-iwana-error');
    expect(trigger).toHaveClass('border-error-600');
  });

  it('should render date picker error messages with the AA error token', () => {
    render(<DatePicker label="Fecha" error="Selecciona una fecha." />);

    const message = screen.getByRole('alert');
    const trigger = screen.getByRole('button', { name: 'Fecha' });

    expect(message).toHaveClass('text-error-700');
    expect(message).toHaveClass('dark:text-error-400');
    expect(message.className.split(/\s+/)).not.toContain('text-iwana-error');
    expect(trigger).toHaveClass('border-error-600');
  });

  it('should render form field error messages with the AA error token while keeping the base token on the required marker', () => {
    const { container } = render(
      <FormField label="Nombre" error="El nombre es obligatorio." required>
        <input />
      </FormField>,
    );

    const message = screen.getByRole('alert');
    const requiredMarker = container.querySelector('label span');

    expect(message).toHaveClass('text-error-700');
    expect(message).toHaveClass('dark:text-error-400');
    expect(message.className.split(/\s+/)).not.toContain('text-iwana-error');
    expect(requiredMarker).not.toBeNull();
    // contrato 2026-12-08 §3.2 (FormField): marcador obligatorio `text-error-700 dark:text-error-400`
    expect(requiredMarker).toHaveClass('text-error-700');
  });

  it('should render otp digit text in error state with the AA error token while keeping the base token on the border', () => {
    render(<OtpInput value="123" onChange={() => undefined} error />);

    const fields = screen.getAllByRole('textbox');

    expect(fields).toHaveLength(6);
    for (const field of fields) {
      expect(field).toHaveClass('text-iwana-error-700');
      expect(field).toHaveClass('dark:text-red-300');
      expect(field.className.split(/\s+/)).not.toContain('text-iwana-error');
      expect(field).toHaveClass('border-iwana-error');
      expect(field).toHaveClass('focus:ring-iwana-error');
    }
  });

  it('should merge consumer aria-describedby with internal error ids without duplicates', () => {
    render(
      <Input
        id="brand-url"
        label="URL"
        error="Ingresa una URL válida."
        aria-describedby="brand-url-error guidance-a guidance-a"
      />,
    );

    const input = screen.getByLabelText('URL');
    const ids = (input.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);

    expect(ids).toEqual(['brand-url-error', 'guidance-a']);
    expect(screen.getByRole('alert')).toHaveAttribute('id', 'brand-url-error');
  });

  it('should merge consumer aria-describedby with the helper id when there is no error', () => {
    render(
      <Input
        id="brand-url"
        label="URL"
        helperText="Escribe una URL HTTPS."
        aria-describedby="guidance-b"
      />,
    );

    const input = screen.getByLabelText('URL');
    const ids = (input.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);

    expect(ids).toEqual(['brand-url-helper', 'guidance-b']);
    expect(document.getElementById('brand-url-helper')).toBeInTheDocument();
  });

  it('should render disabled select triggers with the contract disabled state', () => {
    render(
      <Select
        label="Área"
        disabled={true}
        placeholder="Selecciona una opción"
        options={[{ value: 'ops', label: 'Operaciones' }]}
      />,
    );

    const trigger = screen.getByRole('combobox', { name: 'Área' });

    // contrato 2026-12-08 §3.2: disabled = fondo neutral-50 + `opacity-50` + cursor bloqueado
    expect(trigger).toBeDisabled();
    expect(trigger).toHaveClass('disabled:cursor-not-allowed');
    expect(trigger).toHaveClass('disabled:bg-iwana-neutral-50');
    expect(trigger).toHaveClass('disabled:opacity-50');
  });

  it('should render disabled select options with the contract disabled state', () => {
    render(
      <Select label="Equipo" placeholder="Selecciona una opción">
        <option value="noc">NOC</option>
        <option value="audit" disabled>
          Auditoría
        </option>
      </Select>,
    );

    fireEvent.click(screen.getByRole('combobox', { name: 'Equipo' }));

    const disabledOption = screen.getByRole('option', { name: 'Auditoría' });

    expect(disabledOption).toBeDisabled();
    // contrato 2026-12-08 §3.10: opción deshabilitada = `opacity-50` + cursor bloqueado
    expect(disabledOption).toHaveClass('opacity-50');
    expect(disabledOption).toHaveClass('cursor-not-allowed');
  });

  it('should render disabled tabs with the contract disabled state', () => {
    render(
      <Tabs defaultValue="general">
        <TabsList>
          <TabsTrigger value="general" disabled={true}>
            General
          </TabsTrigger>
        </TabsList>
      </Tabs>,
    );

    const tab = screen.getByRole('tab', { name: 'General' });

    // contrato 2026-12-08 §3.8/§3.1: disabled = `opacity-50`, sin puntero
    expect(tab).toBeDisabled();
    expect(tab).toHaveClass('disabled:pointer-events-none');
    expect(tab).toHaveClass('disabled:opacity-50');
  });

  it('should render disabled dropdown items with the contract disabled state', () => {
    render(
      <DropdownMenu defaultOpen={true}>
        <DropdownMenuTrigger>Acciones</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem disabled={true}>Eliminar</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    );

    const item = screen.getByRole('menuitem', { name: 'Eliminar' });

    expect(item).toBeDisabled();
    // contrato 2026-12-08 §3.10: ítem deshabilitado = `opacity-50`, sin puntero
    expect(item).toHaveClass('disabled:pointer-events-none');
    expect(item).toHaveClass('disabled:opacity-50');
  });

  it('should render disabled otp inputs with explicit disabled styles', () => {
    render(<OtpInput value="" onChange={() => undefined} disabled={true} />);

    const fields = screen.getAllByRole('textbox');

    expect(fields).toHaveLength(6);
    for (const field of fields) {
      expect(field).toBeDisabled();
      expect(field).toHaveClass('disabled:pointer-events-none');
      expect(field.className).not.toContain('disabled:opacity-50');
      expect(field).toHaveClass('disabled:bg-gray-50');
    }
  });

  it('should render the checkbox card label with light surface tokens and intact dark classes', () => {
    render(<CheckboxCard label="Notificaciones" description="Recibe alertas por correo" />);

    const checkbox = screen.getByRole('checkbox');
    const label = screen.getByRole('checkbox').closest('label');

    expect(label).not.toBeNull();
    expect(label).toHaveClass('bg-iwana-surface-soft/60');
    expect(label).toHaveClass('hover:bg-iwana-surface-soft');
    expect(label).toHaveClass('border-gray-200');
    expect(label).not.toHaveClass('bg-gray-50');
    expect(label).toHaveClass('dark:border-dark-border');
    expect(label).toHaveClass('dark:bg-dark-surface-3/60');
    expect(label).toHaveClass('dark:hover:bg-dark-surface-3');
    expect(checkbox).toHaveClass('focus-visible:outline-none');
    expect(checkbox).toHaveClass('focus-visible:ring-2');
  });

  it('should move focus into the dialog and restore it to the trigger when closed', async () => {
    const requestAnimationFrameSpy = jest
      .spyOn(window, 'requestAnimationFrame')
      .mockImplementation((callback: FrameRequestCallback) => {
        callback(0);
        return 1;
      });
    const cancelAnimationFrameSpy = jest
      .spyOn(window, 'cancelAnimationFrame')
      .mockImplementation(() => undefined);

    render(<DialogHarness />);

    const trigger = screen.getByRole('button', { name: 'Open dialog' });
    trigger.focus();
    fireEvent.click(trigger);

    await waitFor(() => {
      expect(screen.getByLabelText('Nombre')).toHaveFocus();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }));

    await waitFor(() => {
      expect(trigger).toHaveFocus();
    });

    requestAnimationFrameSpy.mockRestore();
    cancelAnimationFrameSpy.mockRestore();
  });

  // El foco de apertura de `DialogContent` se difiere un `requestAnimationFrame`
  // y ese frame puede caer DESPUÉS de la primera interacción del operador. Estos
  // tres casos fijan el contrato: enfocar siempre que nadie haya reclamado el
  // foco, y nunca pisar una interacción ya iniciada. El rAF se intercepta para
  // controlar el instante exacto en que corre el frame — es lo que hace la
  // carrera determinista en vez de intermitente.
  //
  // Viven en el portal, no en `packages/ui`, porque ese paquete tiene
  // `jest.config.js` pero ningún script `test` en su `package.json`: sus specs no
  // se ejecutan en CI. Aquí sí corren (`@iwana/ui` está mapeado a su fuente).
  function captureFrames() {
    const frames: FrameRequestCallback[] = [];
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    });
    jest.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
    return {
      frames,
      run: () =>
        act(() => {
          frames.forEach((frame) => frame(0));
        }),
    };
  }

  function DialogWithSelectHarness() {
    // Sin el modo heredado (ola 6a) el foco inicial por defecto es el primer campo editable; el
    // escenario de la guarda (foco inicial FUERA del Select) se fija con `initialFocusRef`.
    const cancelRef = useRef<HTMLButtonElement>(null);
    return (
      <Dialog>
        <DialogTrigger>Abrir ajuste</DialogTrigger>
        <DialogContent initialFocusRef={cancelRef}>
          <DialogHeader>
            <DialogTitle>Ajuste de existencias</DialogTitle>
          </DialogHeader>
          {/* La acción de cierre precede al cuerpo, así que el primer focusable
              del panel queda FUERA del Select: enfocarlo saca el foco del
              wrapper y su `onBlurCapture` desmonta el menú portalado. */}
          <button ref={cancelRef} type="button">
            Cancelar
          </button>
          <Select
            label="Condición"
            options={[
              { value: 'ok', label: 'Buena' },
              { value: 'nok', label: 'Averiada' },
            ]}
          />
          <input aria-label="Cantidad" />
        </DialogContent>
      </Dialog>
    );
  }

  it('should focus the dialog on open when nobody claimed focus meanwhile', () => {
    const { run } = captureFrames();

    render(<DialogWithSelectHarness />);
    const trigger = screen.getByRole('button', { name: 'Abrir ajuste' });
    trigger.focus();
    fireEvent.click(trigger);

    run();

    // El foco de apertura es lo que hace el diálogo usable con teclado y lector
    // de pantalla: la guarda no puede eliminarlo.
    expect(screen.getByRole('button', { name: 'Cancelar' })).toHaveFocus();
    jest.restoreAllMocks();
  });

  it('should not close a dropdown opened before the deferred focus frame runs', () => {
    const { run } = captureFrames();

    render(<DialogWithSelectHarness />);
    const trigger = screen.getByRole('button', { name: 'Abrir ajuste' });
    trigger.focus();
    fireEvent.click(trigger);

    // El operador abre el desplegable antes de que corra el frame diferido.
    const combobox = screen.getByRole('combobox');
    act(() => {
      combobox.focus();
      fireEvent.click(combobox);
    });
    expect(document.querySelectorAll('[role="listbox"] [role="option"]')).toHaveLength(2);

    run();

    // Sin la guarda: el foco saltaba al botón «Cancelar» y las opciones
    // portaladas caían de 2 a 0 — el menú se cerraba solo.
    // Con el `Select` abierto el foco vive en su lista (B2a, causa 1: antes se quedaba en el disparador).
    expect(document.activeElement?.closest('[role="listbox"]')).not.toBeNull();
    expect(document.querySelectorAll('[role="listbox"] [role="option"]')).toHaveLength(2);
    jest.restoreAllMocks();
  });

  it('should not steal focus from a field already being typed into', () => {
    const { run } = captureFrames();

    render(<DialogWithSelectHarness />);
    const trigger = screen.getByRole('button', { name: 'Abrir ajuste' });
    trigger.focus();
    fireEvent.click(trigger);

    const field = screen.getByLabelText('Cantidad');
    act(() => {
      field.focus();
      fireEvent.change(field, { target: { value: '12' } });
    });

    run();

    expect(field).toHaveFocus();
    jest.restoreAllMocks();
  });

  it('should expose dialog title and description through aria metadata', async () => {
    render(<DialogHarness />);

    fireEvent.click(screen.getByRole('button', { name: 'Open dialog' }));

    const dialog = await screen.findByRole('dialog', { name: 'Agenda operativa' });
    const title = screen.getByText('Agenda operativa');
    const description = screen.getByText(
      'Registra una actividad y confirma su contexto antes de guardarla.',
    );

    expect(title).toHaveAttribute('id');
    expect(description).toHaveAttribute('id');
    expect(dialog).toHaveAttribute('aria-labelledby', title.id);
    expect(dialog).toHaveAttribute('aria-describedby', description.id);
  });
});
