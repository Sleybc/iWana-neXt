'use client';

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from 'react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  ConfirmDialog,
  EmptyState,
  FormField,
  Input,
  Panel,
  SkeletonBlock,
} from '@iwana/ui';
import { CircleAlert, Info, Tags, TriangleAlert } from 'lucide-react';
import {
  AccessPermissionKey,
  SUBSCRIBER_TAG_CATALOG_MAX,
  SUBSCRIBER_TAG_COLOR_PATTERN,
  SUBSCRIBER_TAG_NAME_MAX_LENGTH,
  type SubscriberTag,
} from '@iwana/shared';
import { usePermissions } from '@/components/access-control/permissions-context';
import { PageHeader } from '@/components/layout/PageHeader';
import { subscriberTagsApi } from '@/lib/api-client';
import { SubscriberTagChip } from '@/components/crm/subscribers/tags/SubscriberTagChips';
import {
  SUBSCRIBER_TAG_DEFAULT_COLOR,
  subscriberTagErrorMessage,
} from '@/components/crm/subscribers/tags/subscriber-tag-ui';

const PAGE_TITLE = 'Etiquetas de suscriptor';
const PAGE_SUBTITLE =
  'Marca a tus suscriptores con etiquetas propias para encontrarlos y filtrarlos en la lista.';

interface TagDraft {
  name: string;
  color: string;
}

function validateDraft(draft: TagDraft): string | null {
  const name = draft.name.trim();
  if (!name) return 'Escribe el nombre de la etiqueta.';
  if (name.length > SUBSCRIBER_TAG_NAME_MAX_LENGTH) {
    return `El nombre admite máximo ${SUBSCRIBER_TAG_NAME_MAX_LENGTH} caracteres.`;
  }
  if (!SUBSCRIBER_TAG_COLOR_PATTERN.test(draft.color)) {
    return `Escribe el color con el formato #RRGGBB, por ejemplo ${SUBSCRIBER_TAG_DEFAULT_COLOR}.`;
  }
  return null;
}

function assignedCopy(count: number): string {
  return count === 1 ? '1 suscriptor' : `${count} suscriptores`;
}

interface TagFieldsProps {
  idPrefix: string;
  draft: TagDraft;
  disabled: boolean;
  onChange: (draft: TagDraft) => void;
}

/** Nombre, selector de color y su valor hexadecimal editable. */
function TagFields({ idPrefix, draft, disabled, onChange }: TagFieldsProps) {
  const colorValid = SUBSCRIBER_TAG_COLOR_PATTERN.test(draft.color);
  return (
    <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto_8rem] sm:items-end">
      <FormField label="Nombre">
        <Input
          id={`${idPrefix}-name`}
          value={draft.name}
          maxLength={SUBSCRIBER_TAG_NAME_MAX_LENGTH}
          disabled={disabled}
          onChange={(event) => onChange({ ...draft, name: event.target.value })}
        />
      </FormField>
      <FormField label="Color">
        {/* [BLOQUEO-DS] selector de color nativo: el DS no tiene primitive de color. */}
        <input
          id={`${idPrefix}-color`}
          type="color"
          value={colorValid ? draft.color : SUBSCRIBER_TAG_DEFAULT_COLOR}
          disabled={disabled}
          onChange={(event) => onChange({ ...draft, color: event.target.value.toUpperCase() })}
          className="h-11 w-14 cursor-pointer rounded-lg border border-line-control bg-white p-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus dark:bg-dark-surface-3"
        />
      </FormField>
      <FormField label="Código de color">
        <Input
          id={`${idPrefix}-hex`}
          value={draft.color}
          maxLength={7}
          disabled={disabled}
          onChange={(event) => onChange({ ...draft, color: event.target.value.toUpperCase() })}
        />
      </FormField>
    </div>
  );
}

function CreateTagForm({
  disabled,
  onCreated,
}: {
  disabled: boolean;
  onCreated: (tag: SubscriberTag) => void;
}) {
  const idPrefix = useId();
  const [draft, setDraft] = useState<TagDraft>({ name: '', color: SUBSCRIBER_TAG_DEFAULT_COLOR });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const invalid = validateDraft(draft);
    setSuccess('');
    if (invalid) {
      setError(invalid);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const created = await subscriberTagsApi.create({
        name: draft.name.trim(),
        color: draft.color,
      });
      onCreated(created);
      setDraft({ name: '', color: draft.color });
      setSuccess(`Etiqueta «${created.name}» creada.`);
    } catch (createError) {
      setError(subscriberTagErrorMessage(createError));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={(event) => void submit(event)}
      aria-label="Nueva etiqueta"
      className="space-y-3"
    >
      <TagFields
        idPrefix={idPrefix}
        draft={draft}
        disabled={saving || disabled}
        onChange={setDraft}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="lg" disabled={saving || disabled}>
          {saving ? 'Creando…' : 'Crear etiqueta'}
        </Button>
        {draft.name.trim() && SUBSCRIBER_TAG_COLOR_PATTERN.test(draft.color) ? (
          <span className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
            Vista previa:{' '}
            <SubscriberTagChip tag={{ name: draft.name.trim(), color: draft.color }} />
          </span>
        ) : null}
      </div>
      {disabled ? (
        <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
          Llegaste al máximo de {SUBSCRIBER_TAG_CATALOG_MAX} etiquetas.
        </p>
      ) : null}
      {error ? (
        <Alert variant="error" density="compact" icon={<CircleAlert />}>
          <AlertTitle>{error}</AlertTitle>
        </Alert>
      ) : null}
      {success ? (
        <Alert variant="success" density="compact">
          <AlertTitle>{success}</AlertTitle>
        </Alert>
      ) : null}
    </form>
  );
}

