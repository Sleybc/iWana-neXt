// Causa de CA-TR-05 en navegador real: react-hook-form publica `errors` DESPUÉS de `await onInvalid`,
// y un `setState` hecho dentro de `onInvalid` se pinta antes (prioridad síncrona del evento de envío).
// jsdom con `act` agrupa todo y lo oculta; `flushSync` reproduce ese orden del navegador.
import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useForm } from 'react-hook-form';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useInvalidSubmitFocus } from './use-invalid-submit-focus';

type Values = { title: string; owner: string };
type Mode = 'hook' | 'counter';

function Harness({ mode, serverField = false }: { mode: Mode; serverField?: boolean }) {
  const summaryRef = useRef<HTMLDivElement | null>(null);
  const [attempt, setAttempt] = useState(0);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, submitCount },
  } = useForm<Values>({ shouldFocusError: false, defaultValues: { title: '', owner: '' } });

  const items = (['title', 'owner'] as const).flatMap((field) =>
    errors[field] ? [{ fieldId: `f-${field}` }] : [],
  );
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const { request } = useInvalidSubmitFocus({ items, summaryRef, submitCount });

  // Patrón anterior: efecto atado a un contador propio.
  useEffect(() => {
    if (mode !== 'counter' || attempt === 0) return;
    const list = itemsRef.current;
    if (list.length >= 2) summaryRef.current?.focus();
    else if (list.length === 1) document.getElementById(list[0]!.fieldId)?.focus();
  }, [attempt, mode]);

  const mark = () => {
    // `flushSync`: lo que el navegador hace con un envío discreto.
    flushSync(() => {
      if (mode === 'counter') setAttempt((n) => n + 1);
    });
    if (mode === 'hook') request();
  };

  const onSubmit = handleSubmit(
    () => {
      if (serverField) {
        setError('title', { type: 'validate', message: 'Hora inexistente.' });
        mark();
      }
    },
    () => mark(),
  );

  return (
    <form onSubmit={(event) => void onSubmit(event)} noValidate>
      <div ref={summaryRef} tabIndex={-1} role="group" aria-label="Resumen" />
      <input id="f-title" aria-label="Título" {...register('title', { required: 'Falta' })} />
      <input id="f-owner" aria-label="Dueño" {...register('owner', { required: 'Falta' })} />
      <button type="submit">Enviar</button>
    </form>
  );
}

describe('useInvalidSubmitFocus', () => {
  it('el patrón de contador propio NO enfoca cuando la actualización se pinta antes de publicar los errores', async () => {
    render(<Harness mode="counter" />);
    const button = screen.getByRole('button', { name: 'Enviar' });
    button.focus();
    fireEvent.click(button);
    await screen.findByRole('group', { name: 'Resumen' });
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(screen.getByRole('group', { name: 'Resumen' })).not.toHaveFocus();
    expect(button).toHaveFocus();
  });

  it('con 2 o más errores el foco va al resumen, también al reenviar con los mismos errores', async () => {
    render(<Harness mode="hook" />);
    const button = screen.getByRole('button', { name: 'Enviar' });
    button.focus();
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByRole('group', { name: 'Resumen' })).toHaveFocus());

    button.focus();
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByRole('group', { name: 'Resumen' })).toHaveFocus());
  });

  it('con 1 error el foco va a ese campo', async () => {
    render(<Harness mode="hook" />);
    fireEvent.change(screen.getByLabelText('Dueño'), { target: { value: 'Ana' } });
    const button = screen.getByRole('button', { name: 'Enviar' });
    button.focus();
    fireEvent.click(button);

    await waitFor(() => expect(screen.getByLabelText('Título')).toHaveFocus());
  });

  it('un error puesto con setError dentro de onValid (hora inexistente) también lleva el foco al campo', async () => {
    render(<Harness mode="hook" serverField />);
    fireEvent.change(screen.getByLabelText('Título'), { target: { value: 'x' } });
    fireEvent.change(screen.getByLabelText('Dueño'), { target: { value: 'Ana' } });
    const button = screen.getByRole('button', { name: 'Enviar' });
    button.focus();
    fireEvent.click(button);

    await waitFor(() => expect(screen.getByLabelText('Título')).toHaveFocus());
  });

  it('sin intento fallido no mueve el foco', async () => {
    render(<Harness mode="hook" />);
    const button = screen.getByRole('button', { name: 'Enviar' });
    button.focus();
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(button).toHaveFocus();
  });
});
