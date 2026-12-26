'use client';

import Link from 'next/link';
import { useRef, type MouseEvent } from 'react';
import { Badge, Button, Card, CardContent, ListRow } from '@iwana/ui';
import type { SubscriberListItem } from '@iwana/shared';
import { privacyDisplayValue } from '@/components/privacy/privacy-display';
import { deriveSubscriberListBadges } from './subscriber-badges';
import { SubscriberContactActions } from './SubscriberContactActions';
import { SubscriberDerivedBadges } from './SubscriberDerivedBadges';
import { SubscriberListIdentity } from './SubscriberListIdentity';
import { RestrictedByRole, useSubscriberFieldAccess } from './subscriber-field-access';
import {
  formatSubscriberActivationPending,
  formatSubscriberName,
  formatSubscriberPrimaryService,
  SUBSCRIBER_STATUS_META,
} from './subscriber-ui';
import { SubscriberTagChips } from './tags/SubscriberTagChips';

interface SubscriberMobileCardProps {
  subscriber: SubscriberListItem;
  index: number;
  countryPrefix: string | null;
  onOpen: (subscriberId: string, index: number, trigger: HTMLButtonElement) => void;
  onSummaryRef?: (subscriberId: string, trigger: HTMLButtonElement | null) => void;
}

export function SubscriberMobileCard({
  subscriber,
  index,
  countryPrefix,
  onOpen,
  onSummaryRef,
}: SubscriberMobileCardProps) {
  const summaryButtonRef = useRef<HTMLButtonElement | null>(null);
  const privacyRedacted = subscriber.privacyRestricted || Boolean(subscriber.anonymizedAt);
  const name = privacyDisplayValue(
    subscriber.anonymizedAt ? null : formatSubscriberName(subscriber),
    {
      privacyRestricted: subscriber.privacyRestricted,
      anonymizedAt: subscriber.anonymizedAt,
    },
  );
  const fieldAccess = useSubscriberFieldAccess();
  const service = formatSubscriberPrimaryService(subscriber);
  const activationPending = formatSubscriberActivationPending(subscriber);
  const badges = privacyRedacted ? [] : deriveSubscriberListBadges(subscriber);
  const tags = privacyRedacted ? [] : (subscriber.tags ?? []);

  function openSummary() {
    const trigger = summaryButtonRef.current;
    if (trigger) onOpen(subscriber.id, index, trigger);
  }

  function handleCardClick(event: MouseEvent<HTMLElement>) {
    const target = event.target;
    if (
      target instanceof Element &&
      target.closest('a,button,input,select,textarea,[role="dialog"]')
    )
      return;
    openSummary();
  }

  return (
    <li>
      <Card role="article" density="compact" onClick={handleCardClick} className="cursor-pointer">
        <CardContent className="space-y-2">
          <header className="flex min-w-0 items-start justify-between gap-3">
            <h2 className="min-w-0 break-words text-base font-semibold">
              <Button
                asChild
                variant="link"
                className="max-w-full justify-start text-left whitespace-normal wrap-anywhere"
              >
                <Link href={`/dashboard/crm/subscribers/${encodeURIComponent(subscriber.id)}`}>
                  {name}
                </Link>
              </Button>
            </h2>
            <Badge variant={SUBSCRIBER_STATUS_META[subscriber.status].variant} className="shrink-0">
              {SUBSCRIBER_STATUS_META[subscriber.status].label}
            </Badge>
          </header>

          {badges.length > 0 || tags.length > 0 ? (
            <div className="space-y-1">
              <SubscriberDerivedBadges badges={badges} />
              <SubscriberTagChips tags={tags} />
            </div>
          ) : null}

          <ListRow
            ref={(node) => {
              summaryButtonRef.current = node;
              onSummaryRef?.(subscriber.id, node);
            }}
            aria-label={`Abrir resumen de ${name}`}
            onClick={openSummary}
            // El margen negativo compensa el sangrado propio de ListRow: el texto queda bajo el nombre.
            className="-mx-3.5 w-[calc(100%+1.75rem)] py-1"
          >
            <span className="flex w-full min-w-0 flex-col items-start gap-1">
              <SubscriberListIdentity subscriber={subscriber} className="break-words" />
              <span className="min-w-0 break-words font-medium">
                {service.title}
                {service.details ? (
                  <span className="block text-sm font-normal text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    {service.details}
                  </span>
                ) : null}
              </span>
              {activationPending ? (
                <span className="break-words text-sm font-medium">{activationPending}</span>
              ) : null}
            </span>
          </ListRow>

          {!fieldAccess.contactList && !privacyRedacted ? (
            <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
              Contacto: <RestrictedByRole className="text-sm" />
            </p>
          ) : null}

          {countryPrefix && fieldAccess.contactList ? (
            <SubscriberContactActions
              name={name}
              phone={subscriber.phone}
              altContactPhone={subscriber.altContactPhone}
              whatsapp={subscriber.whatsapp}
              countryPrefix={countryPrefix}
              hidden={privacyRedacted}
            />
          ) : null}
        </CardContent>
      </Card>
    </li>
  );
}
