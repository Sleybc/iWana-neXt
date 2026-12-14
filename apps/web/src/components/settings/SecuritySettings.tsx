import Link from 'next/link';
import { Button, Panel } from '@iwana/ui';
import { PLATFORM_UI_COPY } from '@/lib/platform-ui-copy';

const COPY = PLATFORM_UI_COPY.profileNavigation;

export function SecuritySettings() {
  return (
    <Panel title={COPY.securityTitle} description={COPY.securityHelp}>
      <Button asChild variant="secondary" size="lg">
        <Link href="/profile#profile-security-heading">{COPY.securityLink}</Link>
      </Button>
    </Panel>
  );
}
