# Claude Code bootstrap — iWana neXt

`AGENTS.md` es la fuente maestra de gobernanza y prevalece sobre este archivo.
Claude Code es un asistente activo, al mismo nivel que OpenCode y Codex;
su activación y precedencia están documentadas en `AGENTS.md` → **AI Workflow Activo**.

## Lectura obligatoria

1. @AGENTS.md
2. `.agents/BOOTSTRAP.md`.
3. `docs/prds/Stack_Tecnologico.md` y el PRD/HLD/ADR vigente del módulo.
4. Las reglas por ruta de `.github/instructions/*.instructions.md` que apliquen.
5. `.agents/skills/INDEX.md` y el `SKILL.md` cuyo dominio coincida con la tarea.

Si los artefactos discrepan en seguridad, tenancy, boundaries o stack, documentar y
escalar; no sintetizar una solución por conveniencia. Usar exclusivamente `pnpm`.

## Superficies compartidas

- `docs/prompts/` es la única ubicación para prompts.
- `.agents/skills/` es el catálogo común. `.claude/skills/` contiene **punteros
  generados** por `pnpm sync:skills` (ADR-092) para que Claude Code descubra cada
  skill; el puntero remite al `SKILL.md` canónico, que es el que se lee y aplica.
  No editar `.claude/skills/` a mano ni copiar contenido allí.
- `.agents/mcp/servers.json` es la fuente única de MCP: `.mcp.json` y la clave
  `mcp` de `.opencode/opencode.json` se generan con `pnpm sync:mcp`.
- `.claude/agents/` es la fuente canónica de los subagentes de rol.
  `.opencode/agents/` y `.codex/agents/` son generados: verificar con
  `pnpm sync:agents:check`, no editarlos a mano.

Las reglas de arquitectura, seguridad, pruebas, documentación, comandos y gates
viven en `AGENTS.md`; este bootstrap no las duplica.

## Despacho por modelo y esfuerzo

En un chat principal nuevo de la pestaña Code de Claude Desktop, lee y aplica desde
el primer turno el prompt siguiente. Un subagente o una sesión secundaria que
recibe un encargo de la principal actúa con el rol asignado. En CLI e IDE,
aplica el mismo prompt cuando el usuario pida orquestar o ejecutar una fase
con su plan multiagente:
`docs/prompts/PROMPT-OPERATIVO-ACTIVAR-AI-EM-ARCH-v1.0.md`. En cada
delegación usa la matriz de despacho del §19 de
`docs/informes/INFORME-ROLES-ECOSISTEMA-MULTIAGENTE-v1.0.md`.
Revisar, diagnosticar e investigar lo puedes hacer tú. Lanza un rol de solo
lectura cuando el trabajo se divide en piezas independientes, cuando exige leer
mucho que la principal no necesita conservar, o cuando hace falta una revisión
independiente de la tuya: seguridad, boundaries, contratos o un gate.
Todo cambio de código o pruebas se delega: ante «corrige este error» puedes
diagnosticar, y delegas el arreglo y su verificación según el bloque.
Elige y lanza el rol con el modelo y esfuerzo que correspondan al bloque
sin pedir al usuario que seleccione cada subagente. Respeta las dependencias,
los gates y el alcance autorizado por la petición.

En los siguientes turnos del mismo chat, conserva el modo activo según
`AGENTS.md`, también después de una compactación o reanudación. Si el usuario
confirma una prueba o una corrección propuesta, delega su ejecución antes de
editar código o pruebas. En Desktop conserva una sesión principal por fase.
Aplica «Sesión principal por fase» del §19 para elegir entre `Agent` y otra
sesión, seguir su resultado y cerrar el bloque. Al resumir para continuar,
incluye la fase, el modo activo y los encargos pendientes con sus destinos.
