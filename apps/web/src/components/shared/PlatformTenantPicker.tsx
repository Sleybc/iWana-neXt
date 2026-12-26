'use client';

import { Select } from '@iwana/ui';
import type { TenantListItem } from '@/lib/api-client';
import { PLATFORM_UI_COPY } from '@/lib/platform-ui-copy';

interface PlatformTenantPickerProps {
  tenants: TenantListItem[];
  value: string;
  onChange: (slug: string) => void;
  ariaLabel?: string;
  /** Texto sin opciones: la lista puede estar cargando o haber fallado. */
  emptyLabel?: string;
}

/** Selector de empresa por slug: `Select` del DS (combobox con lista), deshabilitado sin empresas. */
export function PlatformTenantPicker({
  tenants,
  value,
  onChange,
  ariaLabel = PLATFORM_UI_COPY.shared.selectTenant,
  emptyLabel = PLATFORM_UI_COPY.shared.noTenantsAvailable,
}: PlatformTenantPickerProps) {
  const isDisabled = tenants.length === 0;

  return (
    <div className="inline-block min-w-56 text-left">
      <Select
        aria-label={ariaLabel}
        disabled={isDisabled}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        options={tenants.map((tenant) => ({ value: tenant.slug, label: tenant.name }))}
        placeholder={isDisabled ? emptyLabel : PLATFORM_UI_COPY.shared.chooseTenant}
      />
    </div>
  );
}