function TagRow({
  tag,
  canManage,
  onUpdated,
  onDeleteRequest,
}: {
  tag: SubscriberTag;
  canManage: boolean;
  onUpdated: (tag: SubscriberTag) => void;
  onDeleteRequest: (tag: SubscriberTag) => void;
}) {
  const idPrefix = useId();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<TagDraft>({ name: tag.name, color: tag.color });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function startEditing() {
    setDraft({ name: tag.name, color: tag.color });
    setError(null);
    setEditing(true);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const invalid = validateDraft(draft);
    if (invalid) {
      setError(invalid);
      return;
    }
    const name = draft.name.trim();
    const payload = {
      ...(name !== tag.name ? { name } : {}),
      ...(draft.color !== tag.color.toUpperCase() ? { color: draft.color } : {}),
    };
    if (Object.keys(payload).length === 0) {
      setEditing(false);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      onUpdated(await subscriberTagsApi.update(tag.id, payload));
      setEditing(false);
    } catch (updateError) {
      setError(subscriberTagErrorMessage(updateError));
    } finally {
      setSaving(false);
    }
  }

  if (editing) {
    return (
      <li className="py-3">
        <form
          onSubmit={(event) => void save(event)}
          aria-label={`Editar etiqueta ${tag.name}`}
          className="space-y-3"
        >
          <TagFields idPrefix={idPrefix} draft={draft} disabled={saving} onChange={setDraft} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="lg" disabled={saving}>
              {saving ? 'Guardando…' : 'Guardar'}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="lg"
              disabled={saving}
              onClick={() => setEditing(false)}
            >
              Cancelar
            </Button>
          </div>
          {error ? (
            <Alert variant="error" density="compact" icon={<CircleAlert />}>
              <AlertTitle>{error}</AlertTitle>
            </Alert>
          ) : null}
        </form>
      </li>
    );
  }

  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div className="flex min-w-0 items-center gap-3">
        <SubscriberTagChip tag={tag} />
        <span className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
          {assignedCopy(tag.assignedCount)}
        </span>
      </div>
      {canManage ? (
        <div className="flex gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-label={`Editar etiqueta ${tag.name}`}
            onClick={startEditing}
          >
            Editar
          </Button>
          <Button
            type="button"
            variant="softDestructive"
            size="sm"
            aria-label={`Eliminar etiqueta ${tag.name}`}
            onClick={() => onDeleteRequest(tag)}
          >
            Eliminar
          </Button>
        </div>
      ) : null}
    </li>
  );
}

function DeleteTagDialog({
  tag,
  onClose,
  onDeleted,
  returnFocusFallbackRef,
}: {
  tag: SubscriberTag | null;
  onClose: () => void;
  onDeleted: (tagId: string) => void;
  returnFocusFallbackRef: RefObject<HTMLElement | null>;
}) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
  }, [tag?.id]);

  async function confirm() {
    if (!tag) return;
    setDeleting(true);
    setError(null);
    try {
      await subscriberTagsApi.remove(tag.id);
      onDeleted(tag.id);
    } catch (deleteError) {
      setError(subscriberTagErrorMessage(deleteError));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <ConfirmDialog
      open={tag !== null}
      onOpenChange={(open) => (!open && !deleting ? onClose() : null)}
      title="Eliminar etiqueta"
      description={
        tag
          ? tag.assignedCount > 0
            ? `La etiqueta «${tag.name}» se quitará de ${assignedCopy(tag.assignedCount)}. Esta acción no se puede deshacer.`
            : `La etiqueta «${tag.name}» no está asignada a ningún suscriptor. Esta acción no se puede deshacer.`
          : ''
      }
      confirmLabel="Eliminar etiqueta"
      tone="destructive"
      loading={deleting}
      onConfirm={() => void confirm()}
      returnFocusFallbackRef={returnFocusFallbackRef}
    >
      {error ? (
        <Alert variant="error" density="compact" icon={<CircleAlert />}>
          <AlertTitle>{error}</AlertTitle>
        </Alert>
      ) : null}
    </ConfirmDialog>
  );
}

