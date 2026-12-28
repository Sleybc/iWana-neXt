import { Module } from '@nestjs/common';
import { ITitularPartyReadPort } from '../../privacy/requests/ports/titular-party-read.port';
import { PartyTitularErasureParticipant } from './party-titular-erasure.participant';
import { TitularPartyReadAdapter } from './titular-party-read.adapter';

@Module({
  providers: [
    PartyTitularErasureParticipant,
    TitularPartyReadAdapter,
    { provide: ITitularPartyReadPort, useExisting: TitularPartyReadAdapter },
  ],
  exports: [PartyTitularErasureParticipant, ITitularPartyReadPort],
})
export class PartiesPrivacyModule {}
