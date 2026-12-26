'use client';

import { useId, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { Badge, Button, Card, CardHeader, CardTitle, cn } from '@iwana/ui';
import { pendingNoun } from './settings-home-copy';

interface SettingsAreaCardProps {
  label: string;
  pendingCount: number;
  children: ReactNode;
}

/**
 * Área del índice (spec §13, local del portal): bajo 640 px se pliega. Abierta según la elección de
 * la persona o, sin ella, si tiene pendientes (aunque lleguen después).
 */
export function SettingsAreaCard({ label, pendingCount, children }: SettingsAreaCardProps) {
  const [choice, setChoice] = useState<boolean | null>(null);
  const bodyId = useId();
  const open = choice ?? pendingCount > 0;

  return (
    <Card className="mb-4 break-inside-avoid">
      <CardHeader className={cn('max-sm:items-center max-sm:py-2', !open && 'max-sm:border-b-0')}>
        <CardTitle as="h2" className="w-full">
          <Button
            type="button"
            variant="bare"
            size="lg"
            className="w-full justify-between gap-2 font-semibold sm:hidden"
            aria-expanded={open}
            aria-controls={bodyId}
            onClick={() => setChoice(!open)}
          >
            <span>{label}</span>
            <span className="flex items-center gap-2">
              {pendingCount > 0 ? (
                <Badge variant="warning">
                  {pendingCount}
                  <span className="sr-only"> {pendingNoun(pendingCount)}</span>
                </Badge>
              ) : null}
              <ChevronDown aria-hidden={true} className={cn(open && 'rotate-180')} />
            </span>
          </Button>
          <span className="max-sm:hidden">{label}</span>
        </CardTitle>
      </CardHeader>
      <div id={bodyId} className={cn('p-2', !open && 'max-sm:hidden')}>
        {children}
      </div>
    </Card>
  );
}
