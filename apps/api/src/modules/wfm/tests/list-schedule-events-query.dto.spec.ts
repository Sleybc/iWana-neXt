import { BadRequestException } from '@nestjs/common';
import { createGlobalValidationPipe } from '../../../common/pipes/global-validation.pipe';
import { ListScheduleEventsQueryDto } from '../dto/list-schedule-events-query.dto';

describe('ListScheduleEventsQueryDto: overdue', () => {
  const validate = (query: Record<string, unknown>) =>
    createGlobalValidationPipe().transform(query, {
      type: 'query',
      metatype: ListScheduleEventsQueryDto,
    });

  it('admite overdue=true y su ausencia', async () => {
    await expect(validate({ overdue: 'true' })).resolves.toMatchObject({ overdue: 'true' });
    await expect(validate({})).resolves.not.toHaveProperty('overdue', expect.anything());
  });

  it.each(['false', '1', 'TRUE', '', ['true', 'true']])('rechaza overdue=%j', async (overdue) => {
    await expect(validate({ overdue })).rejects.toBeInstanceOf(BadRequestException);
  });
});
