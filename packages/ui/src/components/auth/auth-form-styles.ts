/**
 * Receta visual de las pantallas de acceso (lámina aprobada 2026-12-20), aplicada por className
 * sobre las primitives Button e Input. Las variantes de alto de ventana (900 y 800 px) son la
 * compactación de la lámina. Las clases van literales: Tailwind no ve las que se arman con plantillas.
 */
export const AUTH_FORM_PANEL_PREMIUM_CLASS = `rounded-[30px] border border-white/70 bg-white/95 p-8 shadow-iwana-lg lg:p-10 lg:[@media(max-height:900px)]:px-9 lg:[@media(max-height:900px)]:py-8 lg:[@media(max-height:800px)]:py-7 dark:border-dark-border dark:bg-dark-surface-2 dark:shadow-none`;

/** Separación entre campos del formulario. */
export const AUTH_FORM_STACK_CLASS = `flex flex-col gap-5 lg:[@media(max-height:900px)]:gap-4 lg:[@media(max-height:800px)]:gap-3.5`;

/**
 * Fondo y borde de los controles, también para `Textarea`. El borde de error va con `aria-invalid:`
 * porque el `className` pisa el borde de error de la primitive.
 */
export const AUTH_FORM_CONTROL_SURFACE_CLASS =
  'border-iwana-neutral-200 bg-iwana-surface-soft hover:border-iwana-neutral-400 placeholder:text-iwana-neutral-700 aria-invalid:border-error-600 aria-invalid:hover:border-error-600 dark:border-dark-border-2 dark:hover:border-iwana-neutral-700 dark:placeholder:text-iwana-neutral-400 dark:aria-invalid:border-error-400 dark:aria-invalid:hover:border-error-400';

/** Campo de 56 px (52 con ventana baja). */
export const AUTH_FORM_FIELD_CLASS = `h-14 px-4 text-base pointer-coarse:h-14 pointer-coarse:text-base lg:[@media(max-height:900px)]:h-13 ${AUTH_FORM_CONTROL_SURFACE_CLASS}`;
export const AUTH_FORM_FIELD_ICON_CLASS = `${AUTH_FORM_FIELD_CLASS} pl-12`;
// El botón del ojo es de la primitive: se ensancha a 44 px por selector de hermano y conserva su
// esquina de 16 px (el `ghost icon` de la primitive es un círculo desde v2.53, §3.1).
const EYE_BUTTON = '[&~button]:size-11 [&~button]:rounded-xl [&~button_svg]:size-5';
export const AUTH_FORM_FIELD_PASSWORD_CLASS = `${AUTH_FORM_FIELD_CLASS} pr-13 ${EYE_BUTTON}`;
export const AUTH_FORM_FIELD_ICON_PASSWORD_CLASS = `${AUTH_FORM_FIELD_ICON_CLASS} pr-13 ${EYE_BUTTON}`;
/** Para `startIconClassName`: icono de 20 px en el tono oscuro de la lámina. */
export const AUTH_FORM_FIELD_ICON_SLOT_CLASS =
  'left-4 text-iwana-neutral-700 dark:text-iwana-neutral-400 [&_svg]:size-5';

/**
 * Fila de contraseña: el enlace va después del campo en el DOM. Bajo `sm` queda debajo del campo,
 * alineado a la derecha, para que la fila nunca ensanche la columna; desde `sm` la cuadrícula lo sube
 * a la línea de la etiqueta. Exige que el `FormField` (o el contenedor de `Input`) lleve `contents`.
 */
export const AUTH_FORM_FORGOT_ROW_CLASS =
  'grid grid-cols-[minmax(0,1fr)] items-center gap-x-3 gap-y-2 sm:grid-cols-[minmax(0,1fr)_auto] [&_label]:pb-0 sm:[&_label~*]:col-span-2';
export const AUTH_FORM_FORGOT_LINK_CLASS =
  'justify-self-end font-semibold sm:col-start-2 sm:row-start-1 sm:pointer-coarse:-my-2.5 text-iwana-secondary-800 dark:text-iwana-secondary-400';

/**
 * Forma de los botones del acceso (contrato DS §3.1, v2.53): la primitive es una píldora con peso 600
 * y sombra en `primary`; el acceso conserva `rounded-xl`, sin sombra y `font-medium` como antes de v2.53.
 */
const AUTH_FORM_BUTTON_SHAPE = 'rounded-xl font-medium shadow-none';

/** Botón principal: lima con texto azul noche, igual en claro y oscuro. */
export const AUTH_FORM_PRIMARY_BUTTON_CLASS = `${AUTH_FORM_BUTTON_SHAPE} mt-1 h-auto min-h-14 w-full gap-2.5 py-2 text-center whitespace-normal bg-iwana-secondary text-lg font-bold text-iwana-primary hover:bg-iwana-secondary-400 active:scale-[0.99] active:bg-iwana-secondary-600 pointer-coarse:h-auto lg:[@media(max-height:900px)]:min-h-13 dark:bg-iwana-secondary dark:text-iwana-primary dark:hover:bg-iwana-secondary-400 dark:active:bg-iwana-secondary-600 [&_svg]:size-5`;

/**
 * `secondary` bajo el acceso: forma y borde de antes de v2.53 (la primitive pasó el borde a
 * `iwana-primary` al 25 %). Sin alto: el que no comparte fila con el principal mide lo de la primitive.
 */
export const AUTH_FORM_SECONDARY_SHAPE_CLASS = `${AUTH_FORM_BUTTON_SHAPE} border-iwana-primary-300`;

/** Botón secundario que comparte fila con el principal: mismo alto. */
export const AUTH_FORM_SECONDARY_BUTTON_CLASS = `${AUTH_FORM_SECONDARY_SHAPE_CLASS} h-14 pointer-coarse:h-14 lg:[@media(max-height:900px)]:h-13`;

export const AUTH_FORM_SECURE_FOOTER_CLASS = `mt-5 flex flex-col items-center gap-2 border-t border-iwana-neutral-200 pt-4 text-center lg:[@media(max-height:900px)]:mt-4 lg:[@media(max-height:900px)]:pt-3 dark:border-dark-border`;

/** Panel de marca, igual en portal y web. */
export const AUTH_FORM_ASIDE_CLASS = `relative hidden gap-8 border-r border-white/10 text-white lg:flex lg:flex-col lg:justify-between lg:p-12 lg:[@media(max-height:900px)]:px-11 lg:[@media(max-height:900px)]:py-9`;
export const AUTH_FORM_ASIDE_EYEBROW_CLASS =
  'mb-3 text-[11px] font-semibold uppercase tracking-[0.22em] text-iwana-secondary-300';
export const AUTH_FORM_ASIDE_TITLE_CLASS =
  'max-w-xl text-[40px] font-bold leading-[1.2] tracking-[-0.025em] text-white';
export const AUTH_FORM_ASIDE_ACCENT_CLASS = 'block text-iwana-secondary-300';
export const AUTH_FORM_ASIDE_LEAD_CLASS =
  'mt-5 max-w-md text-base leading-relaxed text-iwana-neutral-300';
export const AUTH_FORM_ASIDE_COPY_CLASS = 'text-sm text-iwana-neutral-300';

/** Rótulo previo al título de la tarjeta. */
export const AUTH_FORM_INTRO_EYEBROW_CLASS =
  'mb-3 text-[11px] font-semibold uppercase tracking-[0.22em] text-iwana-secondary-700 dark:text-iwana-secondary-400';
