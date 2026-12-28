# RUNBOOK — Release y rollback

**Tipo:** Runbook operativo
**Módulo:** TRANSVERSAL — Plataforma / release / recuperación
**Versión:** 1.10
**Fecha:** 2026-12-28 (v1.9: 2026-11-28; v1.8: 2026-11-28; v1.7: 2026-11-26; v1.6: 2026-11-24; v1.5: 2026-11-24; v1.4: 2026-09-12; v1.3: 2026-09-12; v1.2: 2026-08-08; v1.1: 2026-08-02; v1.0: 2026-07-30)
**Autor:** AI-PLAT-OPS
**Estado:** Vigente. Documentado; **no autoriza producción**. Desde 2026-08-01 existe evidencia ejecutada de **reversibilidad de migraciones** (revert public 020 y revert tenant 099 con re-aplicación, ver [evidencia R3.4](../informes/INFORME-PLAT-OPS-R3.4-EVIDENCIA-v1.0.md)). El ensayo de rollback por componente/imagen y las pruebas de restore global/tenant siguen pendientes; la capacidad de backup/restore por tenant existe desde 2026-09-12 (§6.2–§6.3), su ensayo de aceptación fue cerrado por AI-SR-QA el 2026-09-12 (**GO-CON-ENMIENDAS**) y el hallazgo H-1 —grants de runtime al schema restaurado— queda documentado como paso obligatorio en §6.3.
**Cambio v1.0 → v1.1 (2026-08-02):** reencuadre por [ADR-070](../adrs/ADR-070-Diferimiento-Dominio-Productivo.md) (superado). El expediente de dominio productivo y TLS pasa de **`BLOQUEADO — STOP/NO-GO`** a **`DIFERIDO — sin trabajo en curso`**: no hay decisión detenida esperando al CTO, hay una decisión tomada de no abordarlo hasta que se cumpla el disparador de reactivación. **Ningún procedimiento cambia** — §5, §6 y §8 se conservan íntegros como insumo de la reactivación.
**Cambio v1.1 → v1.2 (2026-08-08):** el overlay productivo inyecta explícitamente las variables ya consumidas por API, worker y migrator. `api-prod` y `worker-prod` esperan tanto `migrator-prod` como el bootstrap one-shot `minio-init`; el procedimiento incorpora esa espera sin cambiar la topología Compose.
**Cambio v1.2 → v1.3 (2026-09-12):** §6.2 y §6.3 citan los comandos versionados `pnpm db:backup:tenant` / `pnpm db:restore:tenant` ([SPEC-PLAT-OPS-RESTORE-POR-TENANT-v1.0](../specs/SPEC-PLAT-OPS-RESTORE-POR-TENANT-v1.0.md), contrato congelado) y declaran el sidecar `.tenant.json` como parte del artefacto de backup por tenant. Ningún otro procedimiento cambia.
**Cambio v1.3 → v1.4 (2026-09-12):** cierra el hallazgo H-1 del ensayo de aceptación T2 (GO-CON-ENMIENDAS) del [plan de restore por tenant](../plans/2026-09-12-plat-ops-restore-por-tenant.md): §6.3 añade el paso obligatorio post-restore de re-aplicación de grants de runtime al schema restaurado y §6.2 advierte que el dump no transporta ACLs. El contrato de la herramienta ([SPEC-PLAT-OPS-RESTORE-POR-TENANT-v1.0](../specs/SPEC-PLAT-OPS-RESTORE-POR-TENANT-v1.0.md)) no cambia.
**Cambio v1.9 → v1.10 (2026-12-28):** §1.3, «Orden al actualizar un entorno en marcha», remite a `scripts/lan/desplegar-estable.mjs` y a la skill `iwana-desplegar-estable` para el entorno estable. El orden no cambia.
**Cambio v1.8 → v1.9 (2026-11-28):** §1.3 añade «Entorno estable y CI»: el entorno estable se actualiza desde un commit local con su gate local, sin esperar el CI; el push va por tren (ADR-107) y solo las excepciones síncronas de ADR-107 D3 esperan G6.5.
**Cambio v1.7 → v1.8 (2026-11-28):** §1.3, «Orden al actualizar un entorno en marcha», fija el prefijo completo del entorno (`COMPOSE_PROJECT_NAME` y `DOCKER_HOST`), añade `PROXY_NGINX_CONFIG` a las variables que se revisan y pide registrar la imagen de cada servicio. Son los huecos del despliegue de 43b034b0 en el entorno estable.
**Cambio v1.6 → v1.7 (2026-11-26):** §1.3 paso 8 añade CA-11 contra el entorno real (`ensayo-ca11.mjs --modo=remoto`).
**Cambio v1.5 → v1.6 (2026-11-24):** §1.3 añade la copia cifrada fuera del host (`scripts/lan/offsite-restic.sh`) y el portal por IP y puerto (paso 8).
**Cambio v1.4 → v1.5 (2026-11-24):** §1.3 exige Docker Engine, filtra 80/443 en `DOCKER-USER`, emite la CA con `nameConstraints`, documenta la red del build del worker y añade los timers de respaldo y monitoreo de `scripts/lan/` ([plan del entorno estable](../plans/2026-11-24-piloto-lan-a-entorno-estable.md)).

> **Cómo leer este runbook hoy.** Todos sus procedimientos son correctos y ejecutables, pero **ninguno está planificado**: el programa está en construcción modular y no va a producción ([ADR-070](../adrs/ADR-070-Diferimiento-Dominio-Productivo.md) (superado)). Lo que aquí figura como "pendiente" es **condición de un release futuro**, no trabajo atrasado. Se reactiva con el disparador de ADR-070 — en particular, y sin excepción, si se procesa PII de personas reales aunque el entorno no se llame producción.
> **R3:** R3.4
> **Referencias:** [Plan de remediación G6, R3.1–R3.5](../plans/2026-07-28-mod09-mod11-ot-instalacion-remediacion-g6.md) · [Protocolo de colaboración §2, §4 y §6](../roles/Protocolo_Colaboracion_Multiagente_v1.md) · [Stack tecnológico](../prds/Stack_Tecnologico.md) · [Migraciones DB](RUNBOOK-DB-MIGRATIONS-v1.1.md) · [Least privilege](RUNBOOK-DB-LEAST-PRIVILEGE-v1.0.md)

> **Regla de verdad:** este documento define un procedimiento reproducible. No registra como ejecutados un backup, un restore, una emisión/renovación de certificado ni un rollback mientras no exista evidencia fechada y revisable. Ver [evidencia R3.4](../informes/INFORME-PLAT-OPS-R3.4-EVIDENCIA-v1.0.md).

---

## 1. Propósito y límites

Este runbook opera el baseline Docker Compose on-premise del repositorio:

```text
PostgreSQL → pgBouncer → API → web / portal
Redis ───────────────────────────→ worker
MinIO ───────────────────────────→ API / worker
Typesense ───────────────────────→ API
Nginx-prod ── TLS ───────────────→ API / web / portal
```

Cubre:

- orden de arranque y migraciones;
- criterios de abort y stop/go;
- rollback por componente y rollback completo;
- backup y restore global y por schema tenant;
- ensayo reproducible de recuperación;
- certificados R3.5, renovación, recarga de Nginx y certificado caducado.

No cambia topología, código de aplicación, contratos ni política de seguridad. Kubernetes, service mesh, multi-cloud o una herramienta nueva quedan fuera del baseline y requieren ADR aprobado.

### 1.1 Autoridad y responsabilidades

| Responsabilidad                                          | Dueño                                              |
| -------------------------------------------------------- | -------------------------------------------------- |
| Recomendación técnica y cierre de fase                   | AI-EM-ARCH                                         |
| Go de producción / excepciones / RPO-RTO / ventana       | **CTO vía G7**                                     |
| Ejecución de Compose, migrator, Nginx, backup y rollback | AI-PLAT-OPS                                        |
| Orden y contenido de migraciones                         | AI-SR-FULL / AI-DATA-ENG cuando aplique            |
| Controles TLS, secretos y PII                            | AI-SEC-ENG define y audita; AI-PLAT-OPS implementa |
| Evidencia E2E y criterios de calidad                     | AI-SR-QA                                           |

Un release sin go de G7, sin rollback declarado o sin backup/restore verificable es **NO-GO**.

### 1.2 Condiciones pendientes de un release aún no planificado

> **Reencuadre v1.1 ([ADR-070](../adrs/ADR-070-Diferimiento-Dominio-Productivo.md) (superado)):** estos cuatro puntos se listaban como _"bloqueos conocidos"_. No bloquean nada hoy — son **condiciones de entrada de un release que no está planificado**. Permanecen visibles porque deben cumplirse antes del primer despliegue, no porque haya trabajo detenido.

Estos puntos no se resuelven en este commit y deben permanecer visibles en el registro de release:

1. `.env.production.example` contiene referencias `approval-required`; sirve para validar la forma de Compose, no para desplegar.
2. `secrets/` contiene únicamente `.gitkeep`; no hay certificado de producción disponible en el repositorio ni debe haberlo.
3. Las referencias exactas de algunas imágenes de producción y el dominio/proveedor TLS requieren aprobación o provisión externa según R3.1/R3.5.
4. No existe en esta entrega evidencia de restore global, restore tenant, rollback ensayado por componente/imagen, emisión, renovación o handshake TLS de producción. La **reversibilidad de migraciones sí está ensayada** desde 2026-08-01 en base aislada: revert de la migración public `020` (sin datos de evidencia) y revert de la tenant `099` (`ExtendEvidenceUploadIntentStatus`) con y sin el flag destructivo, ambos con re-aplicación posterior. Ver [evidencia R3.4](../informes/INFORME-PLAT-OPS-R3.4-EVIDENCIA-v1.0.md).

