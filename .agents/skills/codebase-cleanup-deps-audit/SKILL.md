---
name: codebase-cleanup-deps-audit
description: "Auditoría de dependencias pnpm: avisos de seguridad, overrides, licencias y paquetes desactualizados. Usar cuando se auditan o actualizan dependencias, antes de un release o cuando falla el paso de auditoría del CI. No usar para el workspace o la caché de Turbo (→ subagente plat-ops) ni para revisar código (→ security-auditor)."
---

# Auditoría de dependencias

Solo pnpm. El lockfile cambia únicamente con `pnpm install` o `pnpm add`.

## Qué está vigilado y qué no

| Riesgo | Control real |
| --- | --- |
| Aviso crítico en producción | El job `static` de `ci.yml` ejecuta `pnpm audit --prod --audit-level critical` y falla (gate «No critical vulnerabilities» de `AGENTS.md`) |
| Aviso alto, moderado o bajo | No bloquea el CI: se corrige o se registra |
| Secretos en el código | **Ninguno automático** en CI, pre-commit ni hooks: se revisa el diff a mano |
| Paquetes del sistema en las imágenes Docker | Ninguno: ADR-073 (propuesto) sigue sin aprobar |

## Auditar

```bash
pnpm audit --prod
pnpm audit --prod --json | jq -r '.advisories[] | [.severity, .module_name, .github_advisory_id, .patched_versions, .findings[0].paths[0]] | @tsv'
pnpm why <paquete> -r
pnpm outdated -r
pnpm licenses list --prod
```

`pnpm audit` sale con código 1 ante cualquier aviso: léelo antes de llamarlo fallo.

| Severidad | Qué hacer |
| --- | --- |
| Crítica | Bloquea merge y release |
| Alta | Corregir antes del release, o excepción del CTO con condición de cierre |
| Moderada | Corregir si hay parche sin salto de major; si no, registrar motivo y disparador de revisión |
| Baja | Registrar |

El registro vivo de resueltos y aceptados es `docs/informes/INFORME-PLAT-DEPS-CRITICAS-CIERRE-v1.0.md` §13: consúltalo antes de reabrir un aviso ya aceptado.

## Corregir

1. **Dependencia directa.** Sube la versión en el `package.json` que la declara. Una major es una migración: lee su guía y presupuesta las pruebas.
2. **Dependencia transitiva.** Sube primero la directa que la trae (`pnpm why`). Si no basta, añade un override en `pnpm-workspace.yaml` → `overrides`; el `package.json` raíz no lleva sección `pnpm`.
   - Rango vulnerable a la izquierda y **tope de major** a la derecha: `nanoid@<3.3.18: '>=3.3.18 <4.0.0'`. Sin tope, pnpm salta a la major más nueva; es lo que deja `pnpm audit --fix`.
   - Si solo falla una rama, acótalo al padre: `'@nestjs/swagger>js-yaml': '>=5.4.1 <6.0.0'`.
   - Confirma con `pnpm why <paquete> -r` que la versión cambió. Un override que no afecta a nada se retira.
   - `ioredis: '5.10.0'` no es un parche: mantiene una sola copia para la API, el worker y BullMQ.
3. **Lockfile.** `pnpm install` y luego `pnpm install --frozen-lockfile`. El pre-commit lo formatea con Prettier; si el diff sale enorme, falta ese paso (`pnpm exec prettier --write pnpm-lock.yaml`).
4. **Scripts de instalación.** pnpm los bloquea. Permite uno en `allowBuilds` solo si el paquete no funciona sin él.
5. **Pruebas.** Lint, typecheck, build y tests de los paquetes afectados, en serie. Si cambia el tratamiento de una entrada HTTP, un archivo o una sesión, revisión de `sec-eng`.
6. **Registro.** GHSA en el mensaje del commit y fila en el informe vivo.

## Dependencia nueva

- Primero la escalera de «Escritura mínima» (`AGENTS.md`): el repo, la plataforma o una dependencia ya instalada suelen bastar. Una librería de UI o un cambio de stack exige ADR.
- MIT, Apache-2.0, BSD e ISC pasan. GPL, AGPL, LGPL, licencias con restricciones de uso (Hippocratic, Commons Clause) o «Unknown» las decide el CTO. Lee la licencia del paquete instalado, no la que dice un documento.
