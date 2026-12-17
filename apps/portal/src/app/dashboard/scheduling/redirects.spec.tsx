// `?open=create` (CRM, Inicio, favoritos) redirige en servidor (307) a «Nueva visita» conservando
// `type` y `expedienteId`; sin `open=create` la agenda y el resumen se montan como siempre.
import SchedulingPage from './page';
import SchedulingAgendaPage from './agenda/page';

jest.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
}));
jest.mock('@/components/scheduling/SchedulingClient', () => ({
  SchedulingClient: ({ surface }: { surface: string }) => <div data-testid={`client-${surface}`} />,
}));
jest.mock('@/components/scheduling/SchedulingHomeGate', () => ({
  SchedulingHomeGate: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const EXPEDIENTE_ID = '3f2b7c1e-9a4d-4e8b-8c1f-0d5a6b7c8d9e';

describe.each([
  ['agenda', SchedulingAgendaPage],
  ['resumen de Programación', SchedulingPage],
])('%s: enlace antiguo ?open=create', (_name, Page) => {
  it('sin más parámetros va a «Nueva visita»', async () => {
    await expect(Page({ searchParams: Promise.resolve({ open: 'create' }) })).rejects.toThrow(
      'NEXT_REDIRECT:/dashboard/scheduling/agenda/new',
    );
  });

  it('conserva type y expedienteId (instalación desde CRM)', async () => {
    await expect(
      Page({
        searchParams: Promise.resolve({
          open: 'create',
          type: 'INSTALLATION',
          expedienteId: EXPEDIENTE_ID,
          view: 'week',
        }),
      }),
    ).rejects.toThrow(
      `NEXT_REDIRECT:/dashboard/scheduling/agenda/new?type=INSTALLATION&expedienteId=${EXPEDIENTE_ID}`,
    );
  });

  it('sin open=create no redirige', async () => {
    await expect(Page({ searchParams: Promise.resolve({ view: 'week' }) })).resolves.toBeDefined();
    await expect(
      Page({ searchParams: Promise.resolve({ open: 'otra-cosa' }) }),
    ).resolves.toBeDefined();
  });
});