Mientras cualquiera de estos bloqueos afecte al entorno objetivo, el paso operativo es detenerse y escalar, no sustituirlo por un supuesto.

---

### 1.3 Piloto de consola por IP en la LAN

1. En un host Linux con **Docker Engine** y Compose, reserva una IPv4 de la LAN de administración. Docker Desktop no sirve para el entorno estable: su red virtual oculta la IP real del cliente, de modo que nginx ve un gateway, el límite de peticiones se comparte y la auditoría registra una IP falsa. Además, Docker Desktop no arranca tras reiniciar el host. Con Engine, `systemctl enable --now docker` y `restart: unless-stopped` recuperan el stack tras un reinicio. Deja libres TCP 80 y 443 en esa IP.

   Engine publica los puertos saltándose `ufw`, así que el filtro va en la cadena `DOCKER-USER`. Instala las unidades con `sudo scripts/lan/install-systemd.sh <usuario>`, revisa `/etc/iwana/lan.conf` y habilita `iwana-lan-firewall.service`, que aplica `scripts/lan/docker-user-firewall.sh`. Por decisión del CTO del 2026-11-24, la regla deja 80 y 443 abiertos a la `10.0.0.0/24` y descarta cualquier otro origen. Activa `ufw` aparte, con SSH limitado a los equipos de administración.

   Para el primer arranque con una base vacía, aplica temporalmente `docker-user-firewall.sh apply --allow <IP-del-operador>/32`. Verifica el bloqueo desde otro equipo antes de crear el primer administrador desde la consola. Usa datos de prueba y volúmenes propios.

2. Copia `.env.production.example` a `.env.pilot` (o `.env.stable` en el entorno estable), que Git ignora. Completa las credenciales, claves y referencias requeridas, y deja `S3_ACCESS_KEY_ID` distinto de `MINIO_ROOT_USER`: `minio-init` crea esa cuenta limitada al bucket ([RUNBOOK-MEDIA-MINIO](RUNBOOK-MEDIA-MINIO-v1.0.md)). Para datos de prueba puedes usar las referencias de imagen concretas de `.env.example`. Deja `SMTP_HOST` vacío mientras no haya relay. Emite `fullchain.pem` y `privkey.pem` con `scripts/lan/issue-internal-ca.sh`. La raíz lleva `nameConstraints` limitadas a la IPv4, y al nombre interno si se adopta. Su clave va cifrada y se guarda fuera del servidor. Instala solo el certificado raíz en los equipos cliente y retira de ellos cualquier raíz anterior. Conserva `COOKIE_SECURE=true`.
3. Ajusta estas variables a la IP y a la carpeta elegidas. La URL relativa de la API se incorpora al construir la imagen web y permite servirla desde la misma IP o desde un dominio. El portal empresarial y los archivos firmados quedan fuera de la prueba por IP, aunque el stack arranca sus dependencias. Usa valores de prueba para sus orígenes de build, por ejemplo `NEXT_PUBLIC_PORTAL_API_URL=/api/v1` y `S3_PUBLIC_ENDPOINT=https://archivos.iwana.test`.

   ```dotenv
   PROXY_BIND_IP=192.0.2.50
   PROXY_HTTP_PORT=80
   PROXY_HTTPS_PORT=443
   PROXY_TLS_DIR=./secrets/lan
   PROXY_CONSOLE_ALLOW=/ruta/fuera/del/repo/console-allow.conf # paso 8; sin él, la consola da 403
   NEXT_PUBLIC_WEB_API_URL=/api/v1
   CORS_ORIGIN=https://192.0.2.50,https://192.0.2.50:8443
   FRONTEND_URL=https://192.0.2.50
   PORTAL_URL=https://192.0.2.50:8443 # obligatoria; el portal se habilita en el paso 8
   ```

4. Desde la raíz del repositorio, valida y arranca con los mismos dos archivos Compose. Usa un host dedicado al piloto o comprueba que los nombres y volúmenes del perfil `production` no pertenecen a otro despliegue en ese daemon. El orden de dependencias del perfil ejecuta el bootstrap del bucket y el migrador antes de arrancar la API.

   ```bash
   docker compose -f docker-compose.yml -f docker-compose.prod.yml \
     --profile production --env-file .env.pilot config --quiet
   docker compose -f docker-compose.yml -f docker-compose.prod.yml \
     --profile production --env-file .env.pilot up -d --build --wait
   ```

   El build necesita salida a `registry.npmjs.org`, `cdn.playwright.dev` y los repositorios de Debian, con DNS estable durante todo el `--build`: el worker descarga ~110 MiB de Chromium y las librerías del sistema por `apt`. Un `EAI_AGAIN` en el log es un fallo de DNS del daemon, no del Dockerfile; se repite el build. Verificado el 2026-11-24: `apps/worker/Dockerfile` construye la imagen y lanza Chromium sin ningún archivo fuera del repo.

   **Base vacía: permisos tras la primera migración.** El migrador crea las tablas, pero no concede los permisos de mínimo privilegio. Sin ellos la API cae en bucle con `permission denied for table tenants`. Tras el primer `up`, aplica SEC-04 contra el contenedor de producción, con las variables `DB_*` del `.env` del entorno, y reinicia la API:

   ```bash
   POSTGRES_CONTAINER=iwana_postgres_prod pnpm db:apply-least-privilege
   docker restart iwana_api_prod
   ```

   El script lee `.env` y `.env.local` del repo para las variables que falten, así que todas las `DB_*` deben venir del entorno. Verificado el 2026-11-24 sobre Docker Engine 29.10: tras este paso los 11 servicios quedaron sanos.

   **Base vacía: primer administrador de plataforma** ([ADR-116](../adrs/ADR-116-Alta-del-Primer-Administrador-de-Plataforma.md)). Con el 443 todavía limitado al operador, crea la carpeta de salida (si no existe, Docker la crearía como root y el alta fallaría) y ejecuta el servicio de un solo uso con tu uid:

   ```bash
   install -d -m 700 secrets/bootstrap
   docker compose -f docker-compose.yml -f docker-compose.prod.yml --profile production --profile bootstrap \
     --env-file <env> run --rm --user "$(id -u):$(id -g)" platform-admin-bootstrap --email=<correo>
   ```

   La contraseña queda solo en `secrets/bootstrap/platform-admin.txt` (0600). El correo queda en el historial del shell; es aceptado, pero no pongas ahí nada más. En el primer ingreso la consola exige cambiar la contraseña. El siguiente ingreso exige enrolar el autenticador; solo después se habilita la consola. Borra el archivo entonces. Si ya existe un administrador, el servicio no hace nada.

   Si el alta termina en error, revisa la tabla `platform_users`. Puede que la caída de la conexión ocurriera durante la confirmación: entonces la cuenta quedó creada sin credencial conocida y un reintento la omitirá. En ese caso, borra esa cuenta con auditoría, por SQL con el rol bootstrap y anotando el motivo, y repite el alta.

5. Desde el equipo cliente, abre `http://<IP-LAN>`. Comprueba que redirige a `https://<IP-LAN>`, que el navegador acepta el certificado y que `https://<IP-LAN>/api/v1/health` responde por la misma IP. Entra en la consola, completa el MFA cuando corresponda y recarga para verificar la sesión. En los logs de `iwana_nginx_prod` debe figurar la IP del equipo cliente, no la de un gateway `172.x`.
6. Habilita `iwana-backup-db.timer` (dump global cada hora, retención de 48 dumps o 14 días), `iwana-backup-media.timer` (espejo diario del bucket) e `iwana-healthwatch.timer`. Este último vigila cada 5 minutos la salud de la API, los contenedores `unhealthy`, el disco por encima del 80 % y el certificado a menos de 30 días; sus fallos salen con prioridad `err` en el journal. Los respaldos caen en `/var/backups/iwana`. Mientras `IWANA_OFFSITE_CMD` no apunte a un destino cifrado fuera del host, el respaldo no cubre la pérdida del servidor. Ensaya el restore según §6.3 antes de contarlo como respaldo.
7. Configura la copia fuera del host hacia un Linux en otra sede, alcanzable por SSH (VPN entre sedes; no publiques SSH en Internet). En el servidor: `restic`, una clave `ssh-keygen -t ed25519` dedicada y sin frase en `~/.config/iwana-stable/offsite_ed25519`, y `offsite.pass` (0600) con una contraseña larga. **Guarda fuera del servidor copias de `offsite.pass` y `stable.env`**: sin ellas la copia no se abre o sus datos cifrados no se leen. En el destino: `rclone`, `openssh-server`, un usuario `iwana-backup` sin contraseña ni sudo, una carpeta `/srv/iwana-restic` suya (0700) y, en su `~/.ssh/authorized_keys`, una sola línea:

   `restrict,command="rclone serve restic --stdio --append-only /srv/iwana-restic" ssh-ed25519 <clave pública>`

   Comprueba la huella del destino en su propia consola antes de guardarla en `offsite_known_hosts`. Completa las cinco variables en `/etc/iwana/lan.conf`, ejecuta `offsite-restic.sh init`, lanza `iwana-backup-db.service` y revisa `offsite-restic.sh snapshots`. La retención se aplica solo desde el destino, con `restic forget --keep-within … --prune` y la contraseña tecleada; el servidor no puede borrar copias. Cierra con un restore desde el destino. Un fallo de la copia deja la unidad en `failed`.

