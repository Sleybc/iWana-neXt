import { formatMoney } from '@iwana/ui';
import { catalogMessages, deactivateBody, deactivateTitle, priceNoticeBody } from './catalog-copy';

describe('textos del catálogo (contrato DS §3.40, Ola 3)', () => {
  it('el aviso de «Desactivar plan» dice cuántos contratos lo tienen y nunca inventa un cero', () => {
    expect(deactivateBody('plan', 3)).toContain('Hoy 3 contratos activos lo tienen');
    expect(deactivateBody('plan', 1)).toContain('Hoy 1 contrato activo lo tiene');
    expect(deactivateBody('plan', 0)).toContain('Hoy ningún contrato activo lo tiene.');
    for (const unread of [null, undefined]) {
      const body = deactivateBody('plan', unread);
      expect(body).toContain('No pudimos contar los contratos activos');
      expect(body).not.toMatch(/ningún|Hoy 0/u);
    }
  });

  it('productos y servicios no mencionan contratos', () => {
    expect(deactivateBody('product', 5)).toBe(
      'Dejará de poder venderse mientras esté inactivo. Puedes volver a activarlo cuando quieras.',
    );
    expect(deactivateTitle('service', 'Soporte')).toBe('¿Desactivar el servicio «Soporte»?');
  });

  it('el aviso del precio conserva el precio pactado (P1) y no sale sin contratos', () => {
    const money = formatMoney(89900);
    expect(priceNoticeBody(0, 89900)).toBeNull();
    expect(priceNoticeBody(2, 89900)).toBe(
      `2 contratos activos tienen este plan y conservan el precio pactado. El precio nuevo, ${money}, aplica a contratos nuevos desde hoy. El precio de un contrato activo solo cambia con un cambio de plan.`,
    );
    expect(priceNoticeBody(1, 89900)).toContain('1 contrato activo tiene este plan y conserva');
    expect(priceNoticeBody(null, 89900)).toContain('No pudimos contar los contratos activos');
  });

  it('los mensajes de éxito concuerdan con el tipo', () => {
    expect(catalogMessages.deactivated('plan', 'Fibra 300')).toBe(
      'Plan desactivado: Fibra 300. Se puede volver a activar.',
    );
    expect(catalogMessages.activated('service', 'Soporte')).toBe('Servicio activado: Soporte.');
  });
});
