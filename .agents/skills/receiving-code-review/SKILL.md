---
name: receiving-code-review
description: "Procesar el feedback de una revisión con rigor técnico: verificar antes de implementar, sin acuerdo performativo. Usar cuando llegan comentarios o hallazgos de una revisión, sobre todo si son confusos o dudosos. No usar para pedir la revisión (→ requesting-code-review)."
---

# Recibir una revisión de código

## Principio

Un hallazgo de revisión es una afirmación técnica sobre el código: se verifica contra el repo antes de implementarlo. El revisor puede no tener el contexto completo, y aplicar un hallazgo equivocado introduce un defecto con apariencia de mejora.

## Cómo se procesa

1. Lee todos los hallazgos antes de tocar nada. Varios pueden estar relacionados.
2. Si alguno no se entiende, pregunta antes de implementar cualquiera: entender a medias lleva a implementar mal.
3. Verifica cada uno contra el código: ¿es correcto para este repo?, ¿rompe algo que funciona?, ¿hay una razón para la implementación actual (un ADR, una compatibilidad, una decisión del usuario)?
4. Responde con el resultado: qué se corrige, qué se objeta y por qué, qué no se pudo verificar.
5. Implementa en este orden: bloqueantes (roturas, seguridad), arreglos simples, arreglos complejos. Verifica que no haya regresiones al terminar.

## Según quién lo dice

- **El usuario:** se implementa una vez entendido. Si el alcance no está claro, se pregunta.
- **Un revisor, humano o agente:** es una sugerencia a evaluar. Si choca con una decisión previa del usuario o con un ADR, se detiene y se consulta al usuario.

## Cuándo objetar

Objeta con razones técnicas, citando el código o la prueba que lo muestra, cuando el hallazgo:

- rompe funcionalidad existente o es incorrecto para este stack;
- pide construir algo que nadie usa (comprueba el uso con una búsqueda antes de «implementarlo bien»);
- ignora una razón de compatibilidad o una decisión de arquitectura vigente.

Si no puedes verificarlo, dilo: qué falta para comprobarlo y qué propones mientras tanto. Si objetaste y estabas equivocado, corrígelo en una línea y sigue.

## Cómo responder

Responde con el hecho, no con cortesía: «Corregido: <qué cambió>» o «No aplica: <razón>». Las frases de acuerdo o de agradecimiento no le dicen al revisor si el hallazgo se verificó.

En GitHub, la respuesta a un comentario en línea va en su hilo (`gh api repos/{owner}/{repo}/pulls/{pr}/comments/{id}/replies`), no como comentario general del PR.
