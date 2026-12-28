---
name: systematic-debugging
description: "Causa raíz antes de proponer un arreglo. Usar cuando hay un bug, un test rojo o un comportamiento inesperado. No usar para clasificar fallos de Playwright (→ subagente e2e-triage)."
---

# Depuración sistemática

## Principio

Se arregla la causa, no el síntoma. Un arreglo propuesto sin entender por qué falla suele tapar el problema y crear otro; por eso la investigación va antes que el cambio. El rigor se ajusta al caso: un error cuyo mensaje señala la línea se resuelve en minutos, pero pasando por la causa.

## 1. Investigar la causa

- **Leer el error completo:** mensaje, stack trace, archivo y línea. A menudo trae la respuesta.
- **Reproducirlo:** los pasos exactos y si ocurre siempre. Si no se reproduce, se reúnen más datos; no se adivina.
- **Ver qué cambió:** diff, commits recientes, dependencias, configuración, entorno.
- **En sistemas de varias capas** (CI → build → despliegue; API → servicio → base de datos): registrar qué entra y qué sale en cada frontera, correr una vez y ubicar la capa que falla antes de investigar dentro de ella.
- **Si el valor malo viene de lejos:** rastrearlo hacia atrás hasta su origen y arreglar ahí. Técnica completa en [`root-cause-tracing.md`](root-cause-tracing.md).

## 2. Comparar con lo que funciona

Buscar en el repo código parecido que sí funciona y listar las diferencias, sin descartar ninguna por pequeña. Si se sigue un patrón de referencia, leerlo entero antes de adaptarlo.

## 3. Una hipótesis a la vez

Enunciarla («la causa es X porque Y») y probarla con el cambio más chico posible, una variable por vez. Si no se confirma, se formula otra; no se apilan arreglos encima. Si algo no se entiende, se dice.

## 4. Arreglar

1. Una prueba que reproduzca el fallo antes del arreglo (`testing-patterns` → `references/prueba-primero.md`), o un script puntual si no hay marco de pruebas.
2. Un solo cambio que ataque la causa, sin mejoras de paso.
3. Comprobar que la prueba pasa, que no se rompió otra y que el síntoma original desapareció (`verification-before-completion`).

## Cuándo detenerse

Si tres arreglos seguidos fallan, o cada arreglo destapa un problema nuevo en otro lugar, el defecto probablemente es de diseño y no de implementación. Se detiene la búsqueda y se plantea al usuario si el patrón es correcto antes de intentar un cuarto.

Son señales de haber saltado la investigación: proponer un arreglo sin haber reproducido el fallo, cambiar varias cosas a la vez, o no poder explicar por qué el cambio funcionaría. Ante cualquiera, se vuelve al paso 1.

## Si no hay causa raíz

Cuando la investigación muestra que el fallo es ambiental, de sincronización o externo: documentar lo investigado, agregar el manejo que corresponda (reintento, timeout, mensaje de error) y dejar registro para la próxima vez. Antes de concluirlo, revisar si la investigación quedó incompleta.

## Técnicas de apoyo

- [`root-cause-tracing.md`](root-cause-tracing.md) — rastrear un fallo hacia atrás por la pila de llamadas.
- [`defense-in-depth.md`](defense-in-depth.md) — validar en varias capas una vez hallada la causa.
- [`condition-based-waiting.md`](condition-based-waiting.md) — reemplazar esperas fijas por espera de una condición.
