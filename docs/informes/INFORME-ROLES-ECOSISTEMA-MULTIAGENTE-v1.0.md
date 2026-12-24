# INFORME — Auditoría y optimización del ecosistema multiagente (perfiles IA)

**Versión:** 1.18
**Estado:** Vigente
**Fecha:** 2026-07-10 (v1.1: 2026-07-18; v1.2 — auditoría integral y correcciones aplicadas: 2026-07-18; **v1.3 — auditoría del perfil AI-EM-ARCH y emisión de v2.2: 2026-08-02**, ver §6; **v1.4 — auditoría del protocolo y emisión de v1.4: 2026-08-02**, ver §7; **v1.5 — decisiones del CTO que cierran ambos pendientes: 2026-08-02**, ver §8; **v1.6 — diferimiento del dominio productivo vía ADR-070 (superado): 2026-08-02**, ver §9; **v1.7 — alta de tres verificadores auxiliares: 2026-10-08**, ver §10; **v1.8 — sus perfiles y la categoría en el protocolo v1.6: 2026-10-09**, ver §10.3); **v1.9 — dos verificadores auxiliares más (AI-CONTRACT-REV, AI-E2E-TRIAGE): 2026-10-09**, ver §11; **v1.10 — un verificador auxiliar más (AI-TEST-CHANGE-REV) y ajuste de AI-GATE-VERIFIER: 2026-10-31**, ver §12; **v1.11 — carraca de conteos y criterio de simplicidad: 2026-11-07**, ver §13; **v1.12 — auditoría de cruces, Ola 1: 2026-11-09**, ver §14; **v1.13 — auditoría de cruces, Ola 2: 2026-11-09**, ver §15; **v1.14 — auditoría de cruces, Ola 4: 2026-11-09**, ver §16; **v1.15 — alta de AI-GITHUB-OPS, primer auxiliar operador: 2026-11-23**, ver §17; **v1.16 — alta de AI-REG-REV: 2026-11-30**, ver §18; **v1.17 — auditoría de prompts contra la guía de harnesses: 2026-12-21**, ver §20; **v1.18 — auditoría de prompts de la configuración de Claude Code: 2026-12-23**, ver §21
**Sin pendientes de gobernanza abiertos.** La decisión menor que abrió v1.7 se cerró en v1.8 (§10.3). El dominio productivo, último asunto que quedaba, se cerró por diferimiento formal con disparador de reactivación ([ADR-070](../adrs/ADR-070-Diferimiento-Dominio-Productivo.md) (superado)) — ver §9.
**Alcance:** Auditoría de `Perfil_IA_EM_Architect_Unificado_v1`, `Perfil_IA_Sr_Dev_Fullstack_v1` y `Perfil_IA_Senior_UI_Systems_Designer_v1`; emisión de versiones v2 y del protocolo de colaboración compartido.
**Documentos emitidos:**

- [docs/roles/Perfil_IA_EM_Architect_Unificado_v2.md](../roles/Perfil_IA_EM_Architect_Unificado_v2.md)
- [docs/roles/Perfil_IA_Sr_Dev_Fullstack_v2.md](../roles/Perfil_IA_Sr_Dev_Fullstack_v2.md)
- `docs/roles/_historico/Perfil_IA_Senior_UI_Systems_Designer_v2.md` — archivado en el historial de git (commit `6770730c^`); la carpeta no se restaura, ver §5.3
- [docs/roles/Protocolo_Colaboracion_Multiagente_v1.md](../roles/Protocolo_Colaboracion_Multiagente_v1.md)

~~Todos en estado Propuesto — pendiente aprobación CTO.~~ **Aprobados por [ADR-049](../adrs/ADR-049-Split-Design-Layer-Frontend-Platform.md) (CTO, 2026-07-10)** — esta línea quedó desactualizada en v1.0/v1.1 y contradecía el estado declarado en el protocolo y los perfiles; corregida en v1.2 (ver §5.2.3). Los v1 permanecen como referencia histórica en el historial de git (ver §5.3).

---

## 1. Auditoría de los perfiles v1

### 1.1 Fortalezas confirmadas

Los tres perfiles v1 son documentos maduros: modos de operación explícitos (EM), matrices de decisión, precedencia documental, SLAs de escalación, zero-trust de PII y regla de no fijar versiones. La auditoría no partió de cero; partió de una base sólida con vacíos sistémicos.

### 1.2 Debilidades críticas

1. **Contradicción normativa entre perfiles:** el Fullstack v1 exigía WCAG **2.1** AA (§5.2) mientras el Designer v1 exigía WCAG **2.2** AA — dos agentes aplicando estándares distintos sobre la misma pantalla. Resuelto: 2.2 AA único, declarado en el protocolo (fuente única).
2. **Ownership de producto vacante:** el EM v1 "coordina con Product Manager", pero no existe perfil PM. Visión funcional, reglas de negocio y roadmap quedaban sin dueño formal → riesgo de que se definieran implícitamente en código. Resuelto: EM v2 asume Product Architecture con el CTO como Accountable.
3. **UX sin dueño explícito:** el Designer v1 era UI-céntrico ("dirección visual"); user journeys, user flows y eficiencia de tarea no estaban asignados a nadie. Resuelto: Designer v2 los asume como responsabilidad primaria.
4. **Sin RACI ni protocolo de colaboración:** los handoffs (quién entrega qué, en qué formato, quién aprueba) existían solo de forma fragmentaria dentro de cada perfil, sin gates nombrados ni regla de desempate para conflictos Dev↔Designer. Resuelto: protocolo compartido con RACI de 13 áreas, workflow de 7 etapas y resolución de conflictos.
5. **Dos sistemas de gobernanza desconectados:** los perfiles (docs/roles) ignoraban por completo `AGENTS.md` y el catálogo `.agents/skills/` — un agente activado con el perfil podía operar en el workspace sin las reglas maestras del repo. Resuelto: `AGENTS.md` encabeza la precedencia de los tres v2 y las skills se integran como el "cómo" operativo.
6. **Contenido normativo duplicado:** stack, reglas absolutas y regulatorio repetidos en cada perfil → deriva garantizada al actualizar uno. Resuelto: los v2 referencian fuentes únicas (protocolo, Stack_Tecnologico, manual de identidad).
7. **Datos volátiles en documentos de gobernanza:** tabla de IDE/modelos en Fullstack v1 ("GPT 5.3 Codex", "Claude Sonnet 4.6") — obsolescencia integrada. Retirada en v2; se decide por sesión operativa.
8. **Riesgo de alucinación de stack:** afirmaciones puntuales de los perfiles pueden divergir del repo real (p. ej. el uso declarado de Zod frente a la validación global con class-validator + Joi documentada en la gobernanza del workspace). Mitigado con la regla 6.1 del protocolo: los perfiles no afirman hechos de stack; remiten a fuentes.

### 1.3 Riesgos del pedido original gestionados

- **CQRS / Event-Driven como responsabilidad del EM:** el baseline aprobado del repo es Modulith + interfaces tipadas + eventos BullMQ. Introducir CQRS como mandato contradiría ADRs vigentes; conforme a la regla de no sintetizar conflictos, los v2 lo acotan a "patrones que pueden proponerse solo vía ADR".
- **Estructura de 3 agentes:** el ecosistema real tiene 6 perfiles activos (existen QA, Security y Data Engineer). El protocolo los incorpora a la RACI para no crear una gobernanza paralela de 3 que ignore a los otros 3.

## 2. Evaluación de madurez (antes → después)

| Dimensión | v1 | v2 | Justificación del delta |
| --- | --- | --- | --- |
| Gobernanza | 6 | 9 | Precedencia unificada bajo AGENTS.md, gates con aprobador ≠ productor, RACI formal |
| Escalabilidad | 5 | 8 | Escala objetivo declarada como criterio de decisión del EM; protocolo soporta añadir agentes sin reescribir perfiles |
| Calidad técnica | 7 | 9 | Checklists internos verificables, dictamen de factibilidad, testing strategy como entregable |
| Calidad UX | 5 | 9 | UX con dueño (journeys/flows/eficiencia), wireframes y UX specs obligatorios, WCAG unificado 2.2 AA |
| Coordinación | 4 | 9 | Workflow de 7 etapas con artefactos y gates nombrados; regla de desempate; SLAs de bloqueo |
| Precisión (anti-alucinación) | 5 | 8 | Reglas de fuente citable, no afirmar stack/regulación, patrones no aprobados fuera del baseline |
| Productividad | 6 | 8 | Handoffs con formato fijo, iteración corta 2↔3 sin burocracia, menos duplicación documental |

## 3. Pendientes y recomendaciones futuras

1. ~~**Aprobación formal:** ADR corto (o actualización de ADR-021 (superado)) que declare los v2 + protocolo como fuente primaria y los v1 como superseded.~~ **Resuelto:** [ADR-049](../adrs/ADR-049-Split-Design-Layer-Frontend-Platform.md) (Aprobado 2026-07-10) ya declara vigentes los v2 y el protocolo. **ADR-021 no debe actualizarse** — quedó **Superado** por ADR-049 el 2026-07-19 vía [ADR-056](../adrs/ADR-056-Integridad-Base-Normativa-Diseno.md); apoyar una acción en él sería invocar un ADR sin autoridad.
2. **Actualizar los perfiles no rediseñados:** QA v1, Security v1 y Data Engineer (este último es genérico y con stack drift declarado) deben alinearse al protocolo — al menos añadir la referencia y el estándar WCAG 2.2 AA donde aplique.
3. **Verificar afirmaciones de stack heredadas:** confirmar contra el código el rol real de Zod en boundaries externos y corregir el perfil que corresponda.
4. **Métricas del sistema, no solo del rol:** instrumentar los KPIs cruzados (fidelidad a especificación visual, conflictos resueltos sin CTO) en los informes de sprint para que la RACI sea auditable.
5. **Evolución a 5 años:** cuando el equipo crezca (más agentes ejecutores en paralelo), el protocolo admite sharding por módulo (un EM-ARCH por dominio) sin cambiar la estructura de capas; ese cambio requerirá ADR.
6. **Sincronizar vocabulario:** los perfiles v2 usan los identificadores AI-* existentes; si se adoptan los títulos nuevos (Principal Fullstack Engineer, etc.) en otras superficies (AGENTS.md, prompts de ejecución), actualizar en la misma iteración para evitar dos nomenclaturas.

## 4. Actualización 2026-07-18 — Gobernanza vs modo de sesión (multi-IDE)

### 4.1 Problema

La cabecera de `AGENTS.md` declaraba `Identidad: EM + Architect unificado`. Eso hacía que cualquier sesión en Cursor, Copilot, Claude Code, Codex u OpenCode heredara implícitamente el perfil AI-EM-ARCH, incluido el límite duro de “no código productivo”, mientras el Agent por defecto de esos clientes **sí implementa**. Resultado: solapamiento entre *autoridad de gobernanza* y *modo de sesión*, y riesgo de arreglarlo solo en `.cursor/rules/` (superficie que no leen los demás IDEs).

### 4.2 Solución aplicada

Separación explícita, agnóstica al proveedor:

| Concepto | Comportamiento |
| --- | --- |
| Gobernanza AI-EM-ARCH | Siempre vigente vía `AGENTS.md` (boundaries, gates, protocolo) |
| Modo de sesión por defecto | **Ejecutor** — puede implementar código respetando gates |
| Modo Orquestador | Solo con activación explícita |

### 4.3 Superficies tocadas

- [`AGENTS.md`](../../AGENTS.md) — cabecera + párrafo gobernanza vs modo de sesión; prompt listado en Prompts Operativos.
- [`docs/prompts/PROMPT-OPERATIVO-ACTIVAR-AI-EM-ARCH-v1.0.md`](../prompts/PROMPT-OPERATIVO-ACTIVAR-AI-EM-ARCH-v1.0.md) — activación multi-IDE (fuente operativa compartida; remite a Parte II del perfil + protocolo).
- `.cursor/rules/ai-em-arch.mdc` (no existe en el repo) — adaptador Cursor (`alwaysApply: false`); no es fuente de verdad.
- `.github/copilot-instructions.md` (no existe en el repo) — nota de paridad para Copilot/OpenCode/Codex/Claude.