8. Portal por IP, solo para pruebas en la LAN con aprobación del CTO (sin DNS). Genera la configuración con `scripts/lan/render-nginx-ip-ports.sh > <ruta>` y repite el paso cada vez que cambie `nginx.prod.conf`. En el `.env`: `PROXY_NGINX_CONFIG=<ruta>`, `S3_PUBLIC_ENDPOINT=https://<IP>:9443`, `PORTAL_URL=https://<IP>:8443` y `CORS_ORIGIN=https://<IP>,https://<IP>:8443`. Reconstruye el portal (su CSP fija el origen de archivos). En `lan.conf`: `IWANA_LAN_PORTS="80 443 8443 9443"`. Desde entonces **todo** `docker compose` de este entorno añade `-f docker-compose.lan-ports.yml`; sin él, el proxy se recrea sin 8443 ni 9443. Consola y portal comparten host: las cookies tienen nombres distintos, pero no hay aislamiento por dominio. No vale para producción. El respaldo de archivos no necesita el tercer archivo.

   **Consola (spec 2026-11-25 §5).** Copia `nginx/console-allow.conf` fuera del repositorio, añade antes de `deny all` los rangos de la VPN, o en la LAN los de los administradores, e indícalo en `PROXY_CONSOLE_ALLOW`. Sin ese archivo nadie entra a la consola. **Nunca permitas la pasarela ni rangos de Docker** (172.16.0.0/12): abriría la consola a todos. Apunta `IWANA_HEALTH_URL` al portal (en la LAN, `https://<IP>:8443/api/v1/health`). Comprueba en el log de nginx que `$remote_addr` es la IP del cliente y no la pasarela. Regenera la configuración por IP.

   **CA-11 en el entorno.** Tras cada actualización, desde el propio servidor: `node scripts/ca11/ensayo-ca11.mjs --modo=remoto --objetivo=<IP> --env-file=<env> --informe=<ruta.md>` (mismo prefijo de variables que el `docker compose` del entorno). El servidor hace de cliente no autorizado (su IP no debe figurar en la lista) y `127.0.0.1` dentro de nginx, de autorizado; usa una cuenta `IWANA_SUPPORT` sintética con MFA que borra al terminar. No construye ni recrea servicios. Sale con 0 solo si todos los casos dan lo esperado. No sustituye la prueba desde otro equipo de la LAN y desde fuera de ella.

   **Orden al actualizar un entorno en marcha.** En el entorno estable lo ejecuta `scripts/lan/desplegar-estable.mjs`, guiado por la skill `iwana-desplegar-estable`; lo que sigue es la norma que aplica y el procedimiento manual cuando nginx o un servicio de datos cambian. nginx antes que la API. El nginx anterior reenvía la cabecera `X-Iwana-Surface` que mande el cliente: con la API nueva detrás, el control sería falsificable y los administradores quedarían fuera. Siempre con `--no-deps`, porque `nginx-prod` depende de las aplicaciones y las recrearía antes. Los comandos llevan el mismo prefijo `docker compose` del entorno, lanzado desde la copia limpia del paso 2:

   ```bash
   export DOCKER_HOST=unix:///var/run/docker.sock COMPOSE_PROJECT_NAME=iwana-stable IMAGE_TAG=<SHA>
   DC="docker compose -f docker-compose.yml -f docker-compose.prod.yml \
       -f docker-compose.lan-ports.yml --profile production --env-file <env>"
   ```

   `COMPOSE_PROJECT_NAME` vive en `/etc/iwana/lan.conf`, no en el `.env`. Sin él, Compose toma el nombre de la carpeta del clon: `up` choca con los contenedores `iwana_*_prod` y `run` arranca en otra red, sin acceso a PostgreSQL. `DOCKER_HOST` fija el Engine del sistema para los scripts de Node del repositorio que se lancen a mano (`scripts/db/backup.mjs`, `ensayo-ca11.mjs`): cargan el `.env` del checkout y heredan su `DOCKER_CONTEXT`, que en un equipo de desarrollo apunta a Docker Desktop. Los temporizadores no lo necesitan porque `lan.conf` ya lo fija.

   **Antes de empezar: variables, antes de actualizar el checkout.** Guarda una copia protegida del `.env` y edítalo; desde ahí no ejecutes `up` con el checkout anterior, porque recrearía contenedores con los valores nuevos. Revisa: `PROXY_NGINX_CONFIG` (si falta, nginx se recrea con `nginx/nginx.prod.conf` del clon, sin 8443 ni 9443), `PROXY_CONSOLE_ALLOW`, `PROXY_BIND_IP`, `FRONTEND_URL` (consola), `PORTAL_URL` (portal, distinta) y `CORS_ORIGIN` con los orígenes https exactos de ambas (con puerto si no es 443). Sin `PORTAL_URL`, el Compose nuevo rechaza **cualquier** orden sobre ese entorno: arrancar, `stop`, revertir y también la copia de archivos (`backup.sh media`, que corre por temporizador). El Compose anterior ignora las variables que no conoce.
   1. **Acta y respaldo.** Registra la imagen en marcha de cada servicio (`docker inspect <contenedor> --format '{{.Config.Image}}'`; pueden diferir del `IMAGE_TAG` del `.env`), el SHA nuevo, la configuración no secreta y las migraciones aplicadas. Congela las escrituras (§3 paso 0) hasta cerrar la ventana: lo escrito después del backup se pierde si hay que restaurar. Toma el backup de §6 y comprueba su checksum.
   2. **Imágenes.** Construye desde una copia limpia del SHA (`git clone` y `git checkout <SHA>`, sin cambios locales) con `IMAGE_TAG=<SHA>`: un tag por release, nunca reutilizado. Conserva las imágenes del anterior.
   3. **Regenera o copia la configuración de nginx** con el checkout nuevo y conserva la anterior.
   4. **Preflight del esquema, con la imagen nueva y antes de recrear nada.** Con `IMAGE_TAG=<SHA>`, comprueba que existe (`docker image inspect <IMAGE_REPOSITORY>/api:<SHA>`): si falta, Compose la construiría desde el checkout. Después, `run --rm --no-deps -T api-prod node dist/cli/check-config.js; echo "código=$?"`. Nombra las claves inválidas sin mostrar valores y no abre conexiones. Solo con código 0 se sigue.
   5. **Preflight de nginx antes de recrear**, sin tocar el proxy en marcha: `run --rm --no-deps -T nginx-prod nginx -t` y `run --rm --no-deps -T nginx-prod nginx -T`. Este último debe mostrar `X-Iwana-Surface console` y `portal`, `X-Iwana-Origin`, y la lista seguida de `deny all`. Si falla, detente: nada cambió.
   6. **nginx.** `up -d --no-deps --force-recreate nginx-prod` (una recarga no basta: falta el montaje nuevo) y `exec -T nginx-prod nginx -t`.
   7. **Migrador.** `run --rm --no-deps -T migrator-prod; echo "código=$?"`. Solo con código 0, y con las migraciones verificadas en `public` y en cada empresa, se sigue.
   8. **API.** `up -d --no-deps api-prod`, hasta `healthy`.
   9. **Worker.** `up -d --no-deps worker-prod`.
   10. **Web y portal.** `up -d --no-deps web-prod portal-prod`.

   **Entorno estable y CI.** Este entorno usa datos de prueba y no espera el CI para actualizarse. El cambio llega con su gate local en serie (lint, typecheck y pruebas de los paquetes tocados, sin caché de Turbo) y un commit local en `main`; las imágenes se construyen desde un clon limpio **del repositorio local** en ese SHA (paso 2). El push sale por tren según [ADR-107](../adrs/ADR-107-Publicacion-por-Lotes-y-G6.5-Asincrono.md) D2 y el CI corre después, sin bloquear. Si el CI de ese tren sale rojo, rige ADR-107 D5: se congelan los trenes, se corrige y, si el fallo afecta lo desplegado, se revierte a la imagen anterior anotada en el acta. Esperan G6.5 antes de desplegar solo las excepciones síncronas de ADR-107 D3: cambios de CI, infraestructura o `docker-compose*`, migraciones con NOT NULL, CHECK o FK, y correcciones de un rojo en `main`. Producción no cambia: exige G7.

   **Reversión:** web y portal, worker, API y nginx al final; con `--no-deps` y el `IMAGE_TAG` anterior. **No reviertas nginx con la API nueva activa.** Las migraciones no se revierten.

   **API anterior con el esquema nuevo: sin verificar.** Las migraciones `public/038` y `tenant/218` y `219` solo añaden columnas que admiten nulo o tienen valor por defecto, pero no se ha probado la imagen anterior contra ese esquema, ni se han revisado las demás migraciones que separen ambas versiones. Además, la API anterior no aplica el código de un solo uso, el freno del segundo factor, la duración absoluta de la sesión ni la restricción de la consola. Ensáyalo antes de contar con esta reversión; si no, usa el restore de §6.

**Paso posterior a VPS.** Usa los mismos archivos Compose con `.env.production`. Fija en `PROXY_BIND_IP` la IPv4 de entrada del VPS: es obligatoria, y no publiques IPv6. Apunta los dominios aprobados al VPS. Si la base está vacía, restringe el 443 al equipo del operador hasta crear y verificar la cuenta inicial. Prepara el puerto 80 y el webroot de HTTP-01 según §8.2 y [ADR-095](../adrs/ADR-095-Topologia-Productiva-Dominio-TLS-Hosting.md). La configuración base de Nginx redirige el 80 a HTTPS.

Crea una copia local de `nginx/nginx.prod.conf` fuera del repositorio. En esa copia, sustituye los nombres marcadores por los de la consola, del portal y de archivos cuando estén aprobados. Configura `PROXY_NGINX_CONFIG` con la ruta a la copia, monta el certificado que cubra los nombres publicados con `PROXY_TLS_DIR` y actualiza `CORS_ORIGIN`, `FRONTEND_URL`, `PORTAL_URL` y `S3_PUBLIC_ENDPOINT`. El certificado debe cubrir `consola.`, `portal.` y `archivos.` (una `--domain` por nombre en §8.2). Si cambias las variables de build del navegador, reconstruye las imágenes afectadas según §5.2.

