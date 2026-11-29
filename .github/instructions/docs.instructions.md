---
applyTo: "docs/**,*.md"
---

# Documentation Instructions

Referencia maestra: `AGENTS.md`.

- Cada documento mayor: titulo, version, estado, fecha.
- Estados de un ADR: solo `Aprobado`, `En revisión`, `Propuesto` o `Superado` (`AGENTS.md` → Documentation Rules). Un ADR nuevo nace `Propuesto`; los ADR históricos conservan el estado que tienen. Un ADR sustituido en parte sigue `Aprobado` y lleva bajo el estado la línea `Superado parcialmente por ADR-NNN §…`.
- Estados de los demás documentos: Borrador → En revisión → Aprobado (o `Vigente`, en perfiles y documentos vivos) → `Superado` (lo reemplaza otra versión o documento) o `Deprecado` (se retira sin reemplazo). Una versión reemplazada conserva su archivo y lleva bajo el título `> **Superado por** [<sucesor>](<ruta>).` (decisión del 2026-11-29, auditoría de `docs/`).
- PRDs finales en modo Architect, max 10 secciones estandar.
- ADR obligatorio si cambia stack, boundary, patron de integracion o seguridad.
- Markdown + Mermaid para diagramas.
- Referencias con paths relativos.
- Sin PII, credenciales ni tokens en documentacion.
- Todo prompt se guarda en `docs/prompts/`, sin excepcion — ejecucion por fase (`PROMPT-{MODULO}-{FASE}-v{VERSION}.md`) y operativo reutilizable (`PROMPT-OPERATIVO-{NOMBRE}-v{VERSION}.md`). La regla maestra vive en `AGENTS.md` → Documentation Rules; aqui solo se refuerza, porque el `applyTo` de este archivo no alcanza a quien escribe fuera de `docs/`.
- Todo prompt de ejecucion por fase debe basarse en `docs/prompts/TEMPLATE-PROMPT-EJECUCION-FASE-MODULO.md`.
- Todo prompt generado debe vincular plantilla base y artefactos de entrada obligatorios.
- Los informes de ejecucion y correccion se mantienen como documento vivo: se actualizan, no se duplican.
- Convencion de nombre documental: `{TIPO}-{MODULO}-{FASE}-v{VERSION}.md`. Un documento vivo (runbook, perfil, PRD con «Ruta estable») puede subir de version en sitio: el sufijo del nombre es el de su alta y la version vigente es la de su cabecera, que lo declara en una linea «Ruta estable».
- Escribir solo lo necesario: escalera documental de `AGENTS.md` → «Escritura mínima».
