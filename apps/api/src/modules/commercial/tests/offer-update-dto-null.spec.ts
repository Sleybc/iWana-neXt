import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { DiscountType, PromotionScope } from '@iwana/shared';
import { CreateBundleDto, UpdateBundleDto } from '../dto/bundle.dto';
import { CreatePromotionDto, UpdatePromotionDto } from '../dto/promotion.dto';

const errorsOf = <T extends object>(cls: new () => T, plain: Record<string, unknown>) =>
  validateSync(plainToInstance(cls, plain)).map((error) => error.property);

describe('DTO de ofertas: null en campos obligatorios', () => {
  describe('UpdateBundleDto', () => {
    it.each(['validFrom', 'name', 'discountType', 'discountValue', 'isActive'])(
      '%s: null responde 400 (antes pasaba @IsOptional y terminaba en 1970 o en 500)',
      (field) => {
        expect(errorsOf(UpdateBundleDto, { [field]: null })).toContain(field);
      },
    );

    it('validTo: null es válido y significa «sin vencimiento»', () => {
      expect(errorsOf(UpdateBundleDto, { validTo: null })).toEqual([]);
    });

    it('omitir cualquier campo sigue siendo válido', () => {
      expect(errorsOf(UpdateBundleDto, {})).toEqual([]);
      expect(errorsOf(UpdateBundleDto, { validFrom: '2026-12-01T00:00:00.000Z' })).toEqual([]);
    });
  });

  describe('UpdatePromotionDto', () => {
    it.each(['validTo', 'name', 'isActive'])('%s: null responde 400', (field) => {
      expect(errorsOf(UpdatePromotionDto, { [field]: null })).toContain(field);
    });

    it('omitir campos y mandar fecha válida siguen pasando', () => {
      expect(errorsOf(UpdatePromotionDto, {})).toEqual([]);
      expect(errorsOf(UpdatePromotionDto, { validTo: '2026-12-31T00:00:00.000Z' })).toEqual([]);
    });
  });

  describe('creación', () => {
    const bundle = {
      name: 'Combo',
      discountType: DiscountType.PERCENTAGE,
      discountValue: '10',
      validFrom: '2026-12-01T00:00:00.000Z',
      itemIds: ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'],
    };
    const promotion = {
      name: 'Promo',
      code: 'PROMO10',
      discountType: DiscountType.PERCENTAGE,
      discountValue: '10',
      appliesTo: PromotionScope.ALL,
      validFrom: '2026-12-01T00:00:00.000Z',
      validTo: '2026-12-31T00:00:00.000Z',
    };

    it('combo: validFrom null o ausente responde 400; validTo null es «sin vencimiento»', () => {
      expect(errorsOf(CreateBundleDto, { ...bundle })).toEqual([]);
      expect(errorsOf(CreateBundleDto, { ...bundle, validFrom: null })).toContain('validFrom');
      expect(errorsOf(CreateBundleDto, { ...bundle, validFrom: undefined })).toContain('validFrom');
      expect(errorsOf(CreateBundleDto, { ...bundle, validTo: null })).toEqual([]);
    });

    it.each(['validFrom', 'validTo'])('promoción: %s null o ausente responde 400', (field) => {
      expect(errorsOf(CreatePromotionDto, { ...promotion })).toEqual([]);
      expect(errorsOf(CreatePromotionDto, { ...promotion, [field]: null })).toContain(field);
      expect(errorsOf(CreatePromotionDto, { ...promotion, [field]: undefined })).toContain(field);
    });
  });
});
