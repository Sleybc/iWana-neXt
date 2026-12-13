import { screen, within } from '@testing-library/react';

/**
 * Acota las consultas a la primera tabla del listado. jsdom no evalúa `md:hidden`, así que la
 * tabla y su `DataList` bajo `md` se pintan a la vez: sin acotar, cada texto y acción sale duplicado.
 */
export const inTable = () => within(screen.getAllByRole('table')[0]!);

/** Variante para listados que cargan por la red: espera a que la tabla exista. */
export const findInTable = async () => within((await screen.findAllByRole('table'))[0]!);