## 2. Registro de release y prerrequisitos

Crear el registro de la ventana **fuera del repositorio** y sin secretos. Como mínimo debe contener:

- `release_id`, commit SHA y tag de cada imagen, preferiblemente digest;
- versión de migraciones públicas y lista de schemas tenant activos;
- entorno, operador, ventana UTC y go de G7;
- imagen anterior por componente y punto exacto de rollback;
- ubicación externa cifrada de los backups y sus checksums;
- evidencia de restore vigente: global y, si el release afecta tenants, al menos un restore tenant representativo;
- certificado activo, emisor, dominio, fecha de expiración y método de renovación;
- criterio de abort acordado. No inventar un umbral de lag: R3.3 indica “sin umbral aprobado” hasta medirlo y obtener aprobación del CTO.

### 2.1 Preflight seguro

Ejecutar con el archivo de entorno real, local y no versionado. `config` debe usar `--quiet` para no imprimir secretos:

```bash
docker compose --profile production --env-file .env.production \
  -f docker-compose.yml -f docker-compose.prod.yml config --quiet
```

Comprobar además:

```bash
docker compose --profile production --env-file .env.production \
  -f docker-compose.yml -f docker-compose.prod.yml ps

git rev-parse HEAD
```

El segundo comando solo registra el SHA en el acta; no registrar el contenido de `.env.production`, tokens, claves, connection strings ni dumps.

### 2.2 Condiciones de entrada

- El commit y las imágenes fueron construidos y verificados por CI; no usar tags flotantes.
- `config --quiet` termina con código `0`.
- Todos los secretos son inyectados por el mecanismo operativo aprobado; no están en imágenes, Compose, workflows ni logs.
- El dominio productivo y el certificado de CA reconocida están definidos/provisionados para R3.5. El autofirmado de `scripts/generate-certs.ps1` solo es válido para desarrollo o staging cerrado.
- `CORS_ORIGIN` (orígenes exactos), `FRONTEND_URL` y `PORTAL_URL` están definidas en `.env.production` con el FQDN aprobado. Con `NODE_ENV=production` la API las exige y rechaza cualquier valor `localhost`/`127.0.0.1`: **`api-prod` no arranca sin ellas**, por diseño (riesgos 1 y 2 de [ADR-070](../adrs/ADR-070-Diferimiento-Dominio-Productivo.md) (superado)). El fallo es explícito en el log de arranque, no silencioso.
- Las variables requeridas están completas en el mecanismo de inyección aprobado: `DB_BOOTSTRAP_*`/`DB_APP_*`/`DB_MIGRATOR_*`, `MINIO_ROOT_*`, `S3_*`, `TYPESENSE_*`, `JWT_*`, `PII_HASH_KEY`, `MFA_ENCRYPTION_KEY`, `EXECUTION_ORDER_IDEMPOTENCY_SECRET`, `TASK_IDEMPOTENCY_SECRET` y, si se entrega correo real, `SMTP_*`. Durante una rotación de cifrado, incluir temporalmente `MFA_ENCRYPTION_KEY_PREVIOUS`; retirarla al verificar el recifrado. Nunca registrar sus valores.
- Existe un backup previo con checksum y restore verificado. Si no existe la evidencia, declarar **NO-GO**.
- El rollback es compatible con el estado de datos. Una migración irreversible o no probada impide avanzar.
- El responsable de datos confirma el alcance de tenants activos y el plan de restore.
- La ventana de mantenimiento, RPO/RTO y excepciones tienen decisión del CTO; este runbook solo propone el procedimiento.

---

## 3. Orden de arranque de un release

Ejecutar los pasos en orden. No arrancar API, web, portal ni worker antes de terminar las migraciones aprobadas.

### Paso 0 — Congelar y tomar el punto de rollback

1. Anunciar inicio de ventana y activar mantenimiento o detener el tráfico de escritura según el plan aprobado.
2. Registrar commit SHA, imágenes anterior/nueva y configuración no secreta.
3. Confirmar backup global y backups tenant requeridos; verificar que los restores correspondientes ya fueron ensayados.
4. Confirmar que el rollback no depende de una migración `down()` no revisada.

### Paso 1 — Arrancar dependencias de datos

```bash
docker compose --profile production --env-file .env.production \
  -f docker-compose.yml -f docker-compose.prod.yml up -d postgres redis minio typesense
```

Esperar los healthchecks de PostgreSQL, Redis, MinIO y Typesense. Después arrancar pgBouncer:

```bash
docker compose --profile production --env-file .env.production \
  -f docker-compose.yml -f docker-compose.prod.yml up -d pgbouncer
```

No cambiar el supuesto de tenancy: pgBouncer usa `POOL_MODE=transaction` y no conserva `search_path`; cada transacción debe aplicar `SET LOCAL search_path` mediante el código aprobado.

### Paso 1.1 — Inicializar el bucket de MinIO

Ejecutar el servicio one-shot y esperar su código de salida antes de migraciones o aplicaciones:

```bash
docker compose --profile production --env-file .env.production \
  -f docker-compose.yml -f docker-compose.prod.yml up --abort-on-container-exit \
  --exit-code-from minio-init minio-init
```

Un resultado distinto de `0` es **NO-GO**. `minio-init` crea el bucket configurado y lo deja privado; no sustituirlo por creación manual ni continuar porque MinIO esté solamente `healthy`.

### Paso 2 — Ejecutar migraciones, primero públicas y luego tenant

El migrator debe usar `DB_MIGRATOR_USER`/`DB_MIGRATOR_PASSWORD`, nunca la identidad de runtime de la API. El artefacto de migración debe:

1. aplicar migraciones públicas en orden;
2. enumerar los tenants activos desde `public.tenants`;
3. aplicar las migraciones tenant en el runner explícito y en orden;
4. propagar cualquier código de salida distinto de cero;
5. aplicar/verificar least privilege cuando corresponda.

En el perfil de producción, usar el servicio `migrator-prod` únicamente cuando su imagen y entrypoint hayan pasado el gate R3.1:

```bash
docker compose --profile production --env-file .env.production \
  -f docker-compose.yml -f docker-compose.prod.yml up --abort-on-container-exit \
  --exit-code-from migrator-prod migrator-prod
```

Un código de salida distinto de cero, una migración parcial o un tenant fallido detienen el release. No aceptar un log de “migraciones completas” si el proceso no propagó el código de salida real.

La ruta canónica de diagnóstico de migraciones está en [RUNBOOK-DB-MIGRATIONS-v1.1.md](RUNBOOK-DB-MIGRATIONS-v1.1.md): `pnpm db:migrate:all` compila `@iwana/db`, ejecuta public y tenant, y deja trazabilidad del runner. Ejecutarla en producción solo si la imagen/ventana aprobada lo contempla; no mezclar dos actores DDL concurrentes.

Verificar como mínimo:

```sql
SELECT id, slug, schema_name, status
FROM public.tenants
ORDER BY created_at ASC;

SELECT *
FROM public.typeorm_migrations
ORDER BY id DESC;
```

### Paso 3 — Arrancar aplicaciones

Este orden vale solo para la instalación inicial. Con el entorno en marcha, sigue «Orden al actualizar un entorno en marcha» de §1.3.

```bash
docker compose --profile production --env-file .env.production \
  -f docker-compose.yml -f docker-compose.prod.yml up -d api-prod web-prod portal-prod worker-prod
```

Esperar `api-prod` healthy antes de publicar Nginx. Validar el endpoint sin mostrar headers ni tokens:

```bash
docker compose --profile production --env-file .env.production \
  -f docker-compose.yml -f docker-compose.prod.yml exec -T api-prod \
  wget -qO- http://127.0.0.1:3000/api/v1/health
```

### Paso 4 — Arrancar o recargar Nginx

```bash
docker compose --profile production --env-file .env.production \
  -f docker-compose.yml -f docker-compose.prod.yml up -d nginx-prod

docker compose --profile production --env-file .env.production \
  -f docker-compose.yml -f docker-compose.prod.yml exec -T nginx-prod nginx -t
```

Validar externamente el dominio del portal; la consola responde 403 fuera de su lista y se prueba desde la VPN:

```bash
curl --fail --silent --show-error https://portal.<dominio>/health
curl --fail --silent --show-error https://portal.<dominio>/api/v1/health
```

### Paso 5 — Smoke y cierre de ventana

- API: health `200` y smoke funcional aprobado por QA.
- Web y portal: carga por HTTPS, sin acceso directo en claro que evite el ingress.
- Worker: proceso activo y sin errores de arranque; no borrar colas para “limpiar” el resultado.
- PostgreSQL/Redis/MinIO/Typesense/pgBouncer: healthchecks verdes.
- Nginx: `nginx -t` y handshake con cadena válida.
- Registrar hora, resultado y responsable de cada check.
- Retirar mantenimiento solo con recomendación de EM-ARCH y go de G7 confirmado.

---

## 4. Criterios de abort

Abortar antes de publicar tráfico nuevo si ocurre cualquiera de estos eventos:

