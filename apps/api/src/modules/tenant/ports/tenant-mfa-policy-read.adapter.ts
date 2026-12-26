import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Tenant } from '@iwana/db';
import { TenantMfaPolicyReadPort } from './tenant-mfa-policy-read.port';

/** Regla de la política sobre `settings` guardado; la usa también la auditoría. */
export function settingsRequireMfaForAll(settings: Record<string, unknown> | null | undefined) {
  const features: unknown = settings?.['features'];
  if (features === undefined) return false;
  if (typeof features !== 'object' || features === null || Array.isArray(features)) return true;
  const value = (features as Record<string, unknown>)['mfa_required_all'];
  return value !== undefined && value !== false;
}

/**
 * Lee contra la base y no contra la caché de tenant: es un control de acceso y una lectura
 * obsoleta dejaría entrar sin MFA tras activar la política. No exige solo si `settings`,
 * `features` o la clave faltan, o si vale `false`; sin empresa o con un valor malformado exige.
 */
@Injectable()
export class TenantMfaPolicyReadAdapter extends TenantMfaPolicyReadPort {
  constructor(@InjectRepository(Tenant) private readonly tenantRepo: Repository<Tenant>) {
    super();
  }

  async isMfaRequiredForAll(tenantId: string): Promise<boolean> {
    const tenant = await this.tenantRepo.findOne({
      where: { id: tenantId },
      select: { id: true, settings: true },
    });
    return tenant ? settingsRequireMfaForAll(tenant.settings) : true;
  }
}
