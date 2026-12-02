import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { PlatformUser } from '@iwana/db';
import { PlatformRole, UserStatus } from '@iwana/shared';
import { Repository } from 'typeorm';
import { PlatformActorAuthorityPort } from './platform-actor-authority.port';

@Injectable()
export class PlatformActorAuthorityAdapter extends PlatformActorAuthorityPort {
  constructor(
    @InjectRepository(PlatformUser) private readonly platformUsers: Repository<PlatformUser>,
  ) {
    super();
  }

  async isActiveSystemAdmin(platformUserId: string): Promise<boolean> {
    const user = await this.platformUsers.findOne({
      where: { id: platformUserId },
      select: ['id', 'role', 'status'],
    });
    return user?.role === PlatformRole.SYSTEM_ADMIN && user.status === UserStatus.ACTIVE;
  }
}