| Señal                                                                            | Acción inmediata                                                                                                                          |
| -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `config --quiet` falla o falta una variable obligatoria                          | No arrancar; corregir el secret store/configuración y repetir preflight.                                                                  |
| Imagen sin digest/tag aprobado o pull/build distinto al registro                 | Detener; resolver aprobación de release.                                                                                                  |
| Backup ausente, checksum inválido o restore previo no verificable                | **NO-GO**; no hacer una copia “a posteriori” y llamarla evidencia.                                                                        |
| PostgreSQL, Redis, MinIO, Typesense o pgBouncer no saludables                    | Mantener tráfico en mantenimiento; diagnosticar dependencia.                                                                              |
| Migrator retorna código distinto de cero, hay tenant parcial o migración ambigua | Detener; conservar logs sanitizados y decidir rollback/restauración con DATA-ENG/CTO.                                                     |
| API no responde `/api/v1/health` o web/portal no arranca                         | No publicar Nginx; volver a imagen anterior según §5.                                                                                     |
| `nginx -t` falla, cadena TLS inválida o certificado expirado                     | No recargar; mantener el certificado anterior válido o declarar NO-GO. Nunca sustituir por autofirmado en producción.                     |
| Error funcional crítico, pérdida de aislamiento tenant o logs con secretos/PII   | Abort inmediato y escalar a EM-ARCH/SEC-ENG.                                                                                              |
| Lag, DLQ o discrepancia sin umbral aprobado                                      | Registrar la medición; no inventar un criterio numérico de abort. Si el comportamiento es claramente anómalo, abortar por decisión de G7. |

Abortar no significa ejecutar automáticamente un `down()` de migración. Primero se identifica el punto de fallo y se elige rollback de imagen, reversión revisada o restore.

---

## 5. Rollback por componente

Usar siempre los tags/digests **anteriores** registrados en el acta. No usar `latest` ni editar el `.env.production` sin dejar una nueva copia del registro no secreta.

### 5.1 Nginx / configuración TLS

1. **No reviertas nginx a una configuración sin `X-Iwana-Surface` y `X-Iwana-Origin` con la API nueva activa:** la cabecera pasaría a ser del cliente. Revierte antes la API (§1.3).
   Tampoco recargues una configuración que no pasa `nginx -t`.
2. Restaurar el archivo de configuración y/o el par de certificado anterior desde el almacenamiento externo autorizado.
3. Validar y recargar:

   ```bash
   docker compose --profile production --env-file .env.production \
     -f docker-compose.yml -f docker-compose.prod.yml exec -T nginx-prod nginx -t
   docker compose --profile production --env-file .env.production \
     -f docker-compose.yml -f docker-compose.prod.yml exec -T nginx-prod nginx -s reload
   ```

4. Confirmar `/health` y el handshake TLS. Si no existe certificado válido anterior, dejar producción en NO-GO; no degradar a HTTP ni a autofirmado.

### 5.2 Web y portal

1. Mantener API y datos si son compatibles.
2. Poner en `IMAGE_TAG` el tag del release anterior registrado en el acta. El tag es común a API, worker, web, portal y migrador: recrea solo lo afectado con `--no-deps` y anota qué quedó en cada versión.
3. Recrear solo el componente afectado:

   ```bash
   docker compose --profile production --env-file .env.production \
     -f docker-compose.yml -f docker-compose.prod.yml up -d --no-deps web-prod portal-prod
   ```

4. Verificar carga por Nginx y smoke de QA. No borrar volúmenes.

> **Interacción entre las variables de URL del API por aplicación y el rollback por digest** (riesgo 3 de [ADR-070](../adrs/ADR-070-Diferimiento-Dominio-Productivo.md) (superado)).
>
> `NEXT_PUBLIC_WEB_API_URL` y `NEXT_PUBLIC_PORTAL_API_URL` **no son variables de runtime de web/portal**: cada una se bakea en el bundle de su aplicación en tiempo de build (`ARG NEXT_PUBLIC_WEB_API_URL` en `apps/web/Dockerfile` y `ARG NEXT_PUBLIC_PORTAL_API_URL` en `apps/portal/Dockerfile`, alimentados por `build.args` en `docker-compose.prod.yml`). El contenedor solo recibe `NODE_ENV` en `environment`. Consecuencias operativas al ejecutar este paso:
>
> 1. **Cada digest de `web-prod`/`portal-prod` lleva grabado el dominio con el que se construyó.** Volver a un digest anterior devuelve también su variable de API anterior. Un rollback de imagen es, a la vez, un rollback de dominio de API para el navegador. Con C-4 (ADR-081) cada aplicación tiene la suya, así que el rollback debe evaluar las dos por separado.
> 2. **Cambiar el dominio no es un reinicio, es un rebuild.** Editar `NEXT_PUBLIC_WEB_API_URL`/`NEXT_PUBLIC_PORTAL_API_URL` en `.env.production` y hacer `up -d` no cambia el bundle servido: hay que reconstruir ambas imágenes, lo que produce digests nuevos y obliga a registrarlos en el acta como punto de rollback nuevo.
> 3. **Regla de emparejamiento:** si el rollback cruza un cambio de dominio, el digest anterior de `web-prod`/`portal-prod` apunta al dominio anterior. Restaurar solo las imágenes deja el frontend llamando a un host que ya no atiende. En ese caso el rollback debe incluir la configuración de Nginx y el `CORS_ORIGIN` de `api-prod` correspondientes a ese mismo dominio, o no ejecutarse.
> 4. **Verificación obligatoria del paso 4:** además del smoke, confirmar en el navegador que las llamadas XHR salen al dominio esperado. Un bundle con el dominio equivocado arranca, pasa el healthcheck HTTP y falla solo en el primer request autenticado.
>
> Este runbook **documenta** la interacción; no la rediseña. Mover las variables de URL del API por aplicación a runtime sería un cambio de arquitectura del frontend y exige ADR propio.

### 5.3 API

1. Detener el despliegue nuevo y conservar sus logs sanitizados.
2. Volver al `IMAGE_TAG` anterior solo si el esquema actual es compatible con ese binario.
3. Recrear API, sin tocar nginx (ver la reversión de §1.3), y esperar el healthcheck:

   ```bash
   docker compose --profile production --env-file .env.production \
     -f docker-compose.yml -f docker-compose.prod.yml up -d --no-deps api-prod
   ```

4. Si la migración cambió el contrato o eliminó datos, no forzar una imagen anterior: usar restore global o tenant según §6 con autorización CTO.

### 5.4 Worker

1. Detener el worker nuevo sin borrar Redis ni sus colas:

   ```bash
   docker compose --profile production --env-file .env.production \
     -f docker-compose.yml -f docker-compose.prod.yml stop worker-prod
   ```

2. Arrancar el `IMAGE_TAG` anterior y verificar que los jobs pendientes sean compatibles.
3. Si el payload o el contrato cambió, mantener el worker detenido y escalar a SR-FULL/EM-ARCH; no consumir jobs con un binario incompatible.

### 5.5 Migrator y base de datos

- Si el migrator falla antes de aplicar cambios, detenerlo, revisar la causa y corregir el artefacto.
- Si una migración pública transaccional falló, revertir solo la última migración mediante el comando revisado y aprobado:

  ```bash
  pnpm --filter @iwana/db migration:revert   # revierte UNA migración public (la última del registro)
  pnpm --filter @iwana/db migration:run      # re-aplica
  ```

  Antes de revertir conviene inspeccionar el plan con `pnpm --filter @iwana/db migration:show`. La ruta canónica de diagnóstico completa está en [RUNBOOK-DB-MIGRATIONS-v1.1.md](RUNBOOK-DB-MIGRATIONS-v1.1.md).

- Para tenant, operar únicamente sobre el schema afectado y solo si existe un `down()` revisado y una evidencia de ensayo. El revert tenant es **asimétrico por diseño**: nunca itera tenants; el schema es un argumento obligatorio:

  ```bash
  pnpm --filter @iwana/db migration:tenant:revert --schema=<tenant_schema> --dry-run   # plan sin tocar nada
  pnpm --filter @iwana/db migration:tenant:revert --schema=<tenant_schema> --yes      # revierte UNA migración
  ```

  > **Nota de invocación (2026-08-01).** La ayuda del CLI documenta el separador `pnpm ... migration:tenant:revert -- --schema=...`, pero en pnpm 10 / Windows el `--` no es consumido por pnpm y `parseArgs` del CLI lo rechaza. La forma operativa verificada es **sin** el separador (`--schema=...` directo). Mantener esta nota hasta alinear la ayuda del CLI.

  Algunos `down()` de tenant exigen declarar intención destructiva con `IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN=true` cuando el schema contiene filas de negocio (p. ej. `095`, `099`, `000`). El flag se exporta **acotado a la sesión** que ejecuta el revert; el CLI no lo fija y no ofrece opción para hacerlo. Sin el flag, el `down()` aborta sin tocar nada; con el flag, elimina únicamente filas transitorias (`PENDING`/`FAILED` con `media_asset_id IS NULL` en el caso de `099`) y cualquier fila que sobreviva y viole el CHECK previo aborta la transacción completa — el revert nunca deja el schema a medias.

- Si hay DDL no reversible, datos transformados o múltiples tenants afectados, usar restore desde el backup verificado. No declarar éxito por que la API arranque: comprobar migraciones, tenants y smoke.

### 5.6 PostgreSQL, Redis, MinIO y Typesense

- No cambiar una imagen de almacenamiento sin compatibilidad explícita con el volumen existente.
- PostgreSQL: restore según §6; respetar el rol migrator y el aislamiento por schema.
- Redis: conservar colas y estado; restaurar solo si el plan aprobado cubre pérdida de estado y hay backup verificable.
- MinIO: restaurar objetos desde el backup S3/MinIO aprobado y validar referencias de `media_assets`; seguir [RUNBOOK-MEDIA-MINIO-v1.0.md](RUNBOOK-MEDIA-MINIO-v1.0.md).
- Typesense: reconstruir/reindexar solo con procedimiento del servicio aprobado; no confundir un índice reconstruible con un backup de PostgreSQL.

### 5.7 Rollback completo