No se reescribió el perfil AI-EM-ARCH v2 ni el protocolo RACI; no se requiere ADR (cambio operativo de sesión, no de autoridad). `CLAUDE.md` y `.opencode/opencode.json` no duplican el prompt: ya apuntan a `AGENTS.md` / bootstrap. *(Nota v1.2: la doctrina quedó además incorporada al protocolo §1 en su v1.3.)*

## 5. Actualización 2026-07-18 — Auditoría integral del protocolo y los 8 perfiles (correcciones aplicadas)

Auditoría a profundidad de los 9 documentos del ecosistema (protocolo + 8 perfiles), verificando cada afirmación contra el repo real. Aprobada y ejecutada con el CTO en sesión del 2026-07-18. Resultado: protocolo **v1.3**, EM-ARCH **v2.1**, SR-FULL **v2.1** (backend puro), FE-PLATFORM **v1.1**, QA **v1.1**, SEC-ENG **v1.1**, DS-OWNER **v1.2**, y dos documentos nuevos.

### 5.1 Hallazgos bloqueantes corregidos

1. **SR-FULL v2.0 seguía siendo fullstack en su contenido operativo** pese al banner de extracción: título, objetivo, §2.2 Frontend completa y — lo crítico — el prompt base de la Parte II instruían implementar UI, en colisión con FE-PLATFORM. Corregido en v2.1: rol renombrado a Principal Backend Engineer (alineado a la tabla del protocolo), contenido frontend retirado, y §2.2 sustituida por el **contrato de API tipado** como interfaz formal con FE-PLATFORM.
2. **QA v1.0 contradecía el modelo paralelo del protocolo §3bis** (esperaba "código completado del Fullstack") y su estructura de tests §7.3 no era la del repo (la real: specs co-locados en `src/**`, E2E en `e2e/tests/**`). Corregido en v1.1: entrada paralela contra contratos/mocks, estructura real, relaciones con FE-PLATFORM/PROD-UX/DS-OWNER, umbrales de performance remitidos al RNF del PRD (no inventados).
3. **Roles fantasma como destino de escalación** ("Staff Engineer" en SR-FULL/QA/SEC; "Architect de Datos" en SR-FULL/SEC): purgados y redirigidos a EM-ARCH / AI-DATA-ENG / AI-PLAT-OPS. El protocolo §1 ahora declara que un rol inexistente en la estructura no es destino de escalación.
4. **Artefactos contradictorios sobre el estado de aprobación**: la línea "Propuesto — pendiente CTO" de este informe contradecía el estado "Vigente (ADR-049)" del protocolo y los perfiles. Verificado contra ADR-049 (aprobado por el CTO el 2026-07-10): el desactualizado era este informe; corregido.
5. **`docs/roles/_historico/` (ordenado por ADR-049) fue borrado** en el commit `6770730c` ("cierre compras Fase 06…"), un commit de features sin relación con roles, llevándose 7 documentos — incluido el anexo regulatorio v1 §13–§14 que EM-ARCH v2 declara vigente. Ver §5.3.

### 5.2 Hallazgos importantes corregidos

1. **G1 permitía auto-aprobación** (EM-ARCH aprobaba su propio PRD/HLD cuando el CTO no intervenía), contra la regla "el aprobador nunca es el productor". v1.3: review cruzado obligatorio (SR-FULL factibilidad + PROD-UX viabilidad) cuando no interviene el CTO.
2. **La cadena de precedencia del protocolo §5.4 estaba invertida en SR-FULL y FE-PLATFORM** (ponían el prompt de ejecución por encima del protocolo). Corregida en ambos perfiles conforme al §9 ("prevalece este protocolo y se corrige el perfil"); el prompt de ejecución define alcance operativo, pero en conflicto normativo se detiene y escala.
3. **El §3bis no definía dónde vive un contrato "congelado"**: v1.3 fija artefacto y evento de congelación — contrato de API = tipos en `@iwana/shared` + OpenAPI, contrato de componente = spec en `docs/specs/`; la congelación se declara en el prompt de ejecución citando la ruta. Sin artefacto localizable no hay congelación.
4. **RACI de "Base de datos y migraciones" contradecía al perfil DATA-ENG** (C en la matriz, R en sus entregables): v1.3 le da R\*\*\* al diseño de su dominio cuando está activado on-demand; SR-FULL implementa.
5. **Etapa 3 omitía a FE-PLATFORM** (su dictamen de factibilidad de UI no tenía slot): añadido. **Cadencia §8 omitía los reportes de QA y SEC-ENG**: añadidos.
6. **Desempate ambiguo con Responsible múltiple**: nueva regla — decide el R de la superficie afectada; si cruza superficies, EM-ARCH.
7. **Hechos volátiles fijados en perfiles** ("14 roles RBAC" en SEC-ENG, p95/p99 en QA, "deuda > 20% del codebase" en EM-ARCH): sustituidos por remisión a la fuente (matriz de permisos del PRD, RNF del módulo) o por métrica contable. **SLAs en horas** ("bloqueo > 4h") reexpresados en unidades de sesión en protocolo y perfiles.
8. **DS-OWNER duplicaba los hex de marca** que su propio rol prohíbe duplicar: v1.2 cita tokens, nunca hex (el hex vive solo en `packages/ui/src/styles/globals.css` y el manual de identidad). **KPIs sin instrumentación** en EM-ARCH/SR-FULL/FE-PLATFORM: ahora declaran su fuente de dato y la regla "sin dato = 'sin instrumentar', nunca se estima" (también en la cadencia §8).
9. **Enlaces rotos** (`docs/prds/...` relativo en QA/SEC; `_historico/` en EM-ARCH/SR-FULL): corregidos. **Trazabilidad de versiones**: todos los perfiles registran ahora quién aprobó cada versión.
10. **Pendiente §3.3 cerrado**: verificado contra el código — **Zod sí se usa** en boundaries del API (`apps/api/src/modules/crm/schemas/`, `parties/dto/`, `inventory/dto/`, `tasks/dto/`) junto a class-validator; la afirmación de SEC-ENG era correcta.

### 5.3 Política de archivo histórico (decisión del CTO, 2026-07-18)

El borrado accidental de `_historico/` demostró que mantener perfiles superados en el working tree aporta poco y arriesga que un agente los lea y aplique (el riesgo que ADR-049 anotó como "deuda de migración"). Decisión: **no se restaura la carpeta; el archivo histórico canónico es el historial de git** — referencia: commit `6770730c^`, ruta `docs/roles/_historico/`. El contenido aún normativo (v1 §13–§14) se extrajo al documento vivo [docs/roles/Anexo_Regulatorio_Integraciones_ISP.md](../roles/Anexo_Regulatorio_Integraciones_ISP.md). Esta decisión modifica la disposición operativa de ADR-049 sobre la ubicación del archivo (no su autoridad) y queda registrada aquí.

### 5.4 Análisis de cobertura del ecosistema (¿faltan perfiles? ¿dividir alguno?)

- **Hueco cubierto — operaciones de plataforma:** existían `.github/workflows/`, `docker-compose.yml`, `nginx.dev/prod.conf` sin dueño (QA y SEC-ENG lo excluían explícitamente; EM-ARCH no implementa). Se crea **[AI-PLAT-OPS](../roles/Perfil_IA_Platform_Ops_Engineer_v1.md)** (Platform/DevOps Engineer, on-demand, patrón DATA-ENG v3): CI/CD, infra Docker/Nginx, backups/DR multi-tenant, observabilidad de plataforma y **ejecución** de releases (el go sigue siendo de G7). Incorporado a estructura, RACI, matriz de consulta y cadencia del protocolo v1.3. No requiere ADR (no mueve autoridad del CTO; registro aquí conforme al §9).
- **Rol humano externo formalizado:** Legal/regulatorio declarado en la estructura §1 (vía CTO). Deliberadamente **no** es un agente IA — la regla anti-alucinación de regulación es correcta.
- **No se divide EM-ARCH** (Accountable en casi toda la RACI por diseño; válvulas existentes: carril rápido + regla de completitud de [ADR-022](../adrs/ADR-022-Politica-Ejecucion-Modular-Por-Fases.md)). Disparador de división: módulos en paralelo → sharding por dominio vía ADR (ya previsto en §3.5). Señal a instrumentar: latencia de gates y cola de desempates en el informe de fase. *(Corrección v1.3: la cita original decía "ADR-016" — la autoridad de la regla es ADR-022; y la señal se instrumenta por fase, no por sprint. Ver §6.)*
- **No se divide FE-PLATFORM** (la consolidación DRY se beneficia de un dueño único). Disparador: `@iwana/ui` estable + volumen de pantallas → DS Engineer vs Feature FE.
- **No se añaden** PM, tech writer, BI ni agente legal: cubiertos por diseño (EM-ARCH/CTO), por skills del catálogo, o vetados por las reglas anti-alucinación.

### 5.5 Pendientes tras esta actualización

