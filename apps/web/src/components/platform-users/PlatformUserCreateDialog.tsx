'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { PlatformRole } from '@iwana/shared';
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
  Select,
  ConfirmDialog,
} from '@iwana/ui';
import { ApiError, platformUsersApi } from '@/lib/api-client';
import { PLATFORM_UI_COPY } from '@/lib/platform-ui-copy';
import { getWebUserRoleLabel } from '@/lib/user-labels';

const COPY = PLATFORM_UI_COPY.platformUserDirectory.create;
const ROLE_OPTIONS = Object.values(PlatformRole).map((role) => ({
  value: role,
  label: getWebUserRoleLabel(role),
}));

export function PlatformUserCreateDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const [role, setRole] = useState(PlatformRole.IWANA_SUPPORT);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [credential, setCredential] = useState<{ email: string; password: string } | null>(null);
  const [confirmingClose, setConfirmingClose] = useState(false);
  const createdTitleRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (credential) createdTitleRef.current?.focus();
  }, [credential]);

  function requestClose() {
    if (saving) return;
    if (credential) {
      setConfirmingClose(true);
    } else {
      onClose();
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || credential) return;
    const form = new FormData(event.currentTarget);
    const email = String(form.get('email') ?? '')
      .trim()
      .toLowerCase();
    const firstName = String(form.get('firstName') ?? '').trim();
    const lastName = String(form.get('lastName') ?? '').trim();
    if (!firstName || !lastName) {
      setError(COPY.missingName);
      return;
    }
    setSaving(true);
    setError('');
    try {
      const result = await platformUsersApi.createDirectoryAccount({
        email,
        firstName,
        lastName,
        role,
      });
      setCredential({ email, password: result.temporaryPassword });
      onCreated(result.id);
    } catch (error) {
      setError(error instanceof ApiError && error.status === 409 ? COPY.duplicate : COPY.error);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) requestClose();
      }}
    >
      {/* `key`: el campo «tocado» del formulario no debe heredarse a la vista de la credencial; sin
          remontar, el clic en el velo quedaría inerte y no preguntaría «¿Cerrar la contraseña temporal?». */}
      <DialogContent
        key={credential ? 'created' : 'form'}
        size="md"
        {...(credential ? { initialFocusRef: createdTitleRef } : {})}
      >
        {credential ? (
          <>
            <DialogHeader>
              <DialogTitle ref={createdTitleRef} tabIndex={-1}>
                {COPY.created}
              </DialogTitle>
              <DialogDescription>{COPY.handoff}</DialogDescription>
            </DialogHeader>
            <DialogBody className="space-y-4">
              <Input label={COPY.email} readOnly value={credential.email} />
              <Input
                label={COPY.temporaryPassword}
                readOnly
                value={credential.password}
                onFocus={(event) => event.currentTarget.select()}
              />
            </DialogBody>
            <DialogFooter>
              <Button type="button" onClick={requestClose}>
                {COPY.done}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <form className="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
            <DialogHeader closeLabel="Cerrar formulario de cuenta">
              <DialogTitle ref={createdTitleRef} tabIndex={-1}>
                {COPY.action}
              </DialogTitle>
              <DialogDescription>{COPY.description}</DialogDescription>
            </DialogHeader>
            <DialogBody className="space-y-4">
              <fieldset className="space-y-4" disabled={saving}>
                <Input label={COPY.email} name="email" type="email" maxLength={255} required />
                <Input label={COPY.firstName} name="firstName" maxLength={100} required />
                <Input label={COPY.lastName} name="lastName" maxLength={100} required />
                <Select
                  label={COPY.role}
                  options={ROLE_OPTIONS}
                  value={role}
                  disabled={saving}
                  onChange={(event) => {
                    const selected = ROLE_OPTIONS.find(
                      (option) => option.value === event.target.value,
                    );
                    if (selected) setRole(selected.value);
                  }}
                />
              </fieldset>
              {error && (
                <Alert variant="error">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}
            </DialogBody>
            <DialogFooter>
              <Button type="button" variant="secondary" disabled={saving} onClick={onClose}>
                {COPY.cancel}
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? COPY.saving : COPY.action}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
      {credential && (
        <ConfirmDialog
          open={confirmingClose}
          title={COPY.confirmCloseTitle}
          description={COPY.confirmCloseDescription}
          cancelLabel={COPY.continueViewing}
          confirmLabel={COPY.confirmClose}
          tone="destructive"
          onOpenChange={(next) => {
            if (!next) setConfirmingClose(false);
          }}
          onConfirm={onClose}
        />
      )}
    </Dialog>
  );
}