1. Activar mantenimiento y detener escrituras/consumidores.
2. Conservar evidencia y registrar el motivo de abort.
3. Detener Nginx, web, portal, worker y API; dejar las dependencias de datos aisladas.
4. Restaurar el `IMAGE_TAG` anterior.
5. Revertir migración solo si está revisada y es reversible; de lo contrario, restore global o tenant.
6. Arrancar dependencias → migrator aprobado/validación → API → web/portal/worker → Nginx.
7. Repetir healthchecks, smoke, aislamiento tenant y handshake TLS.
8. Mantener la ventana abierta hasta que CTO/G7 decida cierre. Emitir informe de ejecución separado con rollback sí/no y evidencias.

---

## 6. Backup y restore PostgreSQL

Los backups contienen datos potencialmente personales y se tratan como PII bajo la gobernanza del proyecto. Guardarlos cifrados, con acceso mínimo, retención aprobada y fuera del repositorio. Nunca poner passwords, dumps o rutas con PII en logs o commits.

### 6.1 Backup global

Usar `pg_dump` desde un host/contenedor de operaciones aprobado. La contraseña debe llegar por `.pgpass` o secret store fuera del repo; no usarla como argumento ni imprimirla.

```bash
pg_dump \
  --host "$DB_HOST" --port "$DB_PORT" \
  --username "$DB_BOOTSTRAP_USER" --dbname "$DB_NAME" \
  --format=custom --no-owner --no-privileges \
  --file="/secure-backups/<release-id>/postgres-global-<utc>.dump"

sha256sum "/secure-backups/<release-id>/postgres-global-<utc>.dump" \
  > "/secure-backups/<release-id>/postgres-global-<utc>.sha256"
```

El backup global debe abarcar `public` y los schemas tenant. Verificar al menos:

```bash
pg_restore --list \
  "/secure-backups/<release-id>/postgres-global-<utc>.dump" \
  > "/secure-backups/<release-id>/postgres-global-<utc>.toc"
```

La existencia del dump, su checksum y `pg_restore --list` **no equivalen** a un restore probado. El estado solo es “verificado” después de restaurar en una base aislada y ejecutar las comprobaciones de §6.3.

### 6.2 Backup por tenant

Ruta canónica: el comando versionado `pnpm db:backup:tenant --tenant <uuid|slug>` ([SPEC-PLAT-OPS-RESTORE-POR-TENANT-v1.0](../specs/SPEC-PLAT-OPS-RESTORE-POR-TENANT-v1.0.md) §3.1). El comando resuelve el schema consultando `public.tenants` por uuid o slug — **nunca** lo deriva del argumento ni concatena input sin validar — y lo valida contra `^tenant_[a-z][a-z0-9_]{0,54}$` reutilizando el validador de `@iwana/db` (requiere `pnpm --filter @iwana/db build` previo). Ante tenant inexistente, identificador ambiguo o schema que no valida, aborta sin generar artefactos. No filtra por estado del tenant: un tenant suspendido o marcado para eliminación también se puede respaldar (el sidecar conserva su `status`).

Genera dos artefactos correlacionados en `BACKUP_DIR` (default `<repo>/.backups`, ignorado por git):

- `<schema_name>-<utc>.dump` — `pg_dump --schema=<resuelto> --format=custom --no-owner --no-privileges`;
- `<schema_name>-<utc>.tenant.json` — **sidecar** con la fila de `public.tenants` del tenant.

El dump se genera con `--no-owner --no-privileges`: no transporta ACLs de runtime. Tras un restore en la base destino hay que re-aplicarlas antes de declararlo operativo — ver el paso post-restore de §6.3.

**El sidecar es parte del artefacto.** Un backup tenant no contiene por sí solo la fila de `public.tenants`, ni garantiza objetos globales requeridos por la aplicación: sin el sidecar, el dump restaurado queda como schema huérfano, la aplicación no puede resolver el tenant y el `TenantMiddleware` lo rechaza. `db:restore:tenant` rechaza un dump sin sidecar; `pg_dump` en `0` no convierte el backup en completo si el sidecar no se escribió. Conservar dump + sidecar juntos, con su checksum. Recuperar un tenant completo requiere, además, el backup global compatible.

Equivalente manual (solo como referencia de lo que ejecuta el comando; el sidecar debe generarse a partir de la misma fila):

```sql
SELECT id, slug, schema_name, status
FROM public.tenants
WHERE id = '<tenant-id-ya-autorizado>'
  AND status = 'ACTIVE';
```

```bash
pg_dump \
  --host "$DB_HOST" --port "$DB_PORT" \
  --username "$DB_BOOTSTRAP_USER" --dbname "$DB_NAME" \
  --schema="<schema_name_verificado>" \
  --format=custom --no-owner --no-privileges \
  --file="/secure-backups/<release-id>/<schema_name_verificado>-<utc>.dump"
```

### 6.3 Restore y criterios de evidencia

El primer restore de cada tipo se hace en una base aislada, con datos sintéticos o una copia protegida aprobada. Nunca probar restauración destructiva sobre el único origen.

**Restore global de ensayo:**

```bash
createdb --host "$RESTORE_DB_HOST" --port "$RESTORE_DB_PORT" \
  --username "$RESTORE_ADMIN_USER" "<restore_db_global>"

pg_restore --exit-on-error --no-owner --no-privileges \
  --dbname="<restore_db_global>" \
  "/secure-backups/<release-id>/postgres-global-<utc>.dump"
```

**Restore tenant de ensayo:** `pnpm db:restore:tenant --file <ruta.dump> --into <base-destino>` exige el dump y su sidecar juntos. Por defecto opera en modo ensayo: la base destino debe ser distinta de `DB_NAME`; restaurar sobre la base de origen exige `--force-same-database` y confirmación interactiva tecleando el schema. El comando:

1. toma el schema del dump **y** del sidecar (nunca de un argumento), verifica que ambos coincidan y que validen `^tenant_[a-z][a-z0-9_]{0,54}$`;
2. reinyecta la fila de `public.tenants` desde el sidecar cuando la base destino tiene el registro de la plataforma; sin sidecar — o con checksum que no corresponde al dump — aborta con mensaje accionable en vez de dejar un schema huérfano;
3. si el schema ya existe en destino, aborta e indica el procedimiento con ventana de esta misma sección: no elimina schemas ni ejecuta un reemplazo destructivo;
4. emite un resumen sanitizado: duración, sha256 del dump, base destino, schema restaurado y conteo de tablas, sin filas de negocio.

### Mecanismo aprobado por decisión; ejecución bloqueada por el CLI vigente (M1-G2, NO-GO)

La secuencia aprobada conserva el tenant suspendido y las escrituras congeladas: respaldo fresco del tenant; `ALTER SCHEMA <t> RENAME TO <t>__pre_rollback_<ts>`; restore del dump al nombre original; re-aplicación de grants H-1; comparación de conteos; y reactivación del tenant al final. El schema anterior se conserva hasta autorización expresa del CTO. Nunca se ejecuta `DROP SCHEMA` como parte de esta ventana.

Antes de cualquier cambio, resolver `TENANT_ID`, `TENANT_SCHEMA` y el nombre del archivo desde `public.tenants` y el manifiesto aprobado; validar el regex `^tenant_[a-z][a-z0-9_]{0,54}$`, checksum del dump/sidecar y que el nombre de archivo sea el del tenant. Suspender el tenant mediante el flujo auditado de plataforma, detener nuevas escrituras y drenar/retener trabajos tenant-scoped sin purgar colas. Si no se puede confirmar que no quedan escritores, detenerse. La base `DB_NAME` y todos los demás tenants permanecen intactos.

> **STOP — no ejecutar el bloque siguiente con la versión vigente.** La aprobación del CTO cubre el mecanismo de RENAME, no este CLI incompatible. `restore-tenant.mjs` rechaza primero la fila que sigue en `public.tenants` por el mismo ID o slug (`assertNoRegistryConflicts`, antes de `pg_restore`). Aunque se resolviera esa guarda, la reinyección posterior usa un `INSERT` simple y chocaría con la fila ya existente (`buildTenantRegisterSql`/`injectTenantRow`). No renombrar el schema hasta que el contrato y el CLI se corrijan y el flujo completo pase un ensayo desechable.

El siguiente es el SQL de referencia para la maniobra **solo después de resolver y ensayar ambos conflictos del CLI**. No derivar nombres desde input sin validar, no truncar identificadores y detenerse si el nombre de archivo excede el límite PostgreSQL de 63 caracteres:

```bash
TENANT_SCHEMA="<schema resuelto desde public.tenants>"
ROLLBACK_TS="<UTC sin separadores>"
ARCHIVE_SCHEMA="${TENANT_SCHEMA}__pre_rollback_${ROLLBACK_TS}"
[[ "$TENANT_SCHEMA" =~ ^tenant_[a-z][a-z0-9_]{0,54}$ ]] || exit 2
(( ${#ARCHIVE_SCHEMA} <= 63 )) || exit 2
psql --host "$DB_HOST" --port "$DB_PORT" --username "$DB_MIGRATOR_USER" \
  --dbname "$DB_NAME" -X -v ON_ERROR_STOP=1 \
  -v tenant_schema="$TENANT_SCHEMA" -v archive_schema="$ARCHIVE_SCHEMA" <<'SQL'
BEGIN;
SELECT format('ALTER SCHEMA %I RENAME TO %I', :'tenant_schema', :'archive_schema') \gexec
COMMIT;
SQL
pnpm db:restore:tenant --file="$TENANT_DUMP" --into="$DB_NAME" --force-same-database
DB_NAME="$DB_NAME" pnpm db:apply-least-privilege
```