type LoadState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; data: SubscriberTag[] };

function sortByName(tags: SubscriberTag[]): SubscriberTag[] {
  return [...tags].sort((left, right) => left.name.localeCompare(right.name, 'es'));
}

export function SubscriberTagsSettingsClient() {
  const { hasPermission } = usePermissions();
  const canRead = hasPermission(AccessPermissionKey.CRM_SUBSCRIBERS_TAGS_READ);
  const canManage = hasPermission(AccessPermissionKey.CRM_SUBSCRIBERS_TAGS_MANAGE);
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [toDelete, setToDelete] = useState<SubscriberTag | null>(null);
  const [notice, setNotice] = useState('');
  const listTitleRef = useRef<HTMLHeadingElement>(null);

  const load = useCallback(async () => {
    setState({ status: 'loading' });
    try {
      setState({ status: 'ready', data: await subscriberTagsApi.list() });
    } catch {
      setState({ status: 'error' });
    }
  }, []);

  useEffect(() => {
    if (canRead) void load();
  }, [canRead, load]);

  function updateList(change: (tags: SubscriberTag[]) => SubscriberTag[]) {
    setState((current) =>
      current.status === 'ready'
        ? { status: 'ready', data: sortByName(change(current.data)) }
        : current,
    );
  }

  if (!canRead) {
    return (
      <div className="space-y-6">
        <PageHeader title={PAGE_TITLE} subtitle={PAGE_SUBTITLE} />
        <Alert variant="warning" icon={<TriangleAlert />}>
          <AlertTitle>No tienes acceso a esta sección</AlertTitle>
          <AlertDescription>
            Pide a un administrador que te dé acceso a la información de suscriptores.
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  const tags = state.status === 'ready' ? state.data : [];
  const catalogFull = tags.length >= SUBSCRIBER_TAG_CATALOG_MAX;

  return (
    <div className="space-y-6">
      <PageHeader title={PAGE_TITLE} subtitle={PAGE_SUBTITLE} />

      {canManage ? (
        <Panel title="Nueva etiqueta">
          <CreateTagForm
            disabled={catalogFull}
            onCreated={(tag) => updateList((current) => [...current, tag])}
          />
        </Panel>
      ) : (
        <Alert variant="neutral" icon={<Info />}>
          <AlertTitle>Solo lectura</AlertTitle>
          <AlertDescription>
            Tu acceso a las etiquetas es de solo lectura. Solicita a una persona administradora el
            acceso para gestionarlas.
          </AlertDescription>
        </Alert>
      )}

      <Panel title="Etiquetas" titleRef={listTitleRef}>
        {notice ? (
          <Alert variant="success" density="compact" className="mb-3">
            <AlertTitle>{notice}</AlertTitle>
          </Alert>
        ) : null}
        {state.status === 'loading' ? (
          <div className="space-y-2" aria-busy="true">
            <span role="status" className="sr-only">
              Cargando etiquetas…
            </span>
            <SkeletonBlock className="h-10" />
            <SkeletonBlock className="h-10" />
          </div>
        ) : null}
        {state.status === 'error' ? (
          <Alert
            variant="error"
            icon={<CircleAlert />}
            action={
              <Button type="button" variant="secondary" onClick={() => void load()}>
                Reintentar
              </Button>
            }
          >
            <AlertTitle>No pudimos cargar las etiquetas.</AlertTitle>
            <AlertDescription>Reintenta en unos minutos.</AlertDescription>
          </Alert>
        ) : null}
        {state.status === 'ready' && tags.length === 0 ? (
          <EmptyState
            variant="block"
            icon={<Tags />}
            title="Aún no hay etiquetas"
            message={
              canManage
                ? 'Crea la primera para empezar a marcar suscriptores.'
                : 'Cuando un administrador cree etiquetas, aparecerán aquí.'
            }
          />
        ) : null}
        {state.status === 'ready' && tags.length > 0 ? (
          <ul aria-label="Etiquetas de suscriptor" className="divide-y divide-line-subtle">
            {tags.map((tag) => (
              <TagRow
                key={`${tag.id}-${tag.updatedAt}`}
                tag={tag}
                canManage={canManage}
                onUpdated={(updated) => {
                  setNotice('');
                  updateList((current) =>
                    current.map((item) => (item.id === updated.id ? updated : item)),
                  );
                }}
                onDeleteRequest={(target) => {
                  setNotice('');
                  setToDelete(target);
                }}
              />
            ))}
          </ul>
        ) : null}
      </Panel>

      <DeleteTagDialog
        tag={toDelete}
        returnFocusFallbackRef={listTitleRef}
        onClose={() => setToDelete(null)}
        onDeleted={(tagId) => {
          const name = toDelete?.name ?? '';
          setToDelete(null);
          updateList((current) => current.filter((item) => item.id !== tagId));
          setNotice(`Etiqueta «${name}» eliminada.`);
        }}
      />
    </div>
  );
}
