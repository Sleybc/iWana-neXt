import type { ReactNode, Ref } from 'react';
import { AUTH_FORM_INTRO_EYEBROW_CLASS } from '@iwana/ui';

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
      {eyebrow ? <p className={AUTH_FORM_INTRO_EYEBROW_CLASS}>{eyebrow}</p> : null}
      <Heading
        ref={titleRef}
        tabIndex={titleRef ? -1 : undefined}
        className="mb-2 text-2xl font-bold wrap-break-word text-iwana-primary sm:text-3xl focus:outline-none dark:text-white"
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