El restore requiere la confirmación interactiva de `--force-same-database`, tecleando el schema que declara el sidecar. Verificar grants de `DB_APP_USER` según §6.3 y comparar conteos exactos por tabla con el manifiesto preparado desde el dump, sin leer valores de filas:

```sql
SELECT format(
  'SELECT %L AS table_name, count(*)::bigint AS filas FROM %I.%I',
  table_name, table_schema, table_name
)
FROM information_schema.tables
WHERE table_schema = :'tenant_schema' AND table_type = 'BASE TABLE'
ORDER BY table_name
\gexec
```

Mantener el tenant suspendido hasta que restore, checksum, conteos, grants y health/smoke pasen. Reactivarlo por el control auditado de plataforma solo entonces. Para revertir la maniobra antes de reabrir tráfico, renombrar el schema restaurado a una ubicación de cuarentena y después invertir el `RENAME` del schema anterior; conservar ambos schemas. Si el nombre inverso no está libre, detenerse y escalar, nunca borrar.

**Bloqueo de la herramienta vigente:** `scripts/db/restore-tenant.mjs` invoca `assertNoRegistryConflicts` después de comprobar que el schema destino no exista. Tras el `RENAME`, la fila original de `public.tenants` sigue presente con el mismo `id` y `slug`; el guard vuelve a rechazarla antes de `pg_restore`. Además, `injectTenantRow` intenta reinsertar el registro mediante `buildTenantRegisterSql`, que emite `INSERT INTO public.tenants` sin upsert. Por tanto, aunque se relajara la primera guarda, el flujo volvería a fallar después del restore. **No iniciar el RENAME ni ejecutar el restore** hasta resolver ambos conflictos del contrato/herramienta y ensayar el flujo completo en una base desechable sin afectar otros tenants. No hacer DML manual sobre `public.tenants`, no omitir el guard y no usar `DROP SCHEMA ... CASCADE` como workaround.

**Paso obligatorio post-restore — grants de runtime al schema restaurado (hallazgo H-1 del ensayo T2, 2026-09-12).** El dump es `--no-owner --no-privileges`: el schema restaurado no hereda ACLs y `iwana_app` conecta pero falla con `permission denied for schema <schema>`. Antes de declarar el restore operativo o verificado, re-aplicar least privilege en la base destino:

```bash
DB_NAME="<base-destino>" pnpm db:apply-least-privilege
```

Aplica el bloque SEC-04 (`scripts/db/apply-least-privilege.sql`, idempotente) sobre `public` y todos los schemas `tenant_%` de esa base: ownership DDL para `iwana_migrator`, `USAGE` y DML/secuencias para `iwana_app`, y harden de `audit_logs`. Es el mismo contenido que el provisioning aplica por schema nuevo vía `grantTenantSchemaAppPrivileges` de `@iwana/db` (`packages/database/src/tenant-schema-app-grants.ts`); este comando es la vía operativa para un schema restaurado. Los roles son de cluster: en staging/producción deben existir con passwords propios ([RUNBOOK-DB-LEAST-PRIVILEGE-v1.0.md](RUNBOOK-DB-LEAST-PRIVILEGE-v1.0.md) — Staging / producción).

Verificación mínima con `DB_APP_USER`/`DB_APP_PASSWORD`: `has_schema_privilege(current_user,'<schema>','USAGE')` = `true`, `has_schema_privilege(current_user,'<schema>','CREATE')` = `false` y `SELECT`/DML sobre una tabla del schema. Sin este paso, el criterio «se conecta la API con el usuario de runtime» falla aunque `pg_restore` haya terminado en `0` y el schema exista.

**Criterios de PASS del restore:**

- `pg_restore` termina con código `0` y sin errores ocultos;
- existe `public` y el schema tenant objetivo;
- `public.tenants` conserva el inventario esperado en el restore global;
- las tablas de migraciones y el estado esperado están presentes;
- se conecta la API con el usuario de runtime sin privilegios de migración;
- los grants de runtime del schema restaurado fueron re-aplicados y verificados (paso post-restore);
- una transacción tenant aplica `SET LOCAL search_path` al schema aprobado y se revierte al fallar;
- healthcheck y smoke funcionan sin cruzar tenants;
- se registra duración, checksum, base destino no productiva y operador, sin datos de negocio.

Hasta completar estos puntos, el backup/restore es **PENDIENTE** y no habilita release.

---

## 7. Ensayo reproducible de R3.4

El ensayo debe ser aislado, repetible y ejecutarse con el mismo commit, manifiestos de imagen y orden del release. No usar datos reales de suscriptores.

### 7.1 Preparación

1. Provisionar una carpeta temporal segura fuera del repo para dumps, logs y overrides.
2. Usar un entorno Compose aislado y datos sintéticos: `public` + al menos dos schemas tenant.
3. Registrar SHA, digests, versión de Compose y fecha UTC.
4. Generar backup global y tenant siguiendo §6; generar checksums.
5. Restaurar ambos en bases aisladas y adjuntar el resultado de §6.3.

### 7.2 Ejecución del rollback controlado

1. Arrancar dependencias y ejecutar migraciones con el mismo orden de §3.
2. Arrancar la versión nueva y guardar healthchecks.
3. Inyectar un fallo controlado en **una sola** superficie no destructiva (por ejemplo, una configuración/imagen de ensayo definida en un override temporal fuera del repo). No modificar el Compose versionado ni usar una imagen no aprobada en producción.
4. Activar abort, detener el componente fallido y aplicar §5.1–§5.6 según la superficie.
5. Si el fallo afecta al esquema o a datos, ejecutar el restore global/tenant de ensayo; si solo afecta a imagen, demostrar rollback de imagen sin restaurar datos.
6. Repetir arranque en orden y comprobar health, smoke, aislamiento tenant y TLS.
7. Comparar el estado esperado y documentar `rollback_required`, duración, resultado y evidencia enlazada.

### 7.3 Condición de cierre del ensayo

El ensayo cuenta únicamente con evidencia que muestre comandos completos, códigos de salida, commit/digests, destino aislado y resultados de health/smoke. Un procedimiento escrito, un dump no restaurado o un log de arranque no son evidencia de rollback.

**Estado de esta versión:** la **reversibilidad de migraciones** (public y tenant, incluyendo la migración con CHECK `chk_execution_order_evidence_upload_intents_status` 099 y sus guardas) quedó **ensayada el 2026-08-01** en un PostgreSQL aislado y desechable, con datos sintéticos y dos schemas tenant; ver [INFORME-PLAT-OPS-R3.4-EVIDENCIA-v1.0.md](../informes/INFORME-PLAT-OPS-R3.4-EVIDENCIA-v1.0.md). El **ensayo reproducible completo de §7.2** (fallo inyectado en una superficie por componente + rollback de imagen y/o restore global/tenant con el mismo commit y manifiestos) sigue **PENDIENTE** y bloquea declarar R3.4 cerrado en su totalidad.

---

## 8. Certificados TLS — R3.5

### 8.1 Decisión y prerrequisitos

La decisión registrada para producción es usar un certificado emitido por una CA reconocida. El dominio y el proveedor siguen siendo decisiones/insumos del CTO. El autofirmado generado por `scripts/generate-certs.ps1` es solo para desarrollo/staging cerrado y no autentica el servidor ante usuarios reales.

Antes de emitir:

- confirmar dominio productivo bajo control DNS;
- elegir CA y método de validación; HTTP-01 es la ruta recomendada para un dominio único, DNS-01 es obligatorio si se requieren wildcards;
- confirmar ventana y responsable de renovación;
- guardar la clave privada solo en el secret store o volumen protegido fuera de Git;
- no incluir la clave en `.env.production.example`, Compose, imágenes, workflows, tickets ni logs.

### 8.2 Emisión

La implementación R3.5 debe proporcionar un webroot/volumen compartido con Nginx y el cliente ACME, y servir `/.well-known/acme-challenge/` antes del redirect HTTP→HTTPS. El procedimiento conceptual es:

```bash
certbot certonly --webroot \
  --webroot-path /secure-acme-webroot \
  --domain consola.<dominio> --domain portal.<dominio> --domain archivos.<dominio> \
  --email <correo-operativo-aprobado> \
  --agree-tos --no-eff-email
```

El path operativo final depende del mecanismo aprobado; no ejecutar este ejemplo en producción hasta tener dominio, CA, volúmenes y controles de secreto confirmados. Nginx debe servir `fullchain.pem` y `privkey.pem`, no `cert.pem` sin la cadena intermedia.

Validar antes de recargar:

```bash
openssl x509 -in /secure-certificates/fullchain.pem \
  -noout -issuer -subject -dates

docker compose --profile production --env-file .env.production \
  -f docker-compose.yml -f docker-compose.prod.yml exec -T nginx-prod nginx -t
```

La evidencia R3.5 completa requiere handshake real contra el dominio público, cadena validada, emisor, expiración y renovación forzada/ensayada. Ninguno de esos hechos se afirma en este documento.

### 8.3 Renovación y recarga de Nginx

Renovar antes del vencimiento mediante el scheduler/servicio ACME aprobado. Una renovación que no recarga Nginx no cambia el certificado servido:

```bash
certbot renew --dry-run

docker compose --profile production --env-file .env.production \
  -f docker-compose.yml -f docker-compose.prod.yml exec -T nginx-prod nginx -t

docker compose --profile production --env-file .env.production \
  -f docker-compose.yml -f docker-compose.prod.yml exec -T nginx-prod nginx -s reload

openssl s_client -connect <dominio-aprobado>:443 \
  -servername <dominio-aprobado> -verify_return_error </dev/null
```

El `dry-run` solo es evidencia de la ruta de renovación del cliente ACME; no prueba el certificado servido hasta comprobar el handshake posterior.

