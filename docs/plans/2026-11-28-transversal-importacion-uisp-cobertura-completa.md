# Plan — Transversal · Importación desde UISP: cobertura completa

**Estado:** Propuesto (pedido del usuario el 2026-11-28: «haz un plan para importar lo que falta»). No aprobado.
**Avance (2026-11-28):** plan terminado. Hechas y unidas a `main` local (sin push ni despliegue): ola A mínima (guardas de facturación), ola B (historial del ticket, migración 220), ola C (titular completo, migración 221), ola D (tareas de Programación → órdenes de trabajo y actividad del ticket por API, migración 222) y ola F (roles de empresa). **Ola E cerrada sin código:** el usuario confirmó el 2026-11-28 que el ISP no usa cotizaciones ni cobro automático con tarjeta en UISP («No los usamos, cierra la ola E»); la brecha B10 queda como «no existe en la fuente».
**Base:** `main` = `a9e3bb07`. Análisis por lectura de código; no se ejecutó ninguna importación.
**Decisiones vigentes:** [ADR-110](../adrs/ADR-110-Importacion-por-Lotes-desde-UISP-y-Portabilidad.md) v1.4 · [spec base](../specs/2026-11-10-transversal-exportacion-importacion-suscriptor-uisp.md) v1.1 · [spec de usuarios](../specs/2026-11-15-transversal-importacion-uisp-usuarios.md) v1.4 · [HLD as-built](../hlds/HLD-TRANSVERSAL-IMPORTACION-UISP-v1.0.md)

**Objetivo:** que importar un cliente de UISP deje en iWana todo su historial y a cada persona del personal donde intervino.

**Tipo de plan:** de orquestación por olas. No trae pasos de código: cinco de las seis olas cambian reglas o modelo y necesitan spec aprobada antes (`brainstorming` → `writing-plans`). Cada ola cierra con su plan ejecutable propio en `docs/plans/`.

---

## 1. Brechas

| # | Falta hoy | ¿Viaja en el ZIP? | ¿Existe destino en iWana? | Ola |
| --- | --- | --- | --- | --- |
| B1 | Impuestos y descuentos de la factura (hoy impuesto 0) | Por confirmar | Sí (`billing_document_lines.tax_amount`) | A |
| B2 | Notas crédito (las coberturas con `creditNoteId` se ignoran) | Solo la cobertura; el documento, por confirmar | No hay nota crédito en Facturación | A |
| B3 | Reembolsos (`refunds.json`, no se lee) | Vacío en la muestra | No | A |
| B4 | Autor de la factura | Por confirmar si UISP lo guarda | `billing_documents.created_by` existe | A |
| B5 | Historial del ticket que no es comentario: cambios de estado y reasignaciones | Sí (`activity[]`) | Sí (`ticket_timeline_events`) | B |
| B6 | Comentario sin usuario (escrito por el cliente) queda a nombre de quien importa | Sí | Por definir cómo se muestra | B |
| B7 | Nota del cliente y atributos personalizados distintos de documento y estrato | Sí (`client.json`) | Por definir | C |
| B8 | Personas de contacto distintas del titular (excluidas por D-CONT en la spec base §3.2) | Sí | Por definir | C |
| B9 | Tareas de Programación → órdenes de trabajo, con su técnico | **No**: `jobs.json` llega vacío; solo por API | `work_orders` existe, sin `external_id` | D |
| B10 | Cotizaciones y planes de pago | Vacíos en la muestra | No | E |
| B11 | Roles de empresa al crear personal desde la revisión de UISP (hoy solo rol base) | No aplica | Sí (`AccessControlService.replaceUserProfiles`) | F |

«Por confirmar» significa que la muestra real está custodiada fuera del repositorio y el parser solo exige los campos mínimos (`uisp/uisp-parser.ts`); el resto viaja sin tipar en la carga cifrada.

## 2. Ola 0 — Verificar la fuente (sin código de producto)

Sin esto, las olas A, C, D y E se diseñarían a ciegas.

- [ ] Con un ZIP real de un cliente que tenga notas crédito, reembolsos y tickets con reasignaciones, listar **solo los nombres de campo** (sin valores) de `client.json`, `invoices.json`, `payments.json`, `refunds.json`, `quotes.json`, `payment_plans.json` y de cada tipo de entrada de `tickets[].activity[]`.
- [ ] Ejecutar la verificación V6 de la [referencia de APIs](../referencias/REFERENCIA-APIS-FUENTES-IMPORTACION-v1.0.md) con `pnpm probe:import-sources --only uisp`: forma de `/scheduling/jobs`, `/jobs/tasks`, `/jobs/comments` y si el job trae `ticketId` y `clientId`.
- [ ] Confirmar por API si existen y qué traen `/credit-notes`, `/refunds`, `/quotes` y `/payment-plans`, y cuántos registros hay en producción de cada uno.
- [ ] Registrar el resultado como anexo de la spec de la ola que lo use (formas y conteos, sin PII).

