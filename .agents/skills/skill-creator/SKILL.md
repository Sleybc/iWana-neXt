---
name: skill-creator
description: "Crear, cambiar, fusionar o dar de baja una skill del catálogo con las reglas de INDEX, MANIFEST y sync:skills. Usar cuando se toca .agents/skills/ o una skill no dispara cuando debe. No usar para documentos de docs/ (→ docs-architect) ni para subagentes de rol (→ .claude/agents/ y pnpm sync:agents)."
---

# Skills del catálogo

## Antes de crear una

1. ¿El caso se repite y el agente falla sin ayuda? Si sin la skill ya lo hace bien, no hace falta.
2. ¿Lo cubre otra skill, un subagente, un hook o `AGENTS.md`? Cambia ese en vez de sumar otra: hay una primaria por intención.
3. Pasa la **política de admisión estricta** de `.agents/skills/INDEX.md`: caso recurrente, relación con el catálogo y prioridad.

## Dónde vive

- Se edita solo `.agents/skills/<nombre>/SKILL.md`, con `references/` y `scripts/` si hacen falta.
- `.claude/skills/` es generado: no se edita ni se copia contenido allí. El hook `sync-surfaces` lo regenera al editar con `Edit` o `Write`; si escribiste por terminal, corre `pnpm sync:skills`.
- El frontmatter lleva `name` (igual a la carpeta) y `description`.

## Descripción

Es lo único que se carga en todas las sesiones, y decide si la skill dispara.

- Formato: qué cubre, «Usar cuando…» y «No usar para… (→ otra skill)». Hasta unas 60 palabras, en tercera persona. Claude Code la recorta si la lista completa no cabe: lo importante va al principio.
- Usa las palabras de quien pide o las del error, no una teoría del dominio.
- No resume el procedimiento: si lo resume, el agente sigue la descripción y no lee el cuerpo.

## Cuerpo

- **Solo lo que este repo hace distinto:** rutas, comandos, controles que fallan, decisiones y errores que ya costaron. Lo que el modelo ya sabe sobra.
- **Cada afirmación se comprueba contra el código al escribirla.** Un dato falso es peor que ninguno, porque se obedece.
- Sin conteos, números de línea ni estados que caduquen. Cita un archivo real como modelo antes que un ejemplo inventado.
- Tenancy, PII, stack y `pnpm` viven en `AGENTS.md`: se citan, no se copian. Las fuentes se enlazan.
- Explica el porqué: funciona mejor que las mayúsculas.
- Si crece, deja el cuerpo corto y lleva el detalle a `references/`, diciendo cuándo leer cada archivo.
- **Skill de disciplina** (una regla que se tiende a saltar): nombra el atajo exacto que prohíbe, responde las excusas que de verdad se vieron y di cuál es la excepción legítima.

## Probar

Dos o tres peticiones escritas como las haría el usuario, en una sesión nueva: que dispare, que no
dispare donde no toca y que el resultado mejore el de no tenerla. Para medir con evals o comparar
versiones sirve de apoyo `anthropic-skills:skill-creator` (solo Claude Code); las reglas de aquí prevalecen.

## Alta, cambio, fusión o baja

1. **Fusión:** lo único de la absorbida pasa a la sucesora (a `references/` si es largo), que conserva su nombre.
2. **Baja:** la carpeta sale del disco. No hay archivo local.
3. Actualiza `INDEX.md` (versión, listas y tablas), `MANIFEST.json`, `README.md`, `skills-lock.json` si figura allí, y `docs/informes/INFORME-SISTEMA-SKILLS-AUDITORIA-v1.0.md`.
4. Corrige las citas vigentes. Los planes, prompts, informes y ADR históricos no se reescriben: se leen con las tablas de INDEX.

```bash
git grep -n '<nombre>' -- AGENTS.md .agents .claude/agents .github docs/roles docs/runbooks docs/quality skills-lock.json
pnpm sync:skills && pnpm sync:skills:check
pnpm audit:adr-citations
```
