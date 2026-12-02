import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PlatformUser } from '@iwana/db';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { PlatformUsersController } from './platform-users.controller';
import { PlatformUsersService } from './platform-users.service';
import { PlatformActorAuthorityAdapter } from './ports/platform-actor-authority.adapter';
import { PlatformActorAuthorityPort } from './ports/platform-actor-authority.port';

@Module({
  imports: [ConfigModule, TypeOrmModule.forFeature([PlatformUser]), AuditModule, AuthModule],
  controllers: [PlatformUsersController],
  providers: [
    PlatformUsersService,
    PlatformActorAuthorityAdapter,
    { provide: PlatformActorAuthorityPort, useExisting: PlatformActorAuthorityAdapter },
  ],
  exports: [PlatformUsersService, PlatformActorAuthorityPort],
})
export class PlatformUsersModule {}
