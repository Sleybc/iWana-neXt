'use client';

import { useState, type FormEvent } from 'react';
import {
  Alert,
  AlertDescription,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
} from '@iwana/ui';
import type { PlatformUserDirectoryEntry } from '@iwana/shared';
import { platformUsersApi } from '@/lib/api-client';
import { PLATFORM_UI_COPY } from '@/lib/platform-ui-copy';

const COPY = PLATFORM_UI_COPY.platformUserDirectory.edit;

export function PlatformUserNameDialog({
  account,
  onClose,
  onSaved,
}: {
  account: PlatformUserDirectoryEntry;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setError(false);
    try {
      await platformUsersApi.updateDirectoryName(account.id, {
        firstName: String(form.get('firstName') ?? '').trim(),
        lastName: String(form.get('lastName') ?? '').trim(),
      });
      onSaved();
    } catch {
      setError(true);
      setSaving(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogContent size="md">
        <form className="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>{COPY.title}</DialogTitle>
            <DialogDescription>{COPY.description}</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4">
            <fieldset className="space-y-4" disabled={saving}>
              <Input
                label={COPY.firstName}
                name="firstName"
                autoComplete="off"
                maxLength={100}
                defaultValue={account.firstName ?? ''}
              />
              <Input
                label={COPY.lastName}
                name="lastName"
                autoComplete="off"
                maxLength={100}
                defaultValue={account.lastName ?? ''}
              />
            </fieldset>
            {error && (
              <Alert variant="error">
                <AlertDescription>{COPY.error}</AlertDescription>
              </Alert>
            )}
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="secondary" disabled={saving} onClick={onClose}>
              {COPY.cancel}
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? COPY.saving : COPY.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
