import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { Ipv4NetworkCatalogClient } from '@/components/network/Ipv4NetworkCatalogClient';
import { buildNewIpv4NetworkHref } from '@/components/network/network-return-to';
import { SkeletonBlock } from '@iwana/ui';

export const metadata = {
  title: 'Redes IPv4 | Portal Empresarial',
  description: 'Consulta y administra redes IPv4 y su ocupación.',
};

type SearchParams = Record<string, string | string[] | undefined>;

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export default async function Ipv4NetworksPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  // CA-RD-02: la URL anterior del alta (`?networks.create=1`) no queda como enlace muerto.
  const params = await searchParams;
  if (first(params['networks.create']) === '1') {
    redirect(buildNewIpv4NetworkHref(first(params['networks.routerId']) ?? null));
  }
  return (
    <Suspense fallback={<SkeletonBlock className="h-96" />}>
      <Ipv4NetworkCatalogClient />
    </Suspense>
  );
}