**Hecho cuando:** cada «Por confirmar» de §1 queda en «sí, campo X» o «no existe en la fuente».
**Regla:** la LAN y los contenedores `*_prod` solo en lectura.

## 3. Olas

Orden recomendado: F y B (no dependen de la ola 0) → 0 → A → C → D → E.

### Ola A — Facturación fiel (B1–B4)

- **Alcance:** impuesto y descuento por renglón desde la factura de UISP; notas crédito y reembolsos como movimientos importados que entran en la conciliación; autor de la factura si la fuente lo trae.
- **Dónde:** `uisp/uisp-promotion-mapping.ts` (`invoiceLines`, `paymentCovers`), `uisp/uisp-parser.ts` (leer `refunds.json`), `billing/migration-adapters/billing-migration-import.adapter.ts`, `ports/migration-import.ports.ts`, conciliación en `migration-promotion.service.ts`.
- **Decisiones que necesita (§5):** D-A1 y D-A2.
- **Riesgo:** hoy la conciliación compara facturado y pagado contra UISP ignorando notas crédito; un cliente con notas crédito puede estar conciliando con diferencia o por casualidad. La ola cambia ese cálculo: exige integración contra Postgres con un caso de cada tipo.
- **Aceptación:** un cliente con nota crédito y reembolso concilia saldo, facturado y pagado; ninguna fila importada consume numeración ni aparece como documento fiscal (CA-4 de la spec base).

### Ola B — Historial completo del ticket (B5–B6)

- **Alcance:** cada cambio de estado y cada reasignación de `activity[]` entra como evento de la línea de tiempo, con su fecha y su autor por la equivalencia `USUARIO`; «Actualizar autores» también re-atribuye esos eventos. El comentario sin usuario se marca como escrito por el cliente en vez de atribuirse a quien importa.
- **Dónde:** `uisp/uisp-promotion-mapping.ts`, `uisp/uisp-user-attribution.ts`, `uisp/uisp-staged-user-refs.ts` (sumar el asignado anterior de una reasignación, como ya hace `uisp-api/uisp-process-user-refs.ts`), `assurance/migration-adapters/assurance-migration-import.adapter.ts`, reversión en `migration-revert.service.ts`.
- **Decisión que necesita:** D-B1.
- **Aceptación:** un ticket con dos reasignaciones y un cierre muestra tres eventos con sus autores; revertir el lote los borra.

### Ola C — Titular completo (B7–B8)

- **Alcance:** nota del cliente y atributos personalizados restantes; personas de contacto adicionales.
- **Dónde:** `crm/migration-adapters/crm-migration-import.adapter.ts`, `ports/migration-import.ports.ts` (`ImportedSubscriberInput`), manifiesto de supresión (`apps/api/src/cli/text-erasure-manifest.ts`) e inventario K2 si hay columnas de texto nuevas.
- **Decisiones que necesita:** D-C1 y D-C2 (esta última reabre D-CONT).
- **Aceptación:** la ficha muestra la nota y los atributos importados; la supresión del titular los borra.

### Ola D — Tareas de Programación como órdenes de trabajo (B9)

La más grande. El ZIP no trae tareas, así que es la primera entidad de cliente que entra **por API**.

- **Alcance:** al promover un lote con conexión de UISP, leer por `GET` las tareas del cliente, guardarlas como intermedias `TAREA` y crear órdenes de trabajo históricas cerradas, enlazadas a su ticket (`ticket_work_order_links`) y atribuidas al técnico por la equivalencia `USUARIO`. Sin conexión, sigue contando «tareas sin fuente» como hoy.
- **Dónde:** `uisp-api/uisp-api.client.ts` (lectura por cliente con tope de tamaño), entidad nueva en `MIGRATION_EXTERNAL_ID_PREFIX` y en el CHECK de `migration_staging_records.entity` (migración tenant con `iwana-tenant-migration`), `external_id` e `import_batch_id` en `work_orders`, puerto nuevo de escritura en Tareas (`tasks/migration-adapters/`), reversión y bloqueos.
- **Gobernanza:** enmienda de ADR-110 (fuente mixta ZIP + API dentro de un lote; D3 suma la orden de trabajo) y revisión de AI-SEC-ENG por el nuevo tráfico saliente con datos de clientes. Contrastar con [ADR-111 (propuesto)](../adrs/ADR-111-Importacion-Multi-Fuente.md) para no construir dos conectores.
- **Decisiones que necesita:** D-D1 y D-D2.
- **Aceptación:** CA-3 de la spec base pasa de «reporta 9 tareas sin fuente» a «importa las 9 con su técnico»; una orden importada no entra a despacho, no consume inventario y no dispara eventos.

