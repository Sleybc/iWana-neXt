'use client';

import type { ReactNode } from 'react';
import { Card, CardContent } from '@iwana/ui';

interface PurchaseCreateModeShellProps {
  header: ReactNode;
  children: ReactNode;
  className?: string;
}

export function PurchaseCreateModeShell({
  header,
  children,
  className,
}: PurchaseCreateModeShellProps) {
  return (
    <Card {...(className ? { className } : {})}>
      <CardContent>
        {header}
        <div className="pt-5">{children}</div>
      </CardContent>
    </Card>
  );
}
