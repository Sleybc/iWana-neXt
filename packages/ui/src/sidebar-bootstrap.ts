/**
 * Constantes del menú lateral que consume un Server Component (`<head>` del layout raíz).
 * Sin `'use client'` a propósito: importar un valor de un módulo cliente desde el servidor entrega una
 * referencia cliente, no el string, y el `<head>` pasa a depender de los chunks de la ruta (React #418).
 * Mismo patrón que `theme-bootstrap.ts`.
 */

/** Preferencia de interfaz, no un token (ADR-081). Es la clave que ya usa el portal. */
export const SIDEBAR_COLLAPSED_STORAGE_KEY = 'iwana-portal-sidebar-collapsed';

/**
 * Script en línea para el `<head>` (mismo patrón que `THEME_BOOTSTRAP_SCRIPT`): fija `data-nav` antes
 * del primer pintado. Solo escribe `data-nav`; el `<html>` lleva `suppressHydrationWarning`.
 */
export const SIDEBAR_NAV_BOOTSTRAP_SCRIPT = `(function(){var d=document.documentElement;try{d.setAttribute('data-nav',localStorage.getItem('${SIDEBAR_COLLAPSED_STORAGE_KEY}')==='true'?'collapsed':'expanded')}catch(e){d.setAttribute('data-nav','expanded')}})();`;
