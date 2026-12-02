# Lanzamiento — Exportar nombres del personal de UISP (sesión en el servidor UISP)

Fuente: spec `2026-11-15-transversal-importacion-uisp-usuarios.md` §2.2.1 y runbook `RUNBOOK-UISP-CLAVE-API-USUARIOS-v1.0.md` §4.1. Esta sesión corre en el servidor de UISP, sin el repo de iWana.

```text
Estás en el servidor donde corre UISP (Docker, contenedor de Postgres «unms-postgres»).
Verificado 2026-12-02: ucrm."user" mezcla clientes (ROLE_CLIENT) y personal; exporta solo personal.
Objetivo: generar nombres-uisp.csv con encabezado «numero,nombre», una fila por usuario del
personal de UISP (también los eliminados), para importarlo en iWana → Usuarios de UISP →
Importar nombres. numero = id del usuario en UISP (el que usa la API como userId).

Reglas:
- Solo lecturas. Nunca INSERT/UPDATE/DELETE/ALTER ni reinicios de contenedores.
- No muestres nombres, correos ni otros datos personales en el chat: informa solo estructura,
  conteos y sí/no.
- Si algo no coincide con lo esperado, detente y explícalo; no improvises escrituras.

Pasos:
1. Confirma el contenedor: sudo docker ps --format '{{.Names}}' | grep -i postgres
2. Localiza la tabla del personal del CRM (esquema «ucrm»; probablemente ucrm."user"):
   sudo docker exec -it unms-postgres psql -U unms -d unms -c '\dt ucrm.*'
   y muestra su estructura con \d (si el usuario «unms» falla, prueba «postgres»/«ucrm»).
3. Identifica la columna del id (user_id o id), nombre y apellido (first_name, last_name) y,
   si existe, la marca de eliminado (deleted_at). Informa la estructura.
4. Control sin PII: confirma con sí/no que el id 3301 (usuario eliminado) existe y tiene nombre,
   y da el conteo total y el de eliminados.
5. Exporta en CSV con comillas (los nombres pueden tener comas), ajustando columnas a lo visto:
   sudo docker exec -i unms-postgres psql -U unms -d unms -c "COPY (SELECT <id> AS numero,
   trim(concat_ws(' ', first_name, last_name)) AS nombre FROM ucrm.\"user\" WHERE role IN ('ROLE_ADMIN','ROLE_SUPER_ADMIN') ORDER BY 1)
   TO STDOUT WITH CSV HEADER" > ~/nombres-uisp.csv
   Comprueba sin mostrar nombres: número de filas y que ninguno esté vacío.
6. Indica cómo copiar el archivo al equipo del administrador (scp) y recuerda borrarlo del
   servidor y del equipo después de importarlo: contiene datos personales.
Entrega: estructura encontrada, conteos, sí/no del control 3301 y ruta del CSV.
```
