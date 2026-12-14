import type { ReactNode, Ref } from 'react';

interface AuthIntroProps {
  title: ReactNode;
  description?: ReactNode;
  eyebrow?: ReactNode;
  /** Nivel del título; `h1` salvo que la pantalla ya tenga uno. */
  as?: 'h1' | 'h2';
  /** Para dar el foco al título al cambiar de estado (queda con `tabIndex=-1`). */
  titleRef?: Ref<HTMLHeadingElement>;
}

/** Encabezado de las pantallas de acceso: una sola receta para título, apoyo y rótulo previo. */
export function AuthIntro({
  title,
  description,
  eyebrow,
  as: Heading = 'h1',
  titleRef,
}: AuthIntroProps) {
  return (
    <>
      {eyebrow ? (
        <p className="mb-3 text-[11px] font-semibold uppercase tracking-[0.22em] text-iwana-secondary-700 dark:text-iwana-secondary-400">
          {eyebrow}
        </p>
      ) : null}
      <Heading
        ref={titleRef}
        tabIndex={titleRef ? -1 : undefined}
        className="mb-2 text-3xl font-bold text-iwana-primary focus:outline-none dark:text-white"
      >
        {title}
      </Heading>
      {description ? (
        <p className="text-base text-iwana-neutral-800 dark:text-iwana-neutral-300">
          {description}
        </p>
      ) : null}
    </>
  );
}
