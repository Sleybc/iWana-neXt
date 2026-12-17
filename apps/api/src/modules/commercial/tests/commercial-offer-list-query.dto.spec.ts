import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { CommercialOfferListQueryDto } from '../dto/commercial-offer-list-query.dto';

const errorsOf = (plain: Record<string, unknown>) =>
  validateSync(plainToInstance(CommercialOfferListQueryDto, plain)).map((error) => error.property);

describe('CommercialOfferListQueryDto · status', () => {
  it.each(['active', 'inactive', 'all'])('acepta %s', (status) => {
    expect(errorsOf({ status })).toEqual([]);
  });

  it('omitido sigue siendo válido', () => {
    expect(errorsOf({})).toEqual([]);
  });

  it.each(['archived', 'ACTIVE', '', 'true'])('rechaza el valor inválido «%s»', (status) => {
    expect(errorsOf({ status })).toContain('status');
  });
});
