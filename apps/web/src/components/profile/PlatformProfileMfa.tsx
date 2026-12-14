'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ShieldCheck } from 'lucide-react';
import {
  Alert,
  Badge,
  Button,
  CardDescription,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
} from '@iwana/ui';
import { PlatformMfaQr } from '@/components/auth/PlatformMfaQr';
import { ApiError, authApi } from '@/lib/api-client';
import { PLATFORM_UI_COPY } from '@/lib/platform-ui-copy';

const COPY = PLATFORM_UI_COPY.profileMfa;
type MfaSetup = Awaited<ReturnType<typeof authApi.setupPlatformSelfMfa>>;

export function PlatformProfileMfa({
  enabled,
  onEnabled,
}: {
  enabled: boolean;
  onEnabled: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [setup, setSetup] = useState<MfaSetup | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const codeInput = useRef<HTMLInputElement>(null);
  const formId = useId();

  useEffect(() => {
    if (setup) codeInput.current?.focus();
  }, [setup]);

  function close() {
    setOpen(false);
    setSetup(null);
    setError('');
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      if (setup) {
        await authApi.verifyPlatformSelfMfa(setup.challenge, String(form.get('totpCode') ?? ''));
        onEnabled();
        setSaved(true);
        close();
      } else {
        setSetup(await authApi.setupPlatformSelfMfa(String(form.get('password') ?? '')));
      }
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) {
        onEnabled();
        close();
      } else {
        if (setup && cause instanceof ApiError && cause.status === 400) setSetup(null);
        setError(
          cause instanceof ApiError ? cause.message : setup ? COPY.verifyError : COPY.startError,
        );
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="space-y-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-iwana-primary dark:text-white">
              <ShieldCheck aria-hidden="true" className="size-4 shrink-0" />
              {COPY.title}
            </h3>
            <Badge variant={enabled ? 'success' : 'neutral'}>
              {enabled ? COPY.enabled : COPY.disabled}
            </Badge>
          </div>
          <CardDescription>{COPY.description}</CardDescription>
        </div>
        {!enabled && (
          <Button type="button" variant="secondary" size="lg" onClick={() => setOpen(true)}>
            {COPY.action}
          </Button>
        )}
      </div>
      {saved && (
        <Alert variant="success" className="mt-3">
          <p>{COPY.saved}</p>
        </Alert>
      )}
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next && !busy) close();
        }}
      >
        <DialogContent size="md" busy={busy}>
          <DialogHeader>
            <DialogTitle>{COPY.action}</DialogTitle>
            {!setup && <DialogDescription>{COPY.passwordPrompt}</DialogDescription>}
          </DialogHeader>
          <DialogBody>
            <form id={formId} onSubmit={submit} className="space-y-4">
              {setup ? (
                <>
                  <PlatformMfaQr qrCodeBase64={setup.qrCodeBase64} otpauthUri={setup.otpauthUri} />
                  <Input
                    ref={codeInput}
                    label={COPY.code}
                    name="totpCode"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    required
                  />
                </>
              ) : (
                <Input
                  label={COPY.password}
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  maxLength={128}
                  required
                />
              )}
              {error && (
                <Alert variant="error">
                  <p>{error}</p>
                </Alert>
              )}
            </form>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="secondary" disabled={busy} onClick={close}>
              {COPY.cancel}
            </Button>
            <Button type="submit" form={formId} loading={busy}>
              {setup ? COPY.confirm : COPY.continue}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
