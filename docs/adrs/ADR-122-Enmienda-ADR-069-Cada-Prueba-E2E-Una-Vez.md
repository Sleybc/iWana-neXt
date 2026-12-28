# ADR-122: Cada prueba E2E del portal corre una vez (enmienda de ADR-069 §Decisión 2)

**Versión:** 1.0
**Estado:** Aprobado (CTO, 2026-12-28)
**Fecha:** 2026-12-28
**Autor:** AI-EM-ARCH
**Módulos:** plataforma transversal — CI y gate G6.5
**Relacionado:** [ADR-069](ADR-069-Gates-G6.5-Merge-Readiness.md) · [ADR-107](ADR-107-Publicacion-por-Lotes-y-G6.5-Asincrono.md) · [plan](../plans/2026-12-28-ci-e2e-sin-repeticion.md)

## Contexto

El CI corre dos veces 1.250 pruebas de navegador del portal: en «E2E portal», con red simulada, y en «E2E operativo R4.1», con la API real. R4.1 solo aporta 78 propias. Desde el 2026-12-27 la corrida dura 34,5 min de mediana. En 98 publicaciones de diciembre, la repetición dio 3 rojos que el otro trabajo no vio, los tres por carreras de tiempo; uno señaló un defecto real (`3e6400d9`).

G6.5 exige `execution-orders-e2e`, no `e2e-portal`, y el mínimo de pruebas aprobadas solo lo vigila R4.1. Quitar la repetición sin tocar el gate dejaría las pruebas simuladas fuera de G6.5.

## Decisión

1. Cada prueba E2E del portal corre una vez: con la API real si la necesita y con red simulada si no.
2. G6.5 exige una corrida Linux verde, identificada por SHA, de `production-images`, `execution-orders-e2e` con su agregador `e2e-operativo-gate`, y `e2e-portal` con su agregador `e2e-portal-gate`.
3. Una prueba omitida en «E2E portal» solo es válida si su spec está asignada a R4.1. Ahí tiene que pasar o estar declarada con su motivo.
4. Los mínimos de aprobadas de los dos agregadores viven en `e2e/r41-shards.json`. Cambiarlos exige escribir el motivo en el mismo archivo.

El resto de ADR-069 y ADR-107 no cambia: cero fallidas, cero inestables, sin reintentos y una corrida por SHA publicado.

## Consecuencias

- El CI baja a unos 17 min de mediana, según una simulación con 14 corridas reales.
- Las pruebas simuladas dejan de correr con una API real detrás. No comprobaban nada contra ella (dictamen de `sr-qa` en el plan §6), pero la segunda pasada con carga destapaba carreras de tiempo. La sustituye una pasada semanal con CPU limitada, que no bloquea.
- 19 pruebas simuladas que comparten archivo con pruebas reales siguen corriendo en los dos trabajos.
- Una spec simulada nueva ya no se asigna a una parte: solo sube el conteo `portal.specs`. Una con API real sí se asigna.

## Alternativas descartadas

| Alternativa                                | Motivo                                                                |
| ------------------------------------------ | --------------------------------------------------------------------- |
| Solo repartir «E2E portal» en 4 partes     | Baja a 23 min y conserva la repetición                                |
| Bajar el mínimo de R4.1 sin más            | Nadie notaría que faltan pruebas simuladas                            |
| Saltar E2E por áreas (ADR-118 (propuesto)) | Con los pushes medidos ahorra poco, y es compatible con esta decisión |
