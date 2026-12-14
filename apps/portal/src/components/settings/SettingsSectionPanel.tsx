import { useId, type ReactNode } from 'react';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  FormSectionTitle,
} from '@iwana/ui';

interface SettingsSectionPanelProps {
  eyebrow?: string;
  title: string;
  description?: string;
  toolbar?: ReactNode;
  variant?: 'default' | 'soft';
  headingLevel?: 2 | 3;
  children?: ReactNode;
}

// atajo: `Panel` de @iwana/ui no admite `eyebrow`; esta composición de `Card` se retira cuando lo admita.
export function SettingsSectionPanel({
  eyebrow,
  title,
  description,
  toolbar,
  variant = 'default',
  headingLevel = 3,
  children,
}: SettingsSectionPanelProps) {
  const titleId = useId();

  return (
    <Card variant={variant} role="region" aria-labelledby={titleId}>
      <CardHeader className="flex-wrap">
        <div className="min-w-0">
          {eyebrow ? <FormSectionTitle>{eyebrow}</FormSectionTitle> : null}
          <CardTitle as={`h${headingLevel}`} id={titleId}>
            {title}
          </CardTitle>
          {description ? <CardDescription>{description}</CardDescription> : null}
        </div>
        {toolbar ? <div className="flex flex-wrap items-center gap-2">{toolbar}</div> : null}
      </CardHeader>
      {children ? <CardContent>{children}</CardContent> : null}
    </Card>
  );
}
