import { Module } from '@nestjs/common';
import { SubscribersModule } from '../../crm/subscribers/subscribers.module';
import { SerializedAssetsPortalSearchProvider } from './serialized-assets-portal-search.provider';

/**
 * Proveedor de inventario para la búsqueda del portal (ADR-119 D3). Va aparte de
 * `InventoryModule` porque necesita `CrmSubscriberReadPort` y `SubscribersModule` ya importa
 * `InventoryModule`: un import directo sería circular. `AppModule` lo compone.
 */
@Module({
  imports: [SubscribersModule],
  providers: [SerializedAssetsPortalSearchProvider],
})
export class InventoryPortalSearchModule {}