1. ~~Generación de subagentes multi-IDE~~ — **ejecutado (2026-07-18)**: 8 subagentes de rol en `.claude/agents/*.md` (fuente canónica, leída nativamente por Claude Code, Cursor y VS Code/Copilot): `sr-backend`, `fe-platform`, `prod-ux`, `ds-owner`, `sr-qa`, `sec-eng` (readonly), `data-eng`, `plat-ops`. AI-EM-ARCH no es subagente — es el modo Orquestador del agente padre (`docs/prompts/PROMPT-OPERATIVO-ACTIVAR-AI-EM-ARCH-v1.0.md`). Generador [`scripts/sync-agents.mjs`](../../scripts/sync-agents.mjs) (`pnpm sync:agents` / `sync:agents:check`) emite `.opencode/agents/*.md` (frontmatter OpenCode: `mode: subagent`, `permission` desde `readonly`) y `.codex/agents/*.toml` (TOML de Codex: `developer_instructions`, `sandbox_mode`). Los generados no se editan a mano; regla registrada en `AGENTS.md` → Superficies activas. Cada subagente remite a su perfil de `docs/roles/` y al protocolo, sin duplicarlos (regla del Alcance del protocolo). Limitación conocida de Codex: los agentes de proyecto pueden no cargar en sesiones tool-backed (issue openai/codex#15250).
2. ~~Instrumentar en el informe de sprint la tabla de KPIs~~ — **ejecutado (2026-07-18)**: creada [PLANTILLA-INFORME-SPRINT-v1.0.md](PLANTILLA-INFORME-SPRINT-v1.0.md) con la tabla de KPIs del protocolo (dato + fuente por fila, regla "sin dato = sin instrumentar"), las métricas contables de deuda que alimentan la regla de escalación de EM-ARCH §3.3, y las señales de división de EM-ARCH (§5.4) con umbrales de atención. Referenciada desde la cadencia §8 del protocolo v1.3.
3. ~~Actualizar la tabla de perfiles en `AGENTS.md`~~ — verificado: `AGENTS.md` no duplica la lista de roles (delega en el protocolo), que es el patrón correcto; sin cambio requerido.
4. ~~Añadir `pnpm sync:agents:check` a CI~~ — **ejecutado (2026-07-18)**: paso "Check agentes multi-IDE sincronizados" en `.github/workflows/ci.yml`, antes de lint; falla el pipeline si `.opencode/agents/` o `.codex/agents/` derivan de `.claude/agents/`.

**Sin pendientes abiertos.** Próxima revisión de este informe: al cierre del siguiente módulo o cuando cambie la estructura de roles (protocolo §9).

## 6. Actualización 2026-08-02 — Auditoría del perfil AI-EM-ARCH (v2.2)

Auditoría a solicitud del CTO sobre [`Perfil_IA_EM_Architect_Unificado_v2.md`](../roles/Perfil_IA_EM_Architect_Unificado_v2.md) en su v2.1. Informe completo: [INFORME-ROLES-AUDITORIA-EM-ARCH-v1.0.md](INFORME-ROLES-AUDITORIA-EM-ARCH-v1.0.md). Registro aquí conforme al protocolo §9.

**Resultado:** 3 bloqueantes, 7 altos, 6 medios, 4 bajos. Perfil emitido en **v2.2**. No mueve autoridad hacia ni desde el CTO → no requiere ADR.

### 6.1 Causa raíz — un alcance de remediación mal delimitado

El plan de ejecución de [ADR-056](../adrs/ADR-056-Integridad-Base-Normativa-Diseno.md) (acción 5) ordenó alinear el §6 de **DS-OWNER, PROD-UX, FE-PLATFORM y SR-QA** a la cadena canónica nueva y a la definición de Estrella Polar de tres dominios. **EM-ARCH quedó fuera de ese alcance.** Durante seis semanas, el perfil que *aprueba* las especificaciones UX/UI operó contra la definición de dos dominios de ADR-049 que él mismo había declarado superada, y con una cadena de precedencia distinta de la de sus cuatro revisores.

> **Regla derivada, aplicable a toda enmienda normativa futura:** cuando un ADR ordena alinear perfiles a una definición, el alcance se determina por **quién cita la definición**, no por quién pertenece a la capa que la origina. El aprobador de un artefacto cita siempre la norma contra la que aprueba.

### 6.2 Correcciones aplicadas al perfil (v2.1 → v2.2)

| Área | Cambio |
| --- | --- |
| **Base normativa** | §5 aprueba UX/UI contra los tres dominios de ADR-056 §3; §6 adopta la cadena de 8 niveles con casilla de *fuentes de diseño*; la regla de completitud se reancla a **ADR-022** (ADR-016 es el cierre de MOD01) |
| **Ejecución paralela** | Nueva §3.5 *Delegación paralela (contract-first)*: los dos contratos congelables, cómo se declara la congelación en el prompt de fase y qué evento fuerza re-sync (protocolo §3bis). El **carril rápido de UI** delegado en DS-OWNER queda registrado en la matriz §5 |
| **Bloqueos** | Nueva §8 con SLA en unidades de sesión, artefacto de salida y destino de registro para `[BLOQUEO]`, `[CONSULTA]`, `[DESEMPATE]` y `[ESCALACIÓN AL CTO]`. Era el único perfil sin contrato para esto, siendo el destinatario único de todo el ecosistema |
| **Instrumentación** | §7 y §11 pasan del informe de sprint al **informe de fase + informe de cierre de módulo**. Motivo: el repo tiene 2 informes de sprint frente a 30 de cierre — los 7 KPIs reportaban "sin instrumentar" de forma permanente |
| **Gates y consulta** | §3.4 añade el mecanismo de review cruzado de G1 (el perfil es el productor del PRD/HLD) y a **AI-SR-QA** a la red de consulta |
| **Trazabilidad** | `Fecha` sincronizada, campos `Gobernanza` y `Modo de sesión`, versión del protocolo declarada (v1.3), y changelog de las dos ediciones post-v2.1 que se habían aplicado sin bump (`7cd44be4`, `9ea24f99`) |
| **Checklist** | Tres verificaciones nuevas: cita abierta y verificada con estado `Aprobado`, artefacto previo contradictorio marcado como superado, y `pnpm audit:adr-citations` en verde |

### 6.3 Colaterales

- `.cursor/rules/ai-em-arch.mdc` apuntaba a `.github/prompts/activar-ai-em-arch.prompt.md` — carpeta suprimida el 2026-07-27. **La activación del modo Orquestador en Cursor estaba rota.** Repuntado a `docs/prompts/PROMPT-OPERATIVO-ACTIVAR-AI-EM-ARCH-v1.0.md`. **Corrección local:** `.cursor/` está en `.gitignore:44`, así que no se propaga ni la valida CI — decisión pendiente en §6.4.
- Corregidas en este informe la atribución `ADR-016 → ADR-022` de §5.4 y el enlace a `_historico/` de la cabecera (la carpeta no existe desde `6770730c`).

### 6.4 Pendientes abiertos tras esta auditoría

1. ~~**ADR-069 (propuesto)**~~ — **cerrado el 2026-08-02**: aprobado por el CTO; perfil en **v2.3** y protocolo en **v1.5**. Ver §8.
2. ~~**Protocolo → v1.4**~~ — **cerrado el 2026-08-02** por la auditoría del protocolo, ver §7.
3. **Normalización estructural de los 9 documentos** — coexisten tres convenciones de Parte I/II/III y cinco formatos de sección de handoff. **Decisión del CTO 2026-08-02: no se aborda como proyecto.** No hay defecto funcional —cada perfil es coherente por dentro y su subagente maneja la diferencia correctamente— y tocar nueve documentos por consistencia es donde ADR-056 documentó que aparece la "corrección parcial que aparenta estar cerrada". Se normaliza **de forma oportunista**: cada perfil adopta la forma objetivo cuando se le toque por un motivo sustantivo.
4. ~~**`.cursor/` sin versionar**~~ — **cerrado el 2026-08-02: retirado, no versionado.** Ver §8.

## 7. Actualización 2026-08-02 — Auditoría del protocolo (v1.4)

Segunda auditoría del mismo día, sobre [`Protocolo_Colaboracion_Multiagente_v1.md`](../roles/Protocolo_Colaboracion_Multiagente_v1.md) en su v1.3. Informe completo: [INFORME-ROLES-AUDITORIA-PROTOCOLO-v1.0.md](INFORME-ROLES-AUDITORIA-PROTOCOLO-v1.0.md). Registro conforme al §9 del propio protocolo.

**Resultado:** 2 bloqueantes, 6 altos, 7 medios, 3 bajos. Protocolo emitido en **v1.4**. Toca gates y notación de RACI → requiere aprobación de EM-ARCH y registro (hecho); no mueve autoridad del CTO → no requiere ADR.

### 7.1 Causa raíz — la norma era buena, la instrumentación no cerraba

Al contrario que en la auditoría del perfil (§6), aquí no se encontró **ningún error de diseño**: la RACI, el workflow de 7 etapas y el modelo paralelo §3bis son correctos. Los defectos están todos en la **interfaz entre el protocolo y el repo que gobierna**: listas declaradas cerradas que el árbol real desmiente, gates llamados "verificables" sin decir con qué comando, y un vocabulario de marcadores que el ecosistema usa más de 100 veces y que el protocolo definía en una cuarta parte.

> **Regla derivada:** toda afirmación del protocolo sobre el estado del repo —carpetas, comandos, conteos, marcadores— es una **cita verificable** y le aplica §7.4 igual que a una cita de ADR. Una lista "cerrada" que nadie contrastó contra `ls` es del mismo género que un ADR citado sin abrir.

### 7.2 Correcciones aplicadas (v1.3 → v1.4)

| Área | Cambio |
| --- | --- |
| **Handoff (§3)** | La enumeración "cerrada" omitía `docs/hlds/` y `docs/adrs/` — los dos artefactos que su propia etapa 1 produce, y que el gate `audit-doc-locations` **exige** ahí. Sustituida por tabla artefacto → carpeta → etapa → gate |
| **Gates (§4)** | Faltaban **lint y typecheck**, que `AGENTS.md` (precedencia 1) sí exige. Reescrita como superconjunto declarado, con los 13 gates mapeados a su comando verificable y la regla de precedencia explícita |
| **Caché de Turbo** | Nota operativa nueva: un `pnpm test` verde puede no haber ejecutado nada. El gate de cobertura exige el resumen con `Cached: 0` o la corrida `--force`; sin eso se reporta *no verificada* |
| **Marcadores (§6.3, nueva)** | Fuente única de `[BLOQUEO]`, `[CONSULTA]`, `[DESEMPATE]` y `[ESCALACION AL CTO]`: emisor, disparador, SLA, registro y formato. Prohibidas las variantes (`[BLOQUEO TÉCNICO]`, `[ESCALACIÓN]` a secas) que son invisibles a la búsqueda que las recupera |
| **Cadencia (§8)** | Reordenada a fase (primaria) → módulo (corte de gobierno) → sprint (agregado). Cierra el conflicto con EM-ARCH v2.2, que por §9 el protocolo debía resolver |
| **Completitud** | Regla reanclada a **ADR-022**; el protocolo era el origen de la atribución a ADR-016 que los perfiles copiaron |
| **Estrella Polar** | La fila de la RACI decía dos dominios mientras §5.4 ya traía los tres de ADR-056 §3. Alineada — la lee SR-QA, que audita fidelidad |
| **Otros** | `A*` declarado como autoridad de excepción, nunca segundo Accountable; "cuatro tracks" → cinco; procedimiento de versionado y notificación de un cambio de contrato (§3bis.1); salida del punto muerto de §6.2 cuando el consultado es EM-ARCH; capa de subagentes declarada; §9 exige bump por cambio y define cómo se añade un perfil nuevo |

### 7.3 Pendientes abiertos

**Los cuatro quedaron resueltos por decisión del CTO el 2026-08-02 — ver §8.**

## 8. Decisiones del CTO 2026-08-02 — cierre de los pendientes de ambas auditorías

Las auditorías del perfil (§6) y del protocolo (§7) dejaron cuatro pendientes. El CTO los resolvió el mismo día, en un solo acto. Documentos emitidos: **ADR-069 Aprobado**, **protocolo v1.5**, **perfil AI-EM-ARCH v2.3**.

### 8.1 ADR-069 aprobado — el gate ya operaba

**Decisión: aprobar sin cambios de contenido.**

No era una decisión de diseño pendiente: G6.5 estaba operando. `INFORME-MOD11-FLOW-CABLEADO-v1.0.md` §15.13 registraba **G6.5 GO** con evidencia de CI #112 sobre `1343d6b8`, y los dos últimos commits del repo eran `record G6.5 Linux evidence` y `point G6.5 evidence to latest CI` — mientras el ADR que crea el gate seguía `Propuesto`. La autorización de merge de MOD09/MOD11 descansaba sobre autoridad provisional.

Precedente aplicado: ADR-056 §Ampliación resolvió lo mismo con **ADR-022** (*"Propuesto con 91 citas — gobierna la cadencia de fases de todo el programa"* → Aprobado sin cambios), y con ADR-025 y ADR-042.

Valor del gate, y motivo para no plegarlo en G6 ni en G7: **G6.5 es lo que permite que QA-34/TLS no bloquee el merge mientras sigue bloqueando G7.** Sin esa separación, o se mergea afirmando una readiness productiva que no existe, o se congelan dos módulos por una decisión de dominio pendiente.

Propagación aplicada: protocolo §3 (workflow de 7 etapas y **8 gates**, con la tabla de los tres gates de cierre), §4 (correr los gates en local satisface G6, no G6.5) y §8 (registro separado); perfil §7 (*Consolidación de G6.5* como entregable). Citas prospectivas de *"ADR-069 (propuesto)"* actualizadas en el informe de MOD11, el README de evidencia y los dos planes; las del plan del 2026-08-01 se conservan como **registro cronológico** con nota de resolución, conforme al corolario de ADR-056.

### 8.2 `.cursor/` retirado — no versionado

**Decisión: retirar el adaptador, no versionarlo.** Corrige la recomendación inicial de §6.4, que proponía versionarlo.

Al verificarlo: `AGENTS.md` → *AI Workflow Activo* declara **cuatro** asistentes activos —Copilot, OpenCode, Codex y Claude Code—; **Cursor no está entre ellos**. Y `.cursor/` contenía exactamente **un archivo**: el adaptador del modo Orquestador.

Versionarlo habría significado mantener una quinta superficie de activación, con obligación de sincronía, para un cliente que la gobernanza no declara activo. Retirarlo no pierde capacidad: Cursor lee `.claude/agents/` nativamente (`AGENTS.md` → Superficies activas) y el modo Orquestador se activa por `docs/prompts/PROMPT-OPERATIVO-ACTIVAR-AI-EM-ARCH-v1.0.md` igual que en los otros cuatro.

`.gitignore` conserva la entrada `.cursor/` —config local de IDE, se ignora como `.vscode/` y `.idea/`— con un comentario que registra la decisión en el punto de tentación: no se deposita gobernanza del repo ahí. **Si en el futuro Cursor debe ser superficie activa, primero se declara en `AGENTS.md` y después se versiona**; no al revés.

### 8.3 Definition of ready — acotada a dos transiciones

**Decisión: implementarla, solo en las entradas a etapa 2 y etapa 5** (protocolo §3.1).

No siete DoR. Esas dos son las transiciones donde nace el retrabajo tardío que la regla *Cambios tardíos* obliga a devolver a etapa 1 ó 2 — y que el KPI *"Fases con scope completado sin regresar a etapa 1–2"*, instrumentado en la v2.2 del perfil, ya mide. El DoR es el control **preventivo** de un KPI que hasta hoy solo registraba el fallo.

Regla clave: **quien recibe el handoff verifica su propio DoR**, no quien lo emite; si falta algo emite `[BLOQUEO]` antes de empezar, no "mientras se aclara".

### 8.4 RACI — una fila de las tres propuestas

**Decisión: añadir solo *Documentación y trazabilidad*.**

- **Documentación: sí.** Única de las tres con fallo demostrado — más de 500 artefactos en `docs/`, dos gates bloqueantes en CI y dos auditorías el mismo día encontrando defectos documentales que ninguna fila de la matriz reclamaba. Modelo: **Responsible distribuido** (cada agente responde por el artefacto que produce: ubicación canónica, citas verificadas, versión), **Accountable EM-ARCH** de la coherencia del corpus. No se crea un rol "escribano": documentar es parte de entregar.
- **Deuda técnica: no.** El §3.3 del perfil EM-ARCH ya la gobierna con regla de escalación propia, y desde la v2.2 está instrumentada en el informe de fase. Una fila nueva duplicaría sin añadir dueño.
- **Observabilidad de aplicación: diferida a G7.** El sistema no está en producción y la frontera PLAT-OPS/SR-FULL depende de la topología productiva, bloqueada en la misma definición de dominio que QA-34. Asignarla ahora sería adivinar.

### 8.5 El dominio productivo — resuelto por diferimiento formal

Al cerrar §8 quedaba señalado un último asunto, ajeno a estas auditorías: `INFORME-MOD11-FLOW-CABLEADO` §15.8 registraba **QA-34/TLS bloqueando G7**, con AI-PLAT-OPS como responsable *"cuando dominio definido"* — un input del CTO, no trabajo de ingeniería.

**Resuelto el mismo día por [ADR-070](../adrs/ADR-070-Diferimiento-Dominio-Productivo.md) (superado)** (Aprobado, CTO 2026-08-02): se difiere formalmente la definición del dominio productivo hasta que se cumpla un disparador de reactivación. Ver §9.

## 9. Decisión del CTO 2026-08-02 — diferimiento del dominio productivo (ADR-070, superado)

Documento emitido: **[ADR-070](../adrs/ADR-070-Diferimiento-Dominio-Productivo.md) (superado)**, Aprobado. Registro aquí conforme al protocolo §9.

### 9.1 Por qué hacía falta una decisión y no bastaba con posponerlo

El diferimiento **ya existía de facto** desde el 2026-07-31, pero estaba registrado como *bloqueo*, no como *decisión*. `RUNBOOK-RELEASE-ROLLBACK` §8.6 decía literalmente `BLOQUEADO — STOP/NO-GO` —un estado de emergencia operativa— y otros cinco documentos lo listaban como `PENDIENTE / ESCALADO — CTO`. Cualquier lector, o cualquier agente que abriera un informe de gate, concluía que había trabajo detenido esperando una decisión inminente.

> **Un pendiente sin dueño ni horizonte se relee indefinidamente. Una decisión con disparador se lee una vez.**

Esa es la diferencia que aporta el ADR: convierte seis lecturas ambiguas en una norma verificable, y evita que cada sesión vuelva a evaluar un asunto ya resuelto.

### 9.2 Contenido de la decisión

**Se difiere** la definición del dominio productivo y, con ella, el hosting, la CA y método ACME, la ventana operativa y los targets RPO/RTO. El programa está en construcción modular y no va a producción; el foco se mantiene en los módulos faltantes conforme a ADR-022.

**G7 permanece NO-GO por diseño, no por defecto.** ADR-069, aprobado horas antes, es lo que permite decirlo sin ambigüedad: G6.5 GO autoriza el merge y nunca el despliegue. El estado **G6 GO · G6.5 GO · G7 NO-GO** de MOD09/MOD11 es el estado correcto y deliberado del programa.

**No se produce evidencia ficticia:** no se elige dominio, no se registra nada, no se emite certificado, no se cablea certbot. Los placeholders `REPLACE_ME_PRODUCTION_DOMAIN` y `approval-required` se conservan intactos y el gate R3.5 de CI mantiene su lógica.

**También se difieren los prerrequisitos que no dependen del dominio** —restore global, restore por tenant, rollback por digest— y esto merece explicación, porque eran ejecutables hoy. Son ensayos de un release que no se va a planificar: la evidencia caducaría antes de usarse y al reactivar habría que repetirlos sobre una superficie mayor. Cumplir un gate dos veces no lo cumple mejor.

### 9.3 Disparador de reactivación

Se reabre ante **cualquiera** de tres condiciones, sin necesidad de que concurran:

1. El último módulo del roadmap queda cerrado conforme a ADR-022 *(planificada)*.
2. Se necesita un entorno accesible fuera de la red de desarrollo — demo, piloto, UAT externo *(oportunista)*.
3. **Se procesa PII de personas reales, aunque el entorno no se llame "producción" *(no negociable)*.**

El tercero es el que convierte el diferimiento en algo seguro. La Ley 1581 no distingue entre "producción" y "piloto": lo que importa es si hay datos de personas reales. En el momento en que un tenant real cargue suscriptores, contratos o documentos de identidad, TLS deja de ser un prerrequisito de release y pasa a ser una obligación regulatoria — aunque el roadmap no haya terminado y aunque nadie llame producción a ese entorno. Sin ese disparador, este ADR sería una forma elegante de aplazar un riesgo regulatorio.

### 9.4 Lo que queda conservado para la reactivación

El ADR registra los insumos para no rehacer análisis: el CTO **dispone de un dominio de marca ya en uso para marketing**, así que la opción por defecto es un subdominio (`app.…`, `portal.…`) y **no hay paso de compra**; el hosting queda como primera pregunta al reactivar, porque determina la viabilidad de ACME HTTP-01; el análisis de tres opciones ACME de PLAT-OPS se conserva íntegro; y se verificó contra el código que bastan **dos FQDN** —la resolución de tenant va por JWT y `X-Tenant-Slug`, nunca por hostname—, con la dependencia anotada de que adoptar subdominio por tenant obligaría a migrar a DNS-01 con wildcard.

Registra además **seis riesgos congelados**, de los cuales dos son defectos latentes de configuración que no dependen del dominio y existirían con cualquier FQDN: `FRONTEND_URL` es `Joi.optional()` y no figura en `.env.production.example` —los correos de reset y verificación saldrían a `localhost:3001` sin fallo visible al arrancar—, y `CORS_ORIGIN` está ausente con default de Joi a localhost. Quedan registrados como trabajo de una fase futura; corregirlos estaba fuera del alcance de este cierre, que no toca código.

### 9.5 Documentos reencuadrados

Ocho superficies pasan de *bloqueado/pendiente* a *diferido por ADR-070 (superado)*, sin borrar un solo análisis: `RUNBOOK-RELEASE-ROLLBACK` → **v1.1** (§1.2, §8.5, §8.6 y §10), `CHECKLIST-MOD09-MOD11-OT-INSTALACION` (QA-34 y su tally), `INFORME-MOD11-FLOW-CABLEADO` (§15.8 reclasificada en *diferidos por decisión* vs *deuda viva*, y §15.13), `INFORME-PLAT-OPS-R3.4-EVIDENCIA` (seis filas), el plan `2026-08-01-mod11-g7-cierre-produccion` (**suspendido, no descartado** — sus Tasks 2–5 se retoman tal cual), `INFORME-ROLES-AUDITORIA-PROTOCOLO` y este informe, más el comentario del gate R3.5 en `ci.yml`, cuya lógica **no cambia**.

### 9.6 Estado del ecosistema

**Sin pendientes de gobernanza abiertos.** Los cuatro que dejaron las auditorías se cerraron en §8; el quinto, que no era de gobernanza, queda cerrado aquí. Lo que sigue vivo es deuda técnica ordinaria con dueño y curso normal: `EVIDENCE_UPLOAD_EXPIRED` en el contrato público, el derecho de supresión ARCO con Legal, y el umbral de lag QA-37 que se fija sobre datos reales post-release.

## 10. Actualización 2026-10-08 — Tres verificadores auxiliares en `.claude/agents/`

**Origen:** análisis `claude-code-setup` del 2026-10-08, implementación aprobada por el usuario. Detalle completo en [INFORME-CLAUDE-CODE-AUTOMATIZACIONES-v1.0](INFORME-CLAUDE-CODE-AUTOMATIZACIONES-v1.0.md).

### 10.1 Qué se agregó

| Subagente | Identificador | `readonly` | Modelo (Claude Code) | Cubre |
| --- | --- | --- | --- | --- |
| `boundary-reviewer` | AI-BOUNDARY-REV | `true` | opus (era sonnet al alta; vigente en §19) | Gate «No boundary violations» y gotchas de tenancy (SET LOCAL, contexto tenant en BullMQ, `TenantContext.getOrThrow()`) |
| `gate-verifier` | AI-GATE-VERIFIER | `false` | sonnet | «Gates Before Merge» con comandos y conteos reales |
| `docs-governance` | AI-DOCS-GOV | `true` | haiku | Lo semántico de «Documentation Rules» que no cubren los scripts de auditoría |

Son **verificadores auxiliares, no roles del protocolo**: no tienen perfil en `docs/roles/`, no entran en la RACI y no sustituyen a `sec-eng` ni a `sr-qa`. `gate-verifier` es `readonly: false` solo porque ejecuta tests y cobertura (escriben `coverage/`); su cuerpo le prohíbe editar código.

### 10.2 Sincronización

`pnpm sync:agents` → 11 agentes generados; `pnpm sync:agents:check` → «OK: 11 agentes sincronizados». El hook `sync-agents` de `.claude/settings.json` regenera los derivados al editar cualquier `.claude/agents/*.md`.

Limitación conocida: en OpenCode, `readonly: true` se traduce a `bash: deny`, así que `boundary-reviewer` y `docs-governance` no pueden correr `git diff` ni los scripts de auditoría allí; el agente padre debe pasarles la lista de archivos.

### 10.3 Decisión cerrada (2026-10-09) — perfiles y categoría propia

El usuario titular del repositorio decidió que los tres verificadores **tienen perfil en `docs/roles/`**:

- [Perfil_IA_Verificador_Boundaries_v1.md](../roles/Perfil_IA_Verificador_Boundaries_v1.md) — AI-BOUNDARY-REV
- [Perfil_IA_Verificador_Gates_v1.md](../roles/Perfil_IA_Verificador_Gates_v1.md) — AI-GATE-VERIFIER
- [Perfil_IA_Auditor_Gobernanza_Documental_v1.md](../roles/Perfil_IA_Auditor_Gobernanza_Documental_v1.md) — AI-DOCS-GOV

**Cómo entran al protocolo (decisión de diseño de la implementación, revisable por AI-EM-ARCH):** la regla «añadir un perfil nuevo» de §9 exige columna y fila en la RACI §2 y en la matriz de consulta §6.1. Aplicarla tal cual les daría Responsible/Accountable que no ejercen y los convertiría en destinos de escalación. El [protocolo v1.6](../roles/Protocolo_Colaboracion_Multiagente_v1.md) crea en su lugar la categoría **verificadores auxiliares**: perfil, fila en su cuadro, mención en §1 y subagente, sin RACI ni red de consulta, con una cláusula de salida — si un verificador empieza a decidir o recibir escalaciones, se integra como perfil completo.

Los subagentes remiten ahora a su perfil (`pnpm sync:agents:check` → 11 agentes sincronizados).

## 11. Actualización 2026-10-09 — Dos verificadores auxiliares más

**Origen:** segunda pasada del análisis `claude-code-setup`, implementación aprobada por el usuario titular del repositorio. Detalle en [INFORME-CLAUDE-CODE-AUTOMATIZACIONES-v1.0](INFORME-CLAUDE-CODE-AUTOMATIZACIONES-v1.0.md) §11.

| Identificador | Subagente | Perfil | Motivo |
| --- | --- | --- | --- |
| AI-CONTRACT-REV | `contract-drift-reviewer` (sonnet, solo lectura) | [Perfil_IA_Revisor_Contratos_v1.md](../roles/Perfil_IA_Revisor_Contratos_v1.md) | La deriva entre un contrato de `packages/shared` y su proyección de lectura pasó todos los unitarios en MOD11↔MOD12 (ola 3). `boundary-reviewer` mira dependencias entre módulos, no si un campo del contrato se proyecta. |
| AI-E2E-TRIAGE | `e2e-triage` (sonnet, sin edición) | [Perfil_IA_Triador_E2E_v1.md](../roles/Perfil_IA_Triador_E2E_v1.md) | El triaje de fallos E2E se repetía a mano en cada ola de UI; los separa en regresión, flaky o entorno antes de tocar código. No sustituye a AI-SR-QA. |

Alta en un solo acto según el protocolo §9 (v1.7): perfil, fila en *Verificadores auxiliares*, mención en §1, subagente en `.claude/agents/` con `pnpm sync:agents` y este registro. Ninguno entra en la RACI ni recibe escalaciones.

## 12. Actualización 2026-10-31 — Revisor de pruebas ajustadas y ajuste del verificador de gates

**Origen:** tercera pasada del análisis `claude-code-setup`, implementación aprobada por el usuario titular del repositorio. Detalle en [INFORME-CLAUDE-CODE-AUTOMATIZACIONES-v1.0](INFORME-CLAUDE-CODE-AUTOMATIZACIONES-v1.0.md) §12.

| Identificador | Subagente | Perfil | Motivo |
| --- | --- | --- | --- |
| AI-TEST-CHANGE-REV | `test-change-reviewer` (sonnet, solo lectura) | [Perfil_IA_Revisor_Cambios_Pruebas_v1.md](../roles/Perfil_IA_Revisor_Cambios_Pruebas_v1.md) | En tres casos (ADR-100 el 2026-10-26, dos veces; MOD05 360° el 2026-10-31), ajustar una prueba «obsoleta» habría ocultado una regresión real con las suites en verde y GO de AI-GATE-VERIFIER. Solo los detectó la lectura del diff. Ningún verificador revisaba el ajuste de pruebas existentes. |

Alta en un solo acto según el protocolo §9 (v1.8): perfil, fila en *Verificadores auxiliares*, mención en §1, subagente en `.claude/agents/` con `pnpm sync:agents` y este registro. No entra en la RACI ni recibe escalaciones.

**Ajuste de AI-GATE-VERIFIER (perfil v1.1, sin cambio de categoría):**
- Si el diff toca un `*.module.ts`, la suite del paquete corre completa. Precedente: privacy B6, el 2026-10-29.
- G6.5 solo se marca con la corrida de CI del commit pusheado. Precedentes: CI de `main` en rojo sin que nadie lo viera el 12-10, el 16-10 y el 17-10.
- Las pruebas ajustadas se derivan a AI-TEST-CHANGE-REV, y el verificador nunca propone ajustar una prueba roja por «obsoleta».

## 13. Actualización 2026-11-07 — Carraca de conteos y criterio de simplicidad

**Origen:** contraste de la [referencia de metodología Karpathy](../referencias/REFERENCIA-KARPATHY-METODOLOGIA-IA-v1.0.md) con el método vigente; de sus candidatas, solo estas dos cubrían un hueco real (§10 de la referencia). Implementación aprobada por el usuario titular del repositorio.

**Carraca de conteos (gate 14 del protocolo v1.9 y gate homónimo de `AGENTS.md`).** Los gates exigían conteos reales al cierre, pero nada los comparaba con el inicio de la ola: una prueba borrada, saltada o que no corrió no cambia un verde. Ese hueco está detrás de varios incidentes registrados (caché de Turbo, `--passWithNoTests`, `describe.skip`, suites focales verdes con CI rojo, fixtures «obsoletos»).
- `iwana-test-evidence`: secciones «Línea base» (al iniciar la ola, en el plan o el INFORME) y «Comparación con la línea base» (al cerrar).
- AI-GATE-VERIFIER (perfil v1.2, paso 10 del subagente): una baja de `Tests`/`Suites` sin veredicto *justificado* de AI-TEST-CHANGE-REV, o un `skipped` nuevo sin causa, deja el gate de tests **sin evidencia**; un fallo ausente de la línea base, **falla**.
- `PROMPT-OPERATIVO-ACTIVAR-AI-EM-ARCH`: el plan de orquestación incluye la sección `## Linea base de pruebas`.

**Criterio de simplicidad (`AGENTS.md` → General Recommendations).** Criterio de revisión, no gate: a igual resultado gana el diff más chico, y el INFORME de cierre declara las líneas agregadas y quitadas de la ola.

**Descartadas por no mejorar el método** (detalle en la referencia §10): evaluador inmutable por permiso (lo cubre AI-TEST-CHANGE-REV sin romper TDD), bitácora de descartes, higiene de contexto, *lint* documental y autonomía sin confirmaciones. El set de evaluación privado queda diferido hasta que haya que elegir modelo o esfuerzo de un subagente.

## 14. Actualización 2026-11-09 — Auditoría de cruces, Ola 1

**Origen:** [INFORME-ROLES-AUDITORIA-CRUCES-v1.0](INFORME-ROLES-AUDITORIA-CRUCES-v1.0.md) (12 cruces, 9 contradicciones de versión, 3 afirmaciones sin fuente verificada) y su [plan](../plans/2026-11-08-roles-auditoria-cruces-orquestacion.md). La Ola 0 fue la publicación de la consolidación de skills (`43011278`, G6.5 ✅ 2026-11-09).

**Decisiones G0 (CTO, 2026-11-08, en bloque):** G0-1 = A (las ediciones de la consolidación de skills sin subida de versión se regularizan con una línea de changelog por perfil); G0-2 = Ola 1 solo sobre perfiles y anexo, sin RACI, gates ni capas; G0-3 = A (marcadores «requiere verificación» en las afirmaciones de §7); G0-4 = olas 2 a 4 se planifican al cerrar la Ola 1.

| Perfil | Versión | Hallazgos cerrados |
| --- | --- | --- |
| EMA (`Perfil_IA_EM_Architect_Unificado_v2.md`) | 2.6 → 2.7 | V1, C9, V3 |
| SRF (`Perfil_IA_Sr_Dev_Fullstack_v2.md`) | 2.1 → 2.2 | C9, V6 |
| FEP (`Perfil_IA_Frontend_Platform_Engineer_v1.md`) | 1.1 → 1.2 | V3 |
| DAT (`Perfil IA Senior Data Engineer ISP.md`) | 3.0 → 3.1 | C11 |
| OPS (`Perfil_IA_Platform_Ops_Engineer_v1.md`) | 1.0 → 1.1 | V7, C11, V3 |
| ANX (`Anexo_Regulatorio_Integraciones_ISP.md`) | 1.0 → 1.1 | V8, §7 (jornada 42 h) |
| PUX (`Perfil_IA_Product_Designer_UX_v1.md`) | 1.1 → 1.2 | C7, V4, V3 |
| DSO (`Perfil_IA_Design_System_Owner_v1.md`) | 1.2 → 1.3 | C7, V5, C6 (perfil) |
| QA (`Perfil_IA_Sr_Dev_QA_Testing_v1.md`) | 1.1 → 1.2 | C11, C10, V6, V9, V3 |
| SEC (`Perfil_IA_Security_Engineer_AppSec_v1.md`) | 1.1 → 1.2 | C11, V6, §7 (ARCO, AES-256/TLS 1.3) |

Ningún cambio toca RACI, gates, capas ni el protocolo; no requiere ADR (protocolo §9). G1 en verde tras T4 (`docs-governance`): la primera pasada detectó que el plan prescribía para DAT y OPS una cadena con un nivel «Baseline y Stack» ajeno a `PROT:248`, replicado en QA y SEC; se alinearon los cuatro perfiles (la baseline pasa a entradas de trabajo y DAT y OPS ganan la casilla de fuentes de diseño). Greps del plan §6 limpios fuera de changelogs y `PROT:323-325`; `pnpm audit:adr-citations` con `BLOQUEANTE: 0`. Detalle en la §9 del informe de cruces.

**Queda para las olas siguientes:** Ola 2 — protocolo v1.10 con C1, C2 (autoridad de bloqueo por cobertura de QA), C3, C4 (escalación y veto de SEC), C6 en el protocolo, C8, V2 y el orden de verificadores, más sus espejos en QA, SEC, DS-OWNER y PLAT-OPS. Ola 3 — C5 y C12. Ola 4 — prompts compactos de la Parte II y `.claude/agents/`. Se planifican al cerrar esta ola (G0-4).

**Deuda vista en la ejecución:** el nivel «Baseline … y `Stack_Tecnologico.md`» sigue dentro de la cadena de precedencia de EMA, SRF, FEP, PUX y DSO (fuera del G1; sin ola asignada: se incorpora al planificar las olas 2 a 4, G0-4); las cabeceras «Baseline de versiones: definido por sprint» de QA y SEC, y las menciones de sprint de SRF, DAT, OPS, EMA, FEP, PUX, DSO y `QA:86`/`QA:385`, quedan fuera de V6; las afirmaciones de §7 se cerraron el 2026-11-09 por decisión del CTO (cifras retiradas, TLS acotado al borde; informe de cruces §7); enlace roto previo en el informe vivo a `.cursor/rules/ai-em-arch.mdc`.

## 15. Actualización 2026-11-09 — Auditoría de cruces, Ola 2

**Origen:** [INFORME-ROLES-AUDITORIA-CRUCES-v1.0](INFORME-ROLES-AUDITORIA-CRUCES-v1.0.md) §10 (definición; texto congelado en §10.3) y su [plan](../plans/2026-11-09-roles-auditoria-cruces-olas-2-4-orquestacion.md) v1.2. Cuatro tramos en paralelo contra §10.3 (G0-11 = A): T1 protocolo, T2 espejos de gobierno e ingeniería, T3 espejos de diseño, calidad y seguridad, T4 verificadores y subagentes. Sin commit hasta T7; sin push (el tren lo ordena el usuario, ADR-107).

**Decisiones G0-5 a G0-11 (CTO, 2026-11-09, en bloque, con las recomendaciones de §10.6):** G0-5 = A (la Ola 3 se fusiona en la Ola 2); G0-6 = A (C12 sin mover autoridad, sin ADR); G0-7 = A (protocolo alineado con ADR-107 en la Ola 2); G0-8 = A (baseline a entradas de trabajo); G0-9 aprobado (menciones de sprint sin cambio); G0-10 = A (prompts ≤15 líneas + «Formatos»); G0-11 = A (cuatro tramos en paralelo).

| Archivo | Versión anterior → nueva | Dn aplicados |
| --- | --- | --- |
| `Protocolo_Colaboracion_Multiagente_v1.md` | 1.9 → 1.10 | D1–D9 |
| EMA (`Perfil_IA_EM_Architect_Unificado_v2.md`) | 2.7 → 2.8 | D1, D7, D10, D11 |
| SRF (`Perfil_IA_Sr_Dev_Fullstack_v2.md`) | 2.2 → 2.3 | D10, D11 |
| FEP (`Perfil_IA_Frontend_Platform_Engineer_v1.md`) | 1.2 → 1.3 | D10, D11 |
| OPS (`Perfil_IA_Platform_Ops_Engineer_v1.md`) | 1.1 → 1.2 | D7 |
| PUX (`Perfil_IA_Product_Designer_UX_v1.md`) | 1.2 → 1.3 | D11 |
| DSO (`Perfil_IA_Design_System_Owner_v1.md`) | 1.3 → 1.4 | D6, D10, D11 |
| QA (`Perfil_IA_Sr_Dev_QA_Testing_v1.md`) | 1.2 → 1.3 | D2 |
| SEC (`Perfil_IA_Security_Engineer_AppSec_v1.md`) | 1.2 → 1.3 | D4 |
| GAT (`Perfil_IA_Verificador_Gates_v1.md`) | 1.2 → 1.3 | D7, D9 |
| BND (`Perfil_IA_Verificador_Boundaries_v1.md`) | 1.0 → 1.1 | D3, D9 |
| CON (`Perfil_IA_Revisor_Contratos_v1.md`) | 1.0 → 1.1 | D9 |
| TCR (`Perfil_IA_Revisor_Cambios_Pruebas_v1.md`) | 1.0 → 1.1 | D9 |
| Subagentes `sr-qa.md`, `ds-owner.md`, `gate-verifier.md`, `boundary-reviewer.md` | sin versión | D2, D6, D9 |

**Gates.** G1 ✅ 2026-11-09 (plan §6 v1.2): versiones de §10.4 en las cabeceras, cadenas de D11 renumeradas, `pnpm sync:agents:check` en verde («OK: 14 agentes»), `pnpm audit:adr-citations` con `BLOQUEANTE: 0`. Los dos patrones de G1 que eran defecto del plan, no de la ejecución, se corrigieron en el plan v1.2: «Baseline del sprint y» admite los changelogs que lo citan (como el G1 de la Ola 1) y «merge readiness» se sustituye por la comprobación de la semántica retirada (`autoriza…merge` / `merge pendiente`, vacía), porque es el nombre del gate en el título de ADR-069 (aprobado) y ADR-107 no lo renombra. G3: esta §15 y §9.3 del informe de cruces, con `pnpm audit:doc-locations` en `BLOQUEANTE: 0` (3 AVISOs preexistentes en `.playwright-mcp/`, ajenos a la ola). G4: T6 (`docs-governance`), veredicto registrado en §9.3 del informe de cruces.

**Deuda vista en la ejecución:** el árbol trae trabajo ajeno en vuelo (specs de portal, otros `docs/informes/`); T7 commitea solo las 30 rutas del plan §5 T7 y deja el resto intacto. La Ola 4 arranca con el G1 de esta ola, sin esperar a su G6.5 (ADR-107 D3).

## 16. Actualización 2026-11-09 — Auditoría de cruces, Ola 4

**Origen:** [INFORME-ROLES-AUDITORIA-CRUCES-v1.0](INFORME-ROLES-AUDITORIA-CRUCES-v1.0.md) §10.5 (prompts compactos, G0-10 = A) y su [plan](../plans/2026-11-09-roles-auditoria-cruces-olas-2-4-orquestacion.md) (§5 T8–T10, §6 G1′). Tres tramos en paralelo: T8 (EMA, SRF, FEP, DAT, OPS), T9 (PUX, DSO, QA, SEC) y T10 (8 subagentes ejecutores + `pnpm sync:agents`). Sin commit hasta T13; sin push (tren siguiente, ADR-107).

| Archivo | Versión anterior → nueva | Prompt (líneas) |
| --- | --- | --- |
| EMA (`Perfil_IA_EM_Architect_Unificado_v2.md`) | 2.8 → 2.9 | 9 |
| SRF (`Perfil_IA_Sr_Dev_Fullstack_v2.md`) | 2.3 → 2.4 | 7 |
| FEP (`Perfil_IA_Frontend_Platform_Engineer_v1.md`) | 1.3 → 1.4 | 5 |
| DAT (`Perfil IA Senior Data Engineer ISP.md`) | 3.1 → 3.2 | 4 (primer prompt compacto) |
| OPS (`Perfil_IA_Platform_Ops_Engineer_v1.md`) | 1.2 → 1.3 | 4 |
| PUX (`Perfil_IA_Product_Designer_UX_v1.md`) | 1.3 → 1.4 | 5 |
| DSO (`Perfil_IA_Design_System_Owner_v1.md`) | 1.4 → 1.5 | 5 |
| QA (`Perfil_IA_Sr_Dev_QA_Testing_v1.md`) | 1.3 → 1.4 | 5 |
| SEC (`Perfil_IA_Security_Engineer_AppSec_v1.md`) | 1.3 → 1.4 | 5 |
| Subagentes `sr-backend.md`, `fe-platform.md`, `sec-eng.md` | sin versión | reconciliados (3 contradicciones) |
| Subagentes `prod-ux.md`, `ds-owner.md`, `sr-qa.md`, `data-eng.md`, `plat-ops.md` | sin versión | revisados sin cambio |

Todos los bloques son literales de §10.5 y caben en el techo de 15 líneas. En EMA, SRF, QA y SEC, «Formatos» y «Anti-patrones» quedan literales; los inventarios de piezas retiradas no dejan ninguna «sin destino».

**T10 — 3 contradicciones corregidas:** `sr-backend.md` usaba `[BLOQUEO TÉCNICO]` (C9, la Ola 1 lo corrigió en el perfil pero no en el subagente); `sec-eng.md` decía «Crítica bloquea merge y despliegue» (lenguaje pre-ADR-107, contra D4); `fe-platform.md` mandaba la librería UI nueva al orquestador (contra D10, es CTO vía ADR).

**Gates.** G1′ ✅ 2026-11-09 (plan §6): versiones de §5 T8 y T9 en las cabeceras —incluida T8-R, que sube la línea `**Versión:**` de EMA a 2.9 y de SRF a 2.4—; prompts ≤15 líneas y literales; `rg 'BLOQUEO TÉCNICO|Crítica bloquea merge y despliegue' .claude/agents` vacío; `pnpm sync:agents:check` en verde («OK: 14 agentes»); `pnpm audit:adr-citations` con `BLOQUEANTE: 0`. G3′: esta §16 y §9.4 del informe de cruces, con `pnpm audit:doc-locations` en `BLOQUEANTE: 0` (3 AVISOs preexistentes en `.playwright-mcp/`, ajenos). G4′: T12 (`docs-governance`), veredicto registrado en §9.4 del informe de cruces.

**Deuda no bloqueante (plan §6):** de la regla 12 de la Parte II de EMA, «se leen como documentación, no se invocan como tool» y «core-components define los tokens» no quedaron en la Parte I aunque el inventario las daba por cubiertas en §3.6; la norma sigue vigente por `AGENTS.md` y `PROMPT-OPERATIVO-ANALISIS-DISPATCH-v1.0.md` (Paso 3), de mayor precedencia. T10 anotó omisiones no contradictorias (verificadores no nombrados en `sr-backend`, `sr-qa` y `sec-eng`; split RSC en `fe-platform`; G6.5 en `plat-ops`): deuda baja, cada subagente remite a su perfil y al protocolo.

## 17. Actualización 2026-11-23 — Alta de AI-GITHUB-OPS, primer auxiliar operador

**Origen:** lluvia de ideas con gobernanza AI-EM-ARCH (perfil v2.9) a petición del usuario titular del repositorio; diseño aprobado en la misma sesión. Spec: [2026-11-23-perfil-github-ops.md](../specs/2026-11-23-perfil-github-ops.md).

| Identificador | Subagente | Perfil | Motivo |
| --- | --- | --- | --- |
| AI-GITHUB-OPS | `github-ops` (haiku; era sonnet al alta, vigente en §19; operador no destructivo) | [Perfil_IA_Operador_Plataforma_GitHub_v1.md](../roles/Perfil_IA_Operador_Plataforma_GitHub_v1.md) | La operación de la plataforma GitHub (PRs, issues, releases) y la vigilancia de la corrida post-push (ADR-107) se hacían a mano en cada ola. `plat-ops` escribe el CI pero no lo opera; `gate-verifier` reúne evidencia pero no re-ejecuta ni publica. |

**Enmienda del protocolo v1.11 (§9):** la categoría auxiliar pasa a «verificador u operador». El operador ejecuta operaciones acotadas no destructivas de su superficie a pedido del invocador (re-ejecutar un run de CI, publicar una release, crear una review); no decide alcance, no recibe escalaciones y la accountability del entregable queda en quien invoca. Precedente de acción acotada: `e2e-triage` re-ejecuta un test aislado. Sin ADR: no mueve autoridad hacia o desde el CTO; aprobado por el usuario titular.

**Alcance:** operación de plataforma (PRs/issues/labels/milestones) · CI post-push y apoyo G6.5 (nunca declara G6.5: la evidencia es de AI-GATE-VERIFIER, la consolida AI-EM-ARCH) · releases y trazabilidad G7. **Descartados en el diseño:** gobernanza del repo (protection/rulesets → bloque copiar-pegar para el usuario o la sesión ejecutora), triage de seguridad (AI-SEC-ENG) y skill `github-platform` (los procedimientos viven en el adaptador).

**Fronteras:** ADR-107 no cambia — publicación por trenes desde la sesión ejecutora; los PRs son superficie de review, no gate de merge. Push/merge/destructivos → bloque copiar-pegar para el usuario.

Alta en un solo acto según el protocolo §9 (v1.11): perfil, fila en *Verificadores auxiliares*, mención en §1, subagente en `.claude/agents/` con `pnpm sync:agents` y este registro. No entra en la RACI ni recibe escalaciones.

**Revisión `docs-governance` de cierre (2026-11-23):** GO con observaciones — 3 menores corregidas en el mismo acto, antes de publicar: atribución de protection/rulesets en esta §17 (son del usuario/sesión ejecutora, no de AI-PLAT-OPS), columna «Verificador» → «Auxiliar» en el cuadro del protocolo (decisión de vocabulario de EM-ARCH) y riesgo del límite normativo (no técnico) de no-edición declarado en la spec §8. Sin hallazgos bloqueantes.

## 18. Actualización 2026-11-30 — Alta de AI-REG-REV, revisor de trazabilidad regulatoria

**Origen:** análisis `claude-code-setup` del 2026-11-30; el usuario titular del repositorio pidió implementar sus recomendaciones en la misma sesión ([informe de automatizaciones](INFORME-CLAUDE-CODE-AUTOMATIZACIONES-v1.0.md) §13).

| Identificador | Subagente | Perfil | Motivo |
| --- | --- | --- | --- |
| AI-REG-REV | `regulatory-reviewer` (sonnet, solo lectura) | [Perfil_IA_Revisor_Regulatorio_v1.md](../roles/Perfil_IA_Revisor_Regulatorio_v1.md) | La regla «no inventar regulación» de `AGENTS.md` no tenía verificador. «ARCO ≤15 días» y «Jornada 42h» llegaron a dos perfiles sin fuente y solo las detectó la [auditoría de cruces](INFORME-ROLES-AUDITORIA-CRUCES-v1.0.md) §7. |

**Alcance:** que cada valor o cita normativa de un diff tenga fuente (norma con artículo, o ADR/PRD aprobado) y sea coherente entre código, seeds, pruebas, textos y documentos. **No interpreta la ley ni consulta la web:** un valor sin fuente se reporta como «requiere decisión del responsable del proyecto».

Alta en un solo acto según el protocolo §9 (v1.12): perfil, fila en *Verificadores auxiliares*, mención en §1, subagente en `.claude/agents/` con `pnpm sync:agents` y este registro. No entra en la RACI ni recibe escalaciones. Sin ADR: no mueve autoridad hacia o desde el CTO.

**Primera corrida (2026-11-30):** sobre `7f0e31a2..8a4c8149` en `docs/` (PQR de MOD10): 17 valores revisados, ninguno sin fuente, 5 incoherencias y 5 fuentes incompletas; resultado entregado al usuario, sin corregir. La fricción que reportó se incorporó al subagente (archivos nuevos extensos, opinión legal sin acta, búsqueda en código, origen del número de línea). El perfil del verificador de gates pasa a v1.4 para incluirlo en el orden previo a G6.

**Revisión `docs-governance` (2026-11-30):** 1 bloqueante y 7 menores, corregidos en el mismo acto: la consecuencia de ADR-092 se restauró y el cambio pasó a una sección de enmienda; orden de verificadores en `gate-verifier`, `boundary-reviewer` y el perfil de gates; descripción y conteo de `requesting-code-review`; precedente dejado solo en este informe.

## 19. Despacho automático en Claude Code (2026-11-30)

En los chats principales nuevos de Claude Desktop (Code), el bootstrap activa al orquestador desde el primer mensaje, también para revisiones y correcciones puntuales. Desde el 2026-12-21 (§20) el orquestador puede revisar, diagnosticar e investigar por sí mismo; todo cambio de código o pruebas se sigue delegando. En las sesiones secundarias se conserva el encargo recibido. Pendiente de verificar el primer despacho de un chat nuevo en Desktop. El padre clasifica cada bloque y lanza únicamente los roles que corresponden a la etapa y sus gates. El modelo y esfuerzo de base de cada subagente viven en su frontmatter en `.claude/agents/`. El padre puede cambiarlos por encargo. En la tabla, Opus y Sonnet corresponden a 5.6, Haiku a 5.5 y Fable a 5.2.

| Responsable | Etapa o entrega | Modelo y esfuerzo inicial | Cuándo ajustar |
| --- | --- | --- | --- |
| AI-EM-ARCH (sesión principal) | PRD/HLD, plan, despacho y consolidación de fase | Opus high | Conserva el modelo elegido por el usuario. Para una cuestión transversal pendiente tras Opus high, delega un análisis acotado en el rol competente. |
| `prod-ux` | Definición y UX | Sonnet medium | high si hay recorridos alternativos y criterios de aceptación en conflicto. |
| `ds-owner` | Contrato de componentes y carril rápido | Sonnet medium | high si cambia una primitive compartida o sus estados accesibles. |
| `sr-backend` | Factibilidad, API y backend | Sonnet medium | high para contratos aprobados con varios consumidores. Opus high para decidir transacciones, idempotencia o aislamiento. |
| `fe-platform` | Factibilidad, pantallas e integración | Sonnet medium | high si el flujo combina permisos, estado de sesión y recuperación de errores. |
| `data-eng` | Factibilidad de datos y migración | Opus high | xhigh para concurrencia o compatibilidad histórica que la evidencia disponible aún no explica. |
| `plat-ops` | Infraestructura, CI y despliegue | Sonnet medium | Opus high si cambia el procedimiento de recuperación o hay riesgo de pérdida de datos. |
| `sr-qa` | Estrategia, integración y regresión | Sonnet high | medium para un caso acotado. Opus high para diseñar una prueba que distinga dos causas plausibles. |
| `sec-eng` | Revisión de seguridad y tenancy | Opus high | xhigh para resolver una duda de aislamiento entre API, worker y base de datos. |
| `boundary-reviewer` | Revisión de límites y tenancy | Opus high | Sonnet medium para verificar un cambio de imports de alcance conocido. |
| `contract-drift-reviewer` | Revisión de contratos | Sonnet high | medium si el cambio es acotado y no afecta datos ya guardados (§22). Opus high si hay versiones coexistentes de un evento o consumidores con reglas incompatibles. |
| `test-change-reviewer` | Revisión de pruebas modificadas | Sonnet high | Opus high si aceptar una expectativa puede ocultar una regresión de negocio. |
| `regulatory-reviewer` | Trazabilidad normativa | Sonnet high | medium para una referencia única. Una fuente ausente se eleva al responsable del proyecto. |
| `e2e-triage` | Diagnóstico de E2E rojos | Sonnet medium | high cuando la traza admite varias explicaciones. |
| `gate-verifier` | Gates locales y evidencia de CI | Sonnet medium | high si hay divergencias de SHA, cobertura o conteos. |
| `github-ops` | Seguimiento de PR, CI y release | Haiku medium | low para consultar un estado. Sonnet medium para clasificar un fallo operativo. |
| `docs-governance` | Revisión documental al cierre | Haiku medium | Sonnet high si hay dos documentos vigentes con decisiones contradictorias. |

En casos de concurrencia con hipótesis comprobables, usa Opus `xhigh` para el bloque. Si persiste una pregunta transversal tras la investigación de Opus, lanza una nueva instancia del rol competente con Fable `high`, la evidencia recogida y un criterio de salida. Usa Fable `xhigh` si la investigación requiere seguir varias hipótesis durante una ejecución larga. Reserva `max` para petición expresa.

Al delegar con la herramienta Agent, selecciona el rol por `subagent_type`. Para la base, usa los valores de su definición. Para ajustar el esfuerzo pasa `effort`; para cambiar de familia pasa el alias `model` (`opus`, `sonnet`, `haiku` o `fable`) y el esfuerzo elegido. Una instancia reanudada conserva su selección. Ante una subida de nivel, entrega a la nueva instancia el hallazgo y los archivos relevantes. En el plan existente registra la selección prevista junto al rol y la razón de cada excepción. Conserva los siete elementos del encargo, el aprobador independiente y los permisos del perfil.

La prueba del 2026-11-30 mostró que, tras dos despachos de investigación, el padre creó la prueba y editó la corrección en turnos de confirmación. Su esfuerzo fue `medium` en los tres turnos. Se explicitó la continuidad del modo en la gobernanza, en el prompt de activación y en el bootstrap de Claude Code. Pendiente de comprobar en Desktop con dos turnos consecutivos: tras aprobar la corrección, el transcript del padre debe mostrar el despacho y el del subagente la edición.

El ajuste de esfuerzo por invocación requiere Claude Code 2.1.292 o posterior. El proveedor resuelve el alias en las excepciones. Si el cliente limita o sustituye una selección, informa lo observable. La vista `/tasks` muestra modelo y esfuerzo del subagente. [Configuración oficial de subagentes](https://code.claude.com/docs/en/sub-agents)

### Sesión principal por fase

Al activar una fase en Desktop, identifica su sesión principal por módulo, fase y ruta del plan vigente cuando exista. Reutiliza la principal al continuar la fase. Si la petición llega a otro chat y la principal es accesible, remítele el encargo. Al reanudar, consulta los encargos pendientes antes de lanzar otro. La principal conserva las decisiones, dependencias, gates y cierre.

| Situación | Acción del orquestador |
| --- | --- |
| Pregunta de gobierno, decisión o consolidación; lectura, diagnóstico o revisión que no exige independencia | Resuelve en la principal. |
| Implementación o prueba acotada cuyo resultado alimenta el siguiente paso; revisión que exige independencia (seguridad, boundaries, contratos, gates), que se divide en piezas o que exige leer mucho que la principal no necesita conservar | Lanza el rol con `Agent` según la matriz. Puede haber varios subagentes en paralelo. |
| Trabajo autorizado con objetivo y entrega propios que puede avanzar por separado y necesita seguimiento posterior | Reutiliza una sesión secundaria del mismo encargo o inicia una. Comprueba que las escrituras no se solapen y que el destino disponga de los archivos, servicios y permisos necesarios. |

Para una secundaria, envía el encargo del bloque con fase y principal de retorno, rol, selección de modelo y esfuerzo prevista, alcance y evidencia esperada. La secundaria ejecuta ese bloque. En el plan existente o el resumen de la principal deja el enlace o ID observable y el estado. Al recibir el resultado, coteja la evidencia con el criterio de aceptación y consolida en la principal. Una tarea sugerida queda pendiente hasta que Desktop confirme su inicio.

En una sesión local o SSH, usa la tarjeta de tarea sugerida cuando corresponda. El usuario inicia la nueva sesión con **Start**. Mientras tanto, sigue los bloques disponibles. Si la superficie carece de tarjeta y el trabajo cabe en un subagente, usa `Agent`. En un **Project** ya autorizado para trabajo en la nube, el coordinador puede iniciar y seguir un hilo directamente. Mantén en el entorno local los encargos que dependan de cambios sin publicar, PostgreSQL o Redis de desarrollo. [Sesiones de Desktop](https://code.claude.com/docs/en/desktop#start-a-task-that-claude-suggests) · [Projects](https://code.claude.com/docs/en/claude-projects)

Ejemplo MOD11: delega la regresión del cierre retrasado a un subagente. Si también se autorizó investigar OTs históricas afectadas, esa investigación puede tener una sesión local propia y devolver sus resultados a la principal.

## 20. Actualización 2026-12-21 — Auditoría de prompts contra la guía de harnesses

Auditoría de la gobernanza de agentes contra «Unhobbling agent harnesses» (Anthropic, 2026-12-08) y la rúbrica `prompt-audit` de la skill `claude-api`. Alcance: `AGENTS.md`, `CLAUDE.md`, `.agents/BOOTSTRAP.md`, protocolo, perfiles de rol, subagentes, prompts operativos y 12 skills de flujo. Sin historial de git ni medición de efecto. El usuario titular del repositorio aprobó corregir los nueve hechos que el repo contradecía y, después, las dos contradicciones entre reglas (filas 10 y 11), resueltas por precedencia, el ajuste de delegación de la fila 12 y el de lectura de los subagentes de la fila 13:

| # | Archivo | Corrección |
| --- | --- | --- |
| 1 | `Perfil_IA_EM_Architect_Unificado_v2.md` (v2.10) | Cita el protocolo vigente (v1.13 tras la fila 10); decía v1.10 |
| 2 | `.agents/BOOTSTRAP.md` | Retira «no existe `.claude/skills/`»: hay punteros generados (ADR-092) |
| 3 | `PROMPT-OPERATIVO-ANALISIS-DISPATCH-v1.0.md`, `TEMPLATE-PROMPT-LANZAMIENTO.md` | Claude Code descubre las skills por los punteros; ya no «solo documentación» |
| 4 | `PROMPT-OPERATIVO-ANALISIS-DISPATCH-v1.0.md` | Retira la regla de `ui-ux-pro-max`, skill que no está en disco; quedan cuatro reglas |
| 5 | `PROMPT-OPERATIVO-ACTUALIZAR-INFORME-VIVO-v1.0.md`, `PROMPT-OPERATIVO-REVISAR-BOUNDARY-MODULITH-v1.0.md` | Retiran `.github/copilot-instructions.md`, que no existe |
| 6 | `.agents/skills/brainstorming/SKILL.md` | Retira tres skills que no están en el catálogo |
| 7 | `.agents/skills/writing-plans/SKILL.md` | Plantilla de tarea en TypeScript y Jest; era Python y `pytest` |
| 8 | `Perfil_IA_Sr_Dev_QA_Testing_v1.md` (v1.7) | Retira Faker: ningún `package.json` lo declara |
| 9 | `PROMPT-OPERATIVO-ACTIVAR-AI-EM-ARCH-v1.0.md`, perfil AI-EM-ARCH §3.6, §7, §10.13 y Parte II | Launcher solo en ola multiagente o de otra sesión (ADR-107 D8.2) |
| 10 | `Protocolo_Colaboracion_Multiagente_v1.md` (v1.13) §1 | Modo de sesión por superficie, como `AGENTS.md`: orquestador en chats principales de Claude Desktop, ejecutor en las demás; decía ejecutor en cualquier cliente |
| 11 | `.agents/skills/executing-plans/SKILL.md` | La prohibición de implementadores en paralelo se acota a los mismos archivos; con archivos disjuntos y contrato congelado corren en paralelo, como el protocolo §3bis |
| 12 | `CLAUDE.md` y §19 de este informe | El orquestador puede revisar, diagnosticar e investigar por sí mismo; lanza un rol de solo lectura cuando el trabajo se divide, exige mucha lectura o necesita una revisión independiente. Todo cambio de código o pruebas se sigue delegando: el límite «sin código productivo» y la decisión del 2026-11-30 (§19) no cambian |
| 13 | Los 8 subagentes ejecutores de `.claude/agents/` (y sus generados de OpenCode y Codex) | La sección «Fuente de verdad» deja de exigir el perfil completo y el protocolo en cada encargo: se aplica siempre el prompt base del perfil (de 7 a 68 líneas según el rol); el resto del perfil se lee ante una duda de autoridad, formato o escalación, y del protocolo solo la sección que el encargo toque. `AGENTS.md` y el contexto del módulo no cambian; `sec-eng` conserva «nunca revisas sin PRD y HLD». Prueba del 2026-12-21 con `sec-eng` sobre un diff de dos DTO (solo saltos de línea): veredicto correcto con 3 llamadas a herramientas, pero la primera redacción («bastan este archivo y el encargo») hizo que no abriera ni el prompt base ni PRD/HLD; se corrigió a «lee siempre el prompt base». Segunda corrida con la redacción corregida, mismo encargo: mismo veredicto, abrió solo la Parte II del perfil (líneas 310-377) y nada del protocolo, 5 llamadas frente a 3 y unos 45.700 tokens frente a 44.000. Tercera corrida, `sr-qa` en Sonnet 5.5 con una revisión de solo lectura de specs ajustados del CRM (unas 80 líneas de diff): abrió solo la Parte II de su perfil (líneas 341-396), nada del protocolo ni de las skills; 20 llamadas, unos 127.000 tokens, 131 s; hallazgos con `archivo:línea` cotejados en la principal. Tres corridas de solo lectura, sin comparación contra la definición anterior y sin encargos de implementación |

Pendientes de decisión del CTO, sin cambio aplicado:

- Que el orquestador ejecute arreglos acotados: descartado por el titular el 2026-12-21. Exigiría cambiar el límite «sin código productivo» y definir quién revisa lo que escribe el orquestador.
- Historial de versiones dentro de protocolo, perfiles e `INDEX.md`; moverlo aquí exige cambiar la regla del protocolo §9.
- Reescritura de las skills de flujo heredadas (`verification-before-completion`, `systematic-debugging`, `receiving-code-review`, `executing-plans`, `writing-plans`, `brainstorming`) y reducción de la matriz de dispatch.

### Cierre frente a la guía (2026-12-21)

Segunda pasada sobre los mismos archivos, patrón por patrón. Verificación: `sync:skills:check`, `sync:agents:check`, `sync:mcp:check` y `audit:doc-locations` en verde; `audit:adr-citations` con 0 bloqueantes; `test:tooling` 411 pasan, 0 fallan, 2 omitidas.

| Patrón de la guía | Estado | Evidencia |
| --- | --- | --- |
| Hechos desfasados y reglas que se contradicen | Cerrado | Filas 1 a 11; las citas que quedan son de historial |
| Delegación obligatoria | Parcial, por decisión | Fila 12: lecturas a criterio del orquestador; código y pruebas se delegan siempre |
| Lectura fija antes de cada encargo | Cerrado en ejecutores | Fila 13, tres corridas de solo lectura; los 8 auxiliares no se tocaron |
| Énfasis en mayúsculas | Cerrado | 0 en `AGENTS.md`, `CLAUDE.md`, bootstrap, subagentes, prompts operativos y las seis skills de flujo (fila 14) |
| Revisor por paso | Cerrado | Fila 14: `executing-plans` pide una revisión independiente por ola, y por tarea solo en seguridad, tenant, migraciones, dinero o contrato compartido |
| Rituales de verificación y andamios de razonamiento | Cerrado | Fila 14: las tres skills pasan de reglas absolutas a principio, razón y criterio de cierre |
| Presupuestos de tokens o de turnos | No aplica | Ningún tope en subagentes ni prompts |
| Roles fijos de subagente | Se conserva | RACI y separación productor-aprobador: límite duro, no andamio |
| Límites duros y aprobaciones | Se conserva | Hooks, gates y aprobación del CTO sin cambio |
| Medir antes y después | Sin hacer | No hay línea base de tokens ni de tiempo por fase |

Después del cierre, el titular pidió corregir lo abierto (fila 14) y los modelos desfasados:

| # | Archivo | Corrección |
| --- | --- | --- |
| 14 | `.agents/skills/{verification-before-completion,systematic-debugging,receiving-code-review,executing-plans,writing-plans,brainstorming}/SKILL.md` | Las seis skills heredadas se reescriben sin énfasis en mayúsculas, amenazas ni frases de anuncio, con el porqué de cada regla; pasan de 1.137 a 463 líneas. Se conservan los límites: aprobación del diseño antes de implementar, causa antes del arreglo, evidencia antes de afirmar, sin commit por tarea. `executing-plans` cambia la revisión en dos etapas por tarea por una revisión independiente por ola |
| 15 | Este informe, §10.1 y la fila de `github-ops` | `boundary-reviewer` figura como opus y `github-ops` como haiku, igual que sus definiciones y el §19 |
| 16 | `.claude/agents/sr-backend.md` y sus generados | El prompt de ejecución se exige en olas de fase; un arreglo acotado se implementa con el encargo que lo delega. Decía «sin prompt de ejecución no implementes», que chocaba con la delegación de arreglos de `CLAUDE.md` |
| 17 | Protocolo (v1.14) §9 y los 19 documentos de `docs/roles/` | El historial de versiones pasa de la cabecera a una sección final. Traslado sin cambio normativo: los perfiles no suben versión |
| 18 | `AGENTS.md` → Skills Dispatch, prompts de activación y de análisis de dispatch, perfil AI-EM-ARCH (v2.10) y skill `iwana-cierre-fase` | La matriz de dispatch se exige solo en olas multiagente o de otra sesión, la condición del launcher, y pierde la lista de skills descartadas |
| 19 | 14 definiciones de `.claude/agents/` (2026-12-22) | El modelo fijado pasa de `claude-opus-5-5` a `claude-opus-5-6` (3 roles) y de `claude-sonnet-5-5` a `claude-sonnet-5-6` (11 roles); Haiku sigue en 5.5, no hay 5.6. Mismo precio. La versión por familia del §19 se corrigió el 2026-12-24. **Efecto comprobado el 2026-12-24:** en los registros de sesión, los subagentes con Opus o Sonnet corrieron en 5.6 el 23 y el 24 de diciembre, sin ninguno en 5.5; el 22 convivieron ambas versiones. El esfuerzo se calibró para 5.6 el 2026-12-24 (§22) |

Queda abierto: la medición antes y después (sin línea base). Las skills reescritas y las tres decisiones de las filas 16 a 18 no se probaron con un encargo real.

## 21. Actualización 2026-12-23 — Auditoría de prompts de la configuración de Claude Code

Segunda pasada de `prompt-audit`, limitada a lo que carga una sesión de Claude Code. Sin medición de efecto.

| # | Archivo | Corrección |
| --- | --- | --- |
| 1 | `AGENTS.md` → comandos | `build`, `lint` y `typecheck` con `--concurrency=1`: `guard-bash` niega la forma sin tope. Revertir y restaurar se marcan como tareas del usuario |
| 2 | `AGENTS.md` → asistentes activos | Agrega Claude Desktop |
| 3 | `test-change-reviewer`, `github-ops` | Retiran relato de incidentes y redacción relativa a una versión anterior |
| 4 | `prod-ux` | La spec UX vive solo en `docs/specs/`, como fija `AGENTS.md` |
| 5 | `data-eng`, perfil Data Engineer, skills `iwana-tenant-migration` y `database-migration` | El `down()` se prueba con una spec de integración; los comandos de reversión los ejecuta el usuario |
| 6 | `gate-verifier`, skill `iwana-test-evidence` | Cobertura solo de los paquetes tocados y en la misma corrida de pruebas; la del monorepo la corre CI |
| 7 | `AGENTS.md`, `INDEX.md` y cuatro subagentes | Salen las skills `engineering:*`: el plugin no está activo en la cuenta |
| 8 | Skill `core-components` | Sin el relleno que alineaba sus tablas: de 167 KB a 52 KB, sin cambio de contenido |
| 9 | `.agents/BOOTSTRAP.md` | Retira `GEMINI.md`, que no existe, y el orden de lectura duplicado; nombra Claude Desktop y la fuente única de MCP |
| 10 | Protocolo §gates, prompt de análisis de dispatch y playbooks de cinco skills | Comandos en la forma que acepta `guard-bash`: `--concurrency=1` y `pnpm` en lugar de `npm`/`npx` |

**Delegación:** el usuario titular ratificó de nuevo que todo cambio de código o pruebas se delega. **Worktrees:** aprobó retirar `amazing-curie-3dfa02` y `eager-almeida-676037`, que cargaban reglas anteriores al 2026-12-21; sus ramas se conservan con `cda44b6c` y `ae42210a`, que no están en `main`.

## 22. Actualización 2026-12-24 — Calibración del esfuerzo para 5.6

La [guía de esfuerzo](https://platform.claude.com/docs/en/build-with-claude/effort) pide volver a probar el nivel al pasar a 5.6 y empezar en `medium`. Se repitieron en `medium`, dos veces cada uno, cuatro encargos reales que ya habían corrido en `high` con 5.6, sobre copias congeladas en su commit y sin la historia posterior. El de contratos se repitió también en `high` como control.

| Rol y rango | Hallazgos en `medium` frente a `high` | Costo estimado por corrida, `high` → `medium` | Decisión |
| --- | --- | --- | --- |
| `contract-drift-reviewer`, `09ccdd1a..c14b3161` | El defecto mayor (contacto operativo contado como autorización, corregido en `f2507ada`) salió en las 4 corridas. Dos menores, uno sobre datos ya guardados, salieron en 2 de 2 en `high` y en 0 de 2 en `medium` | 1,31 y 1,18 → 0,82 y 0,69 USD | Sigue en `high`; `medium` para cambios acotados |
| `sec-eng`, `ea83cd61..33a87840` | Mismo veredicto y mismo hallazgo medio. `medium` no citó el cierre por API de una orden sin iniciar; sumó en 2 de 2 un hallazgo bajo que `high` no dio | 1,37 → 1,27 y 0,89 USD | Sigue en `high` |
| `test-change-reviewer`, mismo rango | Mismos tres hallazgos. `medium` no citó una observación marcada fuera de alcance; sumó un documento desactualizado | 0,54 → 0,64 y 0,52 USD | Sigue en `high`: bajar no ahorra |
| `boundary-reviewer`, mismo rango, solo `apps/api` | Mismo GO y mismo hallazgo menor. El diff no tenía defectos, así que no distingue niveles | 0,32 → 0,43 y 0,24 USD | Sigue en `high` |

Ninguna definición de `.claude/agents/` cambia. El costo se calcula con los tokens registrados y los precios de la API; no es facturación.

**Límites:** un caso por rol y una o dos corridas por nivel. No se midieron `data-eng` (sin encargos en 5.6), `regulatory-reviewer` ni `sr-qa` (en `high`), ni si los roles en `medium` ganarían con `high` o perderían con `low`.