### 8.4 Certificado próximo a caducar o caducado

**Próximo a caducar:** abrir cambio de renovación, verificar que el job ACME está habilitado, ejecutar renovación controlada, `nginx -t`, reload y handshake. No eliminar el certificado anterior hasta confirmar el nuevo.

**Caducado:**

1. Confirmar hora del host y fecha del certificado; descartar un falso positivo por reloj.
2. Marcar producción en estado de incidente y no aceptar un bypass a HTTP o autofirmado.
3. Emitir/obtener un certificado válido de CA reconocida y copiarlo al volumen protegido mediante reemplazo controlado, con permisos mínimos.
4. Ejecutar `nginx -t`, `nginx -s reload` y handshake con `-verify_return_error`.
5. Confirmar `/health`, registrar la nueva fecha de expiración y notificar a CTO/SEC-ENG.
6. Si no hay certificado válido disponible, mantener el servicio en **NO-GO** y escalar; no afirmar recuperación TLS por el mero hecho de que Nginx esté “Up”.

### 8.5 Estado R3.5

**DIFERIDO** por [ADR-070](../adrs/ADR-070-Diferimiento-Dominio-Productivo.md) (superado) (Aprobado, CTO 2026-08-02). Siguen sin cubrir dominio/proveedor, emisión, renovación ensayada, reload evidenciado y handshake público — y así deben permanecer hasta la reactivación. La presencia de un archivo autofirmado local, si existiera, no satisface R3.5 en ningún caso.

### 8.6 Expediente TLS — diferido, con insumos conservados

**Estado:** **DIFERIDO POR [ADR-070](../adrs/ADR-070-Diferimiento-Dominio-Productivo.md) (superado) — sin trabajo en curso.**

> **Reencuadre v1.1 (2026-08-02).** Esta sección estaba marcada `BLOQUEADO — STOP/NO-GO`, un estado de emergencia operativa que se leía como trabajo detenido esperando al CTO. **No lo hay.** El CTO decidió el 2026-08-02 no abordar la definición del dominio productivo hasta que se cumpla el disparador de reactivación de ADR-070 (superado): cierre del roadmap modular, necesidad de un entorno externo, o —sin excepción— procesamiento de PII de personas reales. Todo el análisis de abajo se **conserva íntegro** como insumo de esa reactivación; nada de esto caduca.

**Al reactivar, la primera pregunta es el hosting**, no el dominio: ACME HTTP-01 exige el puerto 80 alcanzable desde Internet, y esa condición determina cuál de las tres opciones es viable. El CTO ya declaró disponer de un dominio de marca en uso para marketing, así que la opción por defecto es un subdominio de ese dominio (`app.…`, `portal.…`) y no hay paso de registro.

> **Registro histórico — decisión del CTO del 2026-07-31** _(superada en su forma por ADR-070 (superado), vigente en su contenido técnico)_: el CTO autorizó diferir la implementación de CA/TLS hasta la definición formal del dominio productivo. QA-34/TLS no bloquea G6 ni G6.5; **bloquea G7** hasta que se verifique un certificado de CA reconocida, terminación TLS efectiva y redirección HTTPS sobre el dominio aprobado. QA-34 queda en el checklist de calidad como `DIFERIDO`.

#### Opciones evaluadas (insumo de reactivación)

| Opción                                          | Alcance y requisitos principales                                                                                                                                                                                       | Evaluación                                                                                                              |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| **1. Let's Encrypt ACME HTTP-01**               | Un FQDN productivo único; DNS A/AAAA bajo control del equipo; puerto 80 público hasta Nginx; webroot/volumen compartido para `/.well-known/acme-challenge/`; cliente ACME, renovación automática y recarga controlada. | **Recomendada**: CA reconocida, automatizable y coherente con el baseline Compose/Nginx sin introducir topología nueva. |
| **2. CA comercial reconocida vía ACME HTTP-01** | Los mismos requisitos de HTTP-01, más cuenta/provisión y condiciones comerciales del proveedor elegido.                                                                                                                | Alternativa si el CTO exige una CA comercial, soporte o política de emisión distinta.                                   |
| **3. CA reconocida vía ACME DNS-01**            | Control operativo del proveedor DNS y credencial API restringida, guardada fuera de Git en el secret store; automatización segura de TXT; aplica si se necesitan wildcards o no se puede exponer HTTP-01.              | Alternativa condicionada; aumenta el alcance de secretos y la coordinación con DNS.                                     |

**Recomendación de AI-PLAT-OPS:** aprobar **Opción 1 — Let's Encrypt ACME HTTP-01** para el primer FQDN productivo, salvo que el CTO requiera wildcard, no pueda habilitar puerto 80 o exista una restricción contractual que fuerce otra CA. No se recomienda DNS-01 solo por conveniencia.

#### Requisitos de entrada antes de cualquier emisión

1. CTO registra el FQDN productivo, la CA/proveedor elegido, el responsable de renovación y la ventana; DNS queda bajo control explícito del responsable autorizado.
2. DNS público resuelve el FQDN al endpoint correcto. Para HTTP-01, el puerto 80 debe ser alcanzable y `/.well-known/acme-challenge/` debe servirse antes del redirect HTTP→HTTPS.
3. El cliente ACME y el webroot se ejecutan con volumen protegido; la clave privada se guarda únicamente en el secret store o volumen externo con permisos mínimos. Nunca se copia a Git, imágenes, Compose, workflows, tickets o logs.
4. AI-SEC-ENG revisa TLS, permisos, exposición del challenge, gestión de secretos y renovación; AI-PLAT-OPS prepara `nginx -t`, reload controlado y rollback al certificado anterior.
5. La evidencia de aceptación debe incluir emisor, cadena, fechas, handshake público con verificación, `/api/v1/health`, renovación ensayada (`dry-run` cuando aplique) y recarga efectiva de Nginx, sin registrar claves, tokens ni datos de backup.

#### Impacto HSTS

El HSTS de un año solo puede habilitarse después de validar el dominio y una cadena de CA reconocida. Una vez recibido por el navegador, fuerza HTTPS y elimina el fallback operativo a HTTP; por tanto, un DNS incorrecto, certificado inválido o renovación fallida se convierte en un error duro para clientes previamente sujetos a HSTS. La presencia de HSTS no sustituye el certificado ni autoriza usar autofirmado. No se habilita ni se modifica HSTS como parte de esta escalación.

#### Criterio de decisión stop/go

| Estado                                | Criterio                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **STOP/NO-GO**                        | Falta decisión CTO sobre dominio/CA/proveedor; DNS o puerto requerido no están bajo control; el challenge no es públicamente validable; no hay almacenamiento seguro de la clave; `nginx -t` falla; la cadena no es reconocida; no existe handshake público verificable; renovación/reload o rollback no están ensayados; o falta el go de G7/CTO. Nunca degradar a HTTP ni sustituir por autofirmado. |
| **GO técnico para proponer a G7/CTO** | Opción aprobada y documentada; requisitos de DNS/CA/secretos revisados por SEC-ENG; certificado válido servido por Nginx; `nginx -t`, reload, handshake público y `/api/v1/health` PASS; renovación y rollback con evidencia localizable; ventana y plan de incidente aprobados. El GO final sigue siendo de G7/CTO.                                                                                   |

---

## 9. Registro posterior y escalación

El informe de ejecución del release debe registrar:

- release, SHA/digests y ventana;
- migraciones public/tenant ejecutadas y resultado por tenant sin PII;
- backup/restore usado y checksums, sin adjuntar dumps al repo;
- healthchecks, smoke, TLS y recarga Nginx;
- abort y rollback: componente, causa, hora, duración, resultado;
- incidentes, deuda y acciones pendientes.

Escalar inmediatamente a AI-EM-ARCH y, si toca seguridad, a AI-SEC-ENG cuando haya cambio de topología, exposición de secreto/PII, pérdida de aislamiento, fallo de restore o desacuerdo con un ADR/PRD. Los RPO/RTO, la ventana y cualquier excepción requieren decisión CTO.

---

## 10. Checklist de go/no-go

> **No aplica hasta la reactivación de [ADR-070](../adrs/ADR-070-Diferimiento-Dominio-Productivo.md) (superado).** Las casillas sin marcar no son deuda atrasada: son las condiciones de un release que aún no se planifica. La única marcada —reversibilidad de migraciones, 2026-08-01— se conserva como evidencia válida. Cuando se reactive, este checklist se recorre entero desde cero.

- [ ] G7: recomendación de AI-EM-ARCH y aprobación CTO registradas.
- [ ] SHA/digests y rollback por componente registrados.
- [ ] `docker compose ... config --quiet` PASS con el entorno real.
- [ ] Dependencias healthy.
- [ ] Migraciones public y tenant ejecutadas por migrator, con código de salida real.
- [x] Reversibilidad de migraciones public y tenant ensayada en base aislada (2026-08-01; revert public `020` y tenant `099` con re-aplicación; ver [evidencia R3.4](../informes/INFORME-PLAT-OPS-R3.4-EVIDENCIA-v1.0.md)).
- [ ] Backup global con checksum y restore verificado.
- [ ] Backup tenant requerido con checksum y restore verificado.
- [ ] Healthcheck `/api/v1/health` y smoke QA PASS.
- [ ] Certificado CA reconocido, cadena, expiración y handshake PASS.
- [ ] Renovación/reload de Nginx ensayados o ventana aprobada con evidencia vigente.
- [ ] Ensayo reproducible de rollback PASS y archivado.
- [ ] Sin secretos, PII o dumps en Git/logs.

Si una casilla no tiene evidencia localizable, el estado es **NO-GO o PENDIENTE**, nunca PASS por inspección.
