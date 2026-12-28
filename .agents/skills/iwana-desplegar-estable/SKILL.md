---
name: iwana-desplegar-estable
description: "Actualiza el entorno estable de la LAN a un commit local con scripts/lan/desplegar-estable.mjs: prepara sin tocar lo que corre, cambia con copia verificada, comprueba con CA-11, deja acta y sabe revertir. Usar cuando el usuario pide desplegar o actualizar el estable. No usar para producción (exige G7), para commitear o publicar (→ iwana-checkpoint-commit) ni sin esa petición expresa."
disable-model-invocation: true
metadata:
  category: workflow
  triggers: desplegar al estable, actualizar el estable, entorno estable, release LAN, revertir el estable, acta de despliegue, CA-11 remoto
---

# Desplegar en el entorno estable

**Argumentos:** el commit (por defecto, `HEAD` de `main`) y, si las hay, las comprobaciones propias del cambio.

Norma: `docs/runbooks/RUNBOOK-RELEASE-ROLLBACK-v1.0.md` §1.3 y `docs/adrs/ADR-107-Publicacion-por-Lotes-y-G6.5-Asincrono.md` D3 y D5. Si esta skill diverge, prevalece el runbook. El estable usa datos de prueba; **producción no se despliega con esto**.

## Quién lo hace

La sesión principal comprueba el paso 0, delega los pasos 1 a 4 en un solo encargo a `plat-ops` y revisa el resultado. El encargo lleva el SHA completo, la autorización literal del usuario y las comprobaciones propias del cambio. En una sesión ejecutora, los pasos los corre ella misma.

## Reglas que no se negocian

1. **Sin orden del usuario no hay ventana.** La orden de desplegar ya es la autorización: se cita literal en `--autorizacion` y no se vuelve a pedir. Preparar no la sustituye.
2. **El archivo de variables del estable (`stable.env`) no se lee, copia, imprime ni escribe.** Si falta una variable, dale al usuario el nombre y para. `guard-bash` lo bloquea.
3. **Solo el script toca los contenedores.** Nada de `docker compose up` a mano: sin `--no-deps` recrearía PostgreSQL, y sin los tres archivos de Compose nginx pierde 8443 y 9443.
4. **Nunca** `down`, `-v`, ni borrar volúmenes, copias, imágenes o carpetas de release.
5. **Si el script para, se informa el motivo.** No se repite a mano el paso que falló ni se salta una comprobación.

## Pasos

### 0. Qué entra

```bash
docker inspect iwana_api_prod --format '{{.Config.Image}}'   # lo que corre: se lee aquí, no de una nota
git log --oneline <sha-que-corre>..<sha-nuevo>
```

- Cada commit necesita su gate local en verde (G6). No se espera el CI ni se publica antes.
- Si entran commits de otra sesión que el usuario no mencionó, díselo antes de seguir.
- **Sí esperan un CI verde de ese mismo commit** (ADR-107 D3): cambios de CI, Compose, Dockerfiles o nginx, migraciones con NOT NULL, CHECK o FK, y correcciones de un rojo de `main`. El script detecta todas menos la última: esa la compruebas tú.

### 1. Preparar (no toca lo que corre)

```bash
node scripts/lan/desplegar-estable.mjs preparar <sha> [--g65=<id de la corrida>]
```

Pide el SHA completo (40 caracteres). Clona limpio, construye las cinco imágenes en serie, valida la configuración, compara nginx y los servicios de datos con lo que corre, hace la copia previa y, si hay migraciones, las ensaya en una base desechable. Tarda de 1 a 5 minutos con caché: lánzalo en segundo plano. Deja la carpeta `~/Documentos/iwana-release-<sha8>.XXXX`, que usan los pasos siguientes. Si falla, corrige el motivo y repítelo: reutiliza esa carpeta y sus imágenes.

`--g65` solo vale con la corrida del workflow `CI` de ese mismo commit en verde.

### 2. Cambiar (la ventana: unos 20 s sin servicio)

```bash
node scripts/lan/desplegar-estable.mjs cambiar <carpeta> --autorizacion="<cita literal del usuario>"
```

Para las aplicaciones, copia sin escrituras, migra y arranca en orden. Córrelo en primer plano y no lo interrumpas: con la ventana a medias las aplicaciones quedan paradas. Con `--dry-run` muestra los comandos sin ejecutarlos.

| Si falla | El script | Tú |
| --- | --- | --- |
| La copia, o el migrador sin aplicar nada | Rearranca la versión anterior | Informa el motivo |
| Un servicio nuevo no llega a `healthy`, sin migraciones aplicadas | Guarda sus logs y revierte solo | Informa y lee esos logs |
| Cualquier cosa con migraciones ya aplicadas | Para, sin arrancar ni revertir | `[BLOQUEO]`: la API anterior con el esquema nuevo no está verificada. Decide el usuario (runbook §1.3 y §6) |

### 3. Verificar

```bash
node scripts/lan/desplegar-estable.mjs verificar <carpeta>
```

Cubre salud, versión, accesos, CA-11 completo y errores en los logs. Además comprueba **lo que cambió**: que las rutas nuevas estén mapeadas y respondan 401 sin sesión, no 404. No inicies sesión con cuentas de personas ni toques datos de la empresa.

### 4. Cerrar

- Añade al acta las comprobaciones propias del cambio y lo que no se pudo probar.
- Si el CI de ese commit sale rojo después: se congelan los trenes y, si afecta a lo desplegado, se revierte (ADR-107 D5).
- Si el disco pasa del 70 %, propón al usuario qué imágenes y carpetas antiguas retirar. No las borres por tu cuenta.

## Revertir

```bash
node scripts/lan/desplegar-estable.mjs revertir <carpeta> --motivo="<qué falló>"
```

Vuelve a las imágenes anotadas en el acta, sin tocar la base. Se niega si el despliegue aplicó migraciones.

## Lo que el script no cubre

- **Bloqueo huérfano:** si un despliegue murió de golpe, queda `~/Documentos/.iwana-despliegue.lock` con su número de proceso. Comprueba que ese proceso ya no existe y revisa el estado de los contenedores antes de borrarlo.
- **nginx cambió:** `preparar` se detiene, aunque haya `--g65`. Sigue los pasos 3, 5 y 6 del runbook, con nginx siempre antes que la API; la ruta de la configuración la cambia el usuario en `stable.env`.
- **Un servicio de datos cambió** (PostgreSQL, Redis, MinIO, Typesense): va aparte, con el runbook §5.6.

## Entrega

SHA anterior y nuevo, tiempo sin servicio, conteo de migraciones antes y después, resultado de CA-11, errores en logs, ruta y suma de las dos copias, ruta del acta, y qué no se verificó.
