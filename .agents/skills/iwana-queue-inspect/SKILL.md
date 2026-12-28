---
name: iwana-queue-inspect
description: "Inspección de solo lectura de las colas BullMQ del Redis de desarrollo: conteos por estado y últimos fallos con su motivo. Usar al depurar relay, eventos, DLQ o recibos de OT, o antes de afirmar que una cola quedó drenada. No usar para escribir productores o consumidores (→ nestjs-expert)."
metadata:
  category: backend
  triggers: BullMQ, cola, job fallido, DLQ, relay, outbox, Redis, worker, drenada, failedReason
---

# Colas BullMQ en dev (solo lectura)

Solo lectura. Nunca `DEL`, `FLUSH*`, `XTRIM`, `ZREM` ni scripts de BullMQ que muevan,
reintenten o limpien jobs. Si hace falta actuar sobre una cola, se reporta y lo decide
el usuario.

## Cómo conectar

Vía única: `redis-cli` dentro de `iwana_redis_dev` con el usuario ACL `iwana_readonly`
(solo `bull:*`; cualquier escritura responde `NOPERM`). La contraseña (`REDIS_PWD`) sale
de `.claude/mcp-redis.local.env` y entra por stdin: nunca en la línea de comandos ni
impresa. Desde la raíz del repo, un comando Redis por línea:

```bash
{
  sed -n 's/^REDIS_PWD=/AUTH iwana_readonly /p' .claude/mcp-redis.local.env
  cat <<'EOF'
LLEN bull:<cola>:wait
ZCARD bull:<cola>:failed
EOF
} | docker exec -i iwana_redis_dev redis-cli
```

La primera respuesta es el `OK` del `AUTH`. Si falta el archivo o aparece `WRONGPASS`
(el usuario vive en memoria y se pierde al recrear el contenedor), ejecuta
`pnpm dev:redis-readonly-user` y repite. Si `.env` fija `DOCKER_CONTEXT`, usa ese mismo
con `docker --context`.

## Colas

Prefijo por defecto de BullMQ: `bull` (el repo no define otro; confírmalo con
`SCAN 0 MATCH bull:*:meta COUNT 1000`).

No hay lista fija: las colas cambian con cada módulo. Localiza la cola en el código, desde la raíz del repo:

1. **Nombres compartidos entre API y worker:** `packages/shared/src/constants/queue-names.ts`.
2. **Nombres definidos junto a su módulo** (en `*.constants.ts`, en el propio procesador o en un contrato de `packages/shared/src/contracts/`):

   ```bash
   git grep -nE "(QUEUE|DLQ)[A-Z_]* *= *'[a-z0-9:-]+'" -- apps packages ':!*.spec.ts' ':!*.spec.tsx'
   ```

   Devuelve `ruta:línea:export const <CONSTANTE> = '<nombre efectivo>'`. Incluye los del archivo compartido. Descarta las constantes que no son colas (nombres o ids de job, anclas de UI). Usa `git grep`, no `grep -r`: este último recorre `node_modules` y no termina.

3. **Confirma que la cola se registra o se consume** antes de inspeccionarla:

   ```bash
   git grep -nE "(registerQueue|@Processor|InjectQueue).*<CONSTANTE>" -- apps packages ':!*.spec.ts'
   ```

   Algunas colas del worker se registran en bloque desde una lista de `queue-names.ts`; si el segundo comando no muestra `registerQueue`, busca la constante en ese archivo.

El nombre efectivo es el literal entre comillas: es la `Q` de `bull:Q:*`. Una misma cola puede estar declarada en más de un archivo (API y worker); el literal debe coincidir.

## Pasos

1. **Conteos por estado** de la cola `Q`:
   - `LLEN bull:Q:wait` · `LLEN bull:Q:active` · `LLEN bull:Q:paused`
   - `ZCARD bull:Q:delayed` · `ZCARD bull:Q:prioritized` · `ZCARD bull:Q:failed`
   - `ZCARD bull:Q:completed` (puede estar recortado por `removeOnComplete`)
2. **Últimos fallos:** `ZREVRANGE bull:Q:failed 0 4` y, por cada id,
   `HMGET bull:Q:<id> name failedReason atm processedOn finishedOn` (`atm` = intentos hechos).
3. **Payload con cuidado.** El campo `data` lleva identificadores de tenant y de
   entidad. Resume sus claves; no lo copies completo en el chat ni en un INFORME.
4. **Entrega** una tabla `cola · wait · active · delayed · failed` y, si hay fallos,
   `jobId · name · motivo · intentos`. Una cola «drenada» exige `wait`, `active` y
   `delayed` en 0 en la misma lectura.

## Límites

- Es Redis de desarrollo. Nunca apuntes este skill a producción.
- Para diagnosticar el porqué de un fallo en el código, deriva a `systematic-debugging`
  y a `nestjs-expert` (`references/colas-bullmq.md`).
