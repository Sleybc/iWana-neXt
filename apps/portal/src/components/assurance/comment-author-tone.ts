import { cn, toneSurfaceVariants, toneTextVariants, type Tone } from '@iwana/ui';

/**
 * Tono por persona en el hilo de comentarios: quien lee distingue de un vistazo quién escribió
 * cada uno. El tono se asigna por orden de aparición, así dos personas de un mismo hilo nunca
 * comparten color mientras haya tonos libres. El color acompaña al nombre, no lo reemplaza.
 */
export interface CommentAuthorTone {
  /** Círculo de iniciales. */
  mark: string;
  /** Borde izquierdo de la tarjeta del comentario. */
  border: string;
}

/**
 * Tonos de primitive (`Tone.ts`): primario, neutro y éxito. `warning` y `error` quedan fuera
 * porque en Mesa de ayuda significan «el plazo» (contrato §3.36), no una persona.
 */
const AUTHOR_TONES: ReadonlyArray<{ tone: Tone; border: string }> = [
  { tone: 'primary', border: 'border-l-iwana-primary dark:border-l-iwana-primary-300' },
  { tone: 'success', border: 'border-l-success-500 dark:border-l-success-500' },
  { tone: 'neutral', border: 'border-l-iwana-neutral-400 dark:border-l-iwana-neutral-500' },
];

export const COMMENT_AUTHOR_TONES: readonly CommentAuthorTone[] = AUTHOR_TONES.map(
  ({ tone, border }) => ({
    mark: cn(toneSurfaceVariants({ tone }), toneTextVariants({ tone })),
    border,
  }),
);

/** Índice de tono por persona, según el orden en que aparece en el hilo. */
export function buildCommentAuthorTones(authorIds: readonly string[]): Map<string, number> {
  const tones = new Map<string, number>();
  for (const authorId of authorIds) {
    if (!tones.has(authorId)) tones.set(authorId, tones.size % COMMENT_AUTHOR_TONES.length);
  }
  return tones;
}

/** Clave de tono de un comentario: el cliente es una sola «persona»; el personal, por usuario. */
export function commentAuthorToneKey(comment: {
  authorKind: 'STAFF' | 'CUSTOMER';
  authorUserId: string | null;
}): string {
  return comment.authorKind === 'CUSTOMER' ? 'customer' : (comment.authorUserId ?? '');
}
