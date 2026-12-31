import { Module } from '@nestjs/common';
import { InventoryTitularErasureParticipant } from './inventory-titular-erasure.participant';
import { SupplierProfileReadAdapter } from './supplier-profile-read.adapter';

@Module({
  providers: [SupplierProfileReadAdapter, InventoryTitularErasureParticipant],
  exports: [SupplierProfileReadAdapter, InventoryTitularErasureParticipant],
})
export class InventoryPrivacyModule {}
