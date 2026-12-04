import { AccessPermissionKey } from '@iwana/shared';
import {
  projectScheduleEventPage,
  projectScheduleEventSubscriberData,
  projectVisitRequestPage,
  projectVisitRequestSubscriberData,
} from './visit-request-subscriber-projection';

const K = AccessPermissionKey;

const visitRequest = () => ({
  id: 'vr-1',
  status: 'READY_TO_SCHEDULE',
  title: 'Instalación para Cliente de prueba',
  originLabel: 'Cliente Cliente de prueba',
  workType: 'INSTALLATION',
  municipality: 'Bogotá',
  sector: 'Centro',
  address: 'Cra 1 # 2-3',
  latitude: 4.6,
  longitude: -74.1,
  subscriberId: '33333333-3333-4333-8333-333333333333',
  customerDisplayName: 'Cliente de prueba',
});

describe('proyección de datos del suscriptor en solicitudes de visita (SR8-11)', () => {
  it('con identidad y dirección no toca la solicitud (misma instancia)', () => {
    const value = visitRequest();
    expect(
      projectVisitRequestSubscriberData(
        value,
        [K.CRM_SUBSCRIBERS_READ, K.CRM_SUBSCRIBERS_ADDRESS_READ],
        'record',
      ),
    ).toBe(value);
  });

  it('sin permisos en el request (SR-09) oculta identidad y dirección', () => {
    expect(projectVisitRequestSubscriberData(visitRequest(), undefined, 'record')).toEqual({
      ...visitRequest(),
      customerDisplayName: null,
      subscriberId: null,
      originLabel: null,
      title: 'Instalación',
      address: null,
      latitude: null,
      longitude: null,
    });
  });

  it('sin la identidad oculta nombre y subscriberId, y deja la dirección', () => {
    const projected = projectVisitRequestSubscriberData(
      visitRequest(),
      [K.CRM_SUBSCRIBERS_ADDRESS_READ],
      'record',
    );
    expect(projected).toMatchObject({
      customerDisplayName: null,
      subscriberId: null,
      address: 'Cra 1 # 2-3',
      latitude: 4.6,
      longitude: -74.1,
    });
  });

  it('sin la dirección oculta dirección y coordenadas, y deja la identidad', () => {
    const projected = projectVisitRequestSubscriberData(
      visitRequest(),
      [K.CRM_SUBSCRIBERS_LIST],
      'record',
    );
    expect(projected).toMatchObject({
      customerDisplayName: 'Cliente de prueba',
      subscriberId: '33333333-3333-4333-8333-333333333333',
      address: null,
      latitude: null,
      longitude: null,
    });
  });

  it('el municipio, el sector y el resto de campos no se proyectan', () => {
    const projected = projectVisitRequestSubscriberData(visitRequest(), [], 'record');
    expect(projected).toMatchObject({
      id: 'vr-1',
      status: 'READY_TO_SCHEDULE',
      title: 'Instalación',
      municipality: 'Bogotá',
      sector: 'Centro',
    });
  });

  it('la ficha pide address.read y la bandeja address.list: cada modo ignora la clave del otro', () => {
    expect(
      projectVisitRequestSubscriberData(visitRequest(), [K.CRM_SUBSCRIBERS_ADDRESS_LIST], 'record'),
    ).toMatchObject({ address: null });
    expect(
      projectVisitRequestSubscriberData(visitRequest(), [K.CRM_SUBSCRIBERS_ADDRESS_READ], 'list'),
    ).toMatchObject({ address: null });
    expect(
      projectVisitRequestSubscriberData(visitRequest(), [K.CRM_SUBSCRIBERS_ADDRESS_LIST], 'list'),
    ).toMatchObject({ address: 'Cra 1 # 2-3' });
  });

  it('las claves «asignados» no abren los campos de una solicitud', () => {
    expect(
      projectVisitRequestSubscriberData(
        visitRequest(),
        [K.CRM_SUBSCRIBERS_READ_ASSIGNED, K.CRM_SUBSCRIBERS_ADDRESS_READ_ASSIGNED],
        'record',
      ),
    ).toMatchObject({ customerDisplayName: null, subscriberId: null, address: null });
  });

  it('no muta la entrada ni inventa campos ausentes (p. ej. customerDisplayName en move-to-pending)', () => {
    const value: Record<string, unknown> = { id: 'vr-2', address: 'Calle 1' };
    const projected = projectVisitRequestSubscriberData(value, [], 'record');
    expect(value).toEqual({ id: 'vr-2', address: 'Calle 1' });
    expect(projected).toEqual({ id: 'vr-2', address: null });
  });

  it('el listado proyecta cada fila en modo bandeja y conserva `meta`', () => {
    const page = {
      items: [visitRequest(), visitRequest()],
      meta: { total: 2, page: 1, limit: 20, totalPages: 1 },
    };
    const projected = projectVisitRequestPage(page, [K.CRM_SUBSCRIBERS_LIST]);
    expect(projected.meta).toEqual(page.meta);
    expect(projected.items.every((item) => item.address === null)).toBe(true);
    expect(projected.items.every((item) => item.customerDisplayName === 'Cliente de prueba')).toBe(
      true,
    );
  });

  it('SECD2-01: sin identidad el título con el nombre pasa a la etiqueta del tipo y la etiqueta de origen sale', () => {
    const projected = projectVisitRequestSubscriberData(
      visitRequest(),
      [K.CRM_SUBSCRIBERS_ADDRESS_READ],
      'record',
    );
    expect(projected.title).toBe('Instalación');
    expect(projected.originLabel).toBeNull();
    expect(JSON.stringify(projected)).not.toContain('Cliente de prueba');
  });

  it('SECD2-01: con identidad conserva título y etiqueta de origen', () => {
    const projected = projectVisitRequestSubscriberData(
      visitRequest(),
      [K.CRM_SUBSCRIBERS_READ, K.CRM_SUBSCRIBERS_ADDRESS_READ],
      'record',
    );
    expect(projected.title).toBe('Instalación para Cliente de prueba');
    expect(projected.originLabel).toBe('Cliente Cliente de prueba');
  });

  describe('eventos de agenda (SECD2-02)', () => {
    const ACTOR = 'user-actor';
    const event = (assignedUserId = ACTOR) => ({
      id: 'ev-1',
      type: 'SUPPORT',
      title: 'Soporte a Cliente de prueba',
      assignedUserId,
      address: 'Cra 1 # 2-3',
      latitude: '4.6',
      longitude: '-74.1',
      subscriberId: '33333333-3333-4333-8333-333333333333',
    });

    it('NOC (list sin address) ve la identidad y no la dirección en el evento', () => {
      const projected = projectScheduleEventSubscriberData(
        event('otra-persona'),
        [K.WFM_DISPATCH_READ, K.WFM_SCHEDULE_READ, K.CRM_SUBSCRIBERS_LIST],
        'record',
        ACTOR,
      );
      expect(projected).toMatchObject({
        address: null,
        latitude: null,
        longitude: null,
        title: 'Soporte a Cliente de prueba',
      });
      expect(projected.subscriberId).not.toBeNull();
    });

    it('sin ninguna clave de suscriptor (CONTRACTOR) no ve PII en su propio evento', () => {
      const projected = projectScheduleEventSubscriberData(
        event(),
        [K.WFM_SCHEDULE_READ],
        'record',
        ACTOR,
      );
      expect(projected).toMatchObject({
        address: null,
        latitude: null,
        longitude: null,
        subscriberId: null,
        title: 'Soporte',
      });
    });

    it('con las claves «asignados» (TECHNICIAN) ve su evento y no el de otra persona', () => {
      const keys = [K.CRM_SUBSCRIBERS_READ_ASSIGNED, K.CRM_SUBSCRIBERS_ADDRESS_READ_ASSIGNED];
      expect(projectScheduleEventSubscriberData(event(), keys, 'record', ACTOR)).toEqual(event());
      expect(
        projectScheduleEventSubscriberData(event('otra'), keys, 'record', ACTOR),
      ).toMatchObject({ address: null, subscriberId: null, title: 'Soporte' });
    });

    it('el listado proyecta cada evento en modo bandeja y conserva meta', () => {
      const page = projectScheduleEventPage(
        { data: [event(), event('otra')], meta: { total: 2 } },
        [K.CRM_SUBSCRIBERS_ADDRESS_READ],
        ACTOR,
      );
      expect(page.meta).toEqual({ total: 2 });
      expect(page.data.map((item) => item.address)).toEqual([null, null]);
    });
  });
});
