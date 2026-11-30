import { Injectable } from '@nestjs/common';
import { isValidPqrOperatorCode } from '@iwana/shared';
import { TenantService } from '../../tenant/tenant.service';
import { AssuranceTenantSettingsReadPort } from './assurance-tenant-settings-read.port';

@Injectable()
export class AssuranceTenantSettingsReadAdapter extends AssuranceTenantSettingsReadPort {
  constructor(private readonly tenantService: TenantService) {
    super();
  }

  async getPqrOperatorCode(tenantId: string): Promise<string | null> {
    const code = (await this.tenantService.getTenantSelfSettings(tenantId)).pqrOperatorCode;
    // Un IO guardado con otro formato deja el CUN pendiente; no puede bloquear la radicación.
    return code && isValidPqrOperatorCode(code) ? code : null;
  }
}
