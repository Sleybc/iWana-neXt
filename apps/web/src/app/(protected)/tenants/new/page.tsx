import { PageHeader } from '@iwana/ui';
import { TenantCreateForm } from '@/components/tenants/TenantCreateForm';

export default function TenantNewPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Nueva empresa" description="Alta de empresa y puesta en marcha inicial" />
      <TenantCreateForm />
    </div>
  );
}
