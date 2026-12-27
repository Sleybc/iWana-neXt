export type LiveSentencePart = string | { value: string; changed?: boolean };

/** Frase viva (spec MOD00 2026-12-26 §6): no es región viva; lo cambiado se subraya. */
export function LiveSentence({ parts }: { parts: readonly LiveSentencePart[] }) {
  return (
    <p className="rounded-xl bg-iwana-surface-soft p-3 text-sm leading-6 text-iwana-neutral-800 dark:bg-dark-surface-3 dark:text-iwana-neutral-300">
      {parts.map((part, index) =>
        typeof part === 'string' ? (
          part
        ) : (
          <strong
            key={index}
            data-changed={part.changed || undefined}
            className="font-semibold data-[changed]:underline data-[changed]:decoration-2 data-[changed]:underline-offset-4"
          >
            {part.value}
          </strong>
        ),
      )}
    </p>
  );
}
