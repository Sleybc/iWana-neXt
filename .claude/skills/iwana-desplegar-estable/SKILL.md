---
# GENERADO por scripts/sync-skills.mjs desde .agents/skills/iwana-desplegar-estable/SKILL.md — no editar a mano.
name: iwana-desplegar-estable
description: "Actualiza el entorno estable de la LAN a un commit local con scripts/lan/desplegar-estable.mjs: prepara sin tocar lo que corre, cambia con copia verificada, comprueba con CA-11, deja acta y sabe revertir. Usar cuando el usuario pide desplegar o actualizar el estable. No usar para producción (exige G7), para commitear o publicar (→ iwana-checkpoint-commit) ni sin esa petición expresa."
disable-model-invocation: true
metadata:
  category: workflow
  triggers: desplegar al estable, actualizar el estable, entorno estable, release LAN, revertir el estable, acta de despliegue, CA-11 remoto
---

# iwana-desplegar-estable

Esta skill vive en el catálogo común `.agents/skills/` (gobernado por `.agents/skills/INDEX.md`).

Antes de actuar, lee completo y aplica **`.agents/skills/iwana-desplegar-estable/SKILL.md`**. Sus rutas relativas
(`references/`, `scripts/`, `assets/`) se resuelven desde `.agents/skills/iwana-desplegar-estable/`.
