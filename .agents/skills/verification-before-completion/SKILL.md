---
name: verification-before-completion
description: "Evidencia fresca antes de afirmar que algo está terminado o arreglado en UI, CI, build o comportamiento. Usar cuando se va a declarar un trabajo completo, antes de commitear o abrir un PR. No usar para afirmaciones sobre pruebas (→ iwana-test-evidence)."
---

# Verificación antes de dar algo por terminado

> **En iWana neXt:** toda afirmación sobre pruebas (verdes, conteo de suites/tests, cobertura) se verifica con `iwana-test-evidence` (corrida sin caché de Turbo y conteo real). Esta skill cubre el resto: UI, CI, build, comportamiento y requisitos.

## Principio

Una afirmación de estado («pasa», «está arreglado», «quedó completo») se apoya en evidencia obtenida después del último cambio. El usuario decide con lo que se le reporta: un «listo» sin comprobar le traslada el costo de descubrir que no lo estaba.

## Cómo se aplica

1. Identifica la orden o la observación que prueba la afirmación.
2. Ejecútala completa, lee la salida y el código de salida.
3. Reporta el resultado con su evidencia: la orden, el conteo, lo que se vio. Si no confirma la afirmación, reporta el estado real.

Se verifica una vez, al terminar, sobre el estado final. Una verificación sigue vigente mientras nada de lo que cubre haya cambiado: no se repite por rutina. Si algo no se pudo verificar, se dice cuál y por qué, en lugar de darlo por bueno.

## Qué prueba cada afirmación

| Afirmación | Evidencia que la sostiene | No alcanza |
| --- | --- | --- |
| Las pruebas pasan | `iwana-test-evidence`: conteo real, sin caché | Una corrida anterior, la caché de Turbo |
| Lint limpio | Salida del linter con 0 errores | Una revisión parcial |
| El build compila | La orden de build con salida 0 | Que el linter pase |
| El bug está arreglado | El síntoma original ya no se reproduce | Que el código cambió |
| La prueba de regresión sirve | Falla sin el arreglo y pasa con él | Que pasa una vez |
| El subagente terminó | El diff en el árbol de trabajo y su verificación | El reporte del subagente |
| Los requisitos se cumplen | Cada requisito del plan o la spec cotejado | Que las pruebas pasen |

## Trabajo delegado

El reporte de un subagente o de otra sesión es un dato, no una prueba. Antes de trasladarlo al usuario, revisa el diff y vuelve a correr la comprobación que sostiene la afirmación, o di que no la repetiste.

## Cuándo aplica

Antes de declarar terminado un trabajo, de commitear, de abrir un PR o de cerrar una fase. No aplica a un avance intermedio que se reporta como tal.