### Ola E — Cotizaciones y planes de pago (B10)

- **Alcance:** depende de la ola 0. iWana no tiene cotización al cliente ni plan de pago como entidad.
- **Recomendación:** no construir modelo nuevo para historial. Si la ola 0 encuentra registros, guardarlos como soporte documental de solo lectura del suscriptor; si no hay, cerrar la brecha como «no existe en la fuente».
- **Decisión que necesita:** D-E1.
- **Cierre (2026-11-28):** cerrada sin código. El ISP no usa cotizaciones ni cobro automático con tarjeta en UISP; D-E1 deja de ser necesaria. Ver la [spec de la ola E](../specs/2026-11-28-transversal-importacion-uisp-cotizaciones-planes-pago.md) §9.

### Ola F — Roles de empresa en la revisión de personal (B11)

- **Alcance:** al «Crear» un usuario desde la revisión de UISP, elegir también sus roles de empresa, con el mismo servicio y permiso que usa «Importar CSV» desde `7d6ca430`.
- **Dónde:** `migration-uisp-users-resolution.service.ts`, `users/migration-adapters/users-migration-provisioning.adapter.ts`, `packages/shared/src/contracts/migration/migration-uisp-users.contract.ts`, `MigrationUispUsersReview.tsx`.
- **Sin decisiones abiertas:** reutiliza la regla de la [spec de usuarios CSV](../specs/2026-11-28-mod04-importacion-usuarios-estado-roles-despacho.md) §2.3 y §3.2. Requiere una enmienda corta a la spec de usuarios de UISP (v1.5).
- **Aceptación:** crear con rol de empresa deja la fila en `user_access_profiles` con auditoría; sin el permiso de asignar, el selector no aparece y la API responde 403.

## 4. Requisitos comunes a toda ola

- Idempotencia por `external_id` y `import_batch_id` en cada tabla nueva de destino; reversión y bloqueos actualizados en la misma ola.
- Nada de PII en logs, auditoría ni colas; columnas nuevas de texto → manifiesto de supresión e inventario K2.
- Escrituras solo por el puerto del módulo dueño; revisión con `boundary-reviewer` y `contract-drift-reviewer`.
- Lotes ya promovidos: cada ola define si se completan con una acción tipo «Actualizar autores» o exigen revertir y reimportar. Un lote purgado (30 días) no se puede completar.
- Pruebas: unitarias del mapeo, integración contra Postgres de promoción y reversión, y el E2E `e2e/tests/portal-importacion-uisp-live.spec.ts` ampliado. En serie y con `--maxWorkers=2`.
- Al cerrar cada ola: actualizar el HLD as-built y emitir el informe de cierre.

## 5. Decisiones del usuario

| # | Decisión | Recomendación |
| --- | --- | --- |
| D-A1 | Cómo entra una nota crédito de UISP, si Facturación no tiene esa entidad | Movimiento importado de solo lectura que reduce cartera, sin numeración ni efecto fiscal |
| D-A2 | Si el impuesto histórico se guarda como dato informativo o entra a reportes de IVA | Informativo: una factura `IMPORTADO` no es documento fiscal (D5) |
| D-B1 | Cómo se muestra un comentario escrito por el cliente | Autor «Cliente», sin usuario de iWana |
| D-C1 | Dónde vive la nota y los atributos del cliente | Nota interna del suscriptor; atributos como texto de solo lectura |
| D-C2 | Si se levantan las personas de contacto que D-CONT dejó fuera | Sí, como contactos no principales |
| D-D1 | Estado y tipo de una orden de trabajo importada | Histórica, cerrada, fuera de despacho e inventario |
| D-D2 | Si se acepta que la promoción llame a la API de UISP | Sí, solo `GET`, por cliente y con la conexión ya existente |
| D-E1 | Qué hacer con cotizaciones y planes de pago | Soporte documental si existen; nada si no |

## 6. Fuera de este plan

- Los hallazgos del HLD §16 (A-1, M-1 a M-12). A-1 y M-4 conviene resolverlos antes de la ola D, porque más entidades por lote agravan una reversión incompleta.
- Red de radio (NMS), exportación y portabilidad (D12) y otras fuentes (ADR-111, propuesto).

## 7. Riesgos

- La ola 0 puede mostrar que un dato no existe en la fuente (autor de factura, `ticketId` en la tarea): esa brecha se cierra sin código.
- La ola A cambia la conciliación de lotes futuros; los ya conciliados no se recalculan salvo que la spec lo pida.
- La ola D multiplica las llamadas a UISP durante la promoción: con `concurrency: 1` en la cola (HLD M-6), un lote grande bloquea a los demás tenants más tiempo.
