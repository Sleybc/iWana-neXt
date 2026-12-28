# MOD00 — Centro de configuración del portal

**Versión:** 1.0 · **Estado:** Aprobado por el dueño el 2026-12-26 (§1 a §13) el 2026-12-27 (§14 y §15) y el 2026-12-28 (§16) · **Fecha:** 2026-12-26 · **Módulo:** MOD00
**Rector:** `docs/adrs/ADR-040-Configuracion-Control-Plane-Organizacion-Acceso.md` (D1), ADR-084, ADR-120
**Base:** contrato DS `2026-12-08-lenguaje-visual-unico-ds-contrato.md` §3.13, §3.18 · spec `2026-08-15-mod00-settings-priority-dynamic-design.md`
**Informe vivo:** `docs/informes/INFORME-MOD00-CONFIGURACION-CONTROL-PLANE-v1.0.md`
**Prototipo:** `docs/prototipo/prototipo_configuracion_final.html` (A y B quedan como antecedente)

## 1. Decisión

El dueño eligió el 2026-12-26 «A con lo mejor de B»:

- Base A: inicio con buscador, «Por resolver» e índice por área con el valor actual en cada fila.
- De B: «Antes → Después» con su efecto en todo formulario de reglas, y frase viva solo en facturación, duración de visitas y aprobación de compras. Se edita en la página, no en panel lateral.
- Sin permiso, la sección no se pinta. El candado queda solo para «Fijado por norma».
- Inventario queda fuera de la primera entrega (ADR-084). Usuarios, Comercial y Privacidad siguen además en el menú lateral.
- «Operaciones de campo» se funde con Horarios y calendario; `/dashboard/settings/field-operations` redirige a `/dashboard/settings/calendar`.

Configuración reúne la experiencia, no la propiedad de los datos (ADR-040 D1). Áreas, filas, valores y sinónimos se componen en el portal; no hay registro nuevo en el servidor.

## 2. Arquitectura de información

Entrar al inicio exige `settings.read`; las subpantallas abiertas por enlace directo solo piden el permiso de su fila, como hasta ahora. «Hoy»: **Sí** = hay pantalla; **Propuesta** = no entra en la primera entrega; **Ola 3** = diseñada en §14, pendiente del dueño. Rutas bajo `/dashboard`. Sin valor, la fila muestra solo su descripción.

| Área                    | Sección                             | Ruta actual                                            | Permiso de lectura                                                                     | Valor en la fila                       | Hoy                   | Sinónimos del buscador                                                       |
| ----------------------- | ----------------------------------- | ------------------------------------------------------ | -------------------------------------------------------------------------------------- | -------------------------------------- | --------------------- | ---------------------------------------------------------------------------- |
| Empresa                 | Datos de la empresa                 | `settings/organization`                                | `tenant.read`                                                                          | Nombre                                 | Sí                    | nit, razón social, dirección, contacto                                       |
| Empresa                 | Sedes                               | `settings/organization#sedes`                          | `organization.sites.read`                                                              | «N activas»                            | Sí                    | oficina, bodega, sucursal, punto de recaudo                                  |
| Empresa                 | Horarios y calendario               | `settings/calendar`                                    | `organization.hours.manage`                                                            | Días y horas, o «Sin horario definido» | Sí                    | festivos, jornada, cierre, atención, operaciones de campo                    |
| Empresa                 | Marca                               | `settings/branding`                                    | `tenant.read`                                                                          | «Logo cargado» / «Sin logo propio»     | Sí                    | logo, color, imagen, sello                                                   |
| Equipo y seguridad      | Usuarios                            | `users`                                                | `users.read`                                                                           | —                                      | Sí                    | personas, equipo, invitar, cuenta                                            |
| Equipo y seguridad      | Perfiles de acceso                  | `settings/access`                                      | `access.permissions.read` y `access.profiles.read`                                     | «N perfiles»                           | Sí                    | permisos, accesos, roles                                                     |
| Equipo y seguridad      | Verificación en dos pasos           | `settings/access#politicas-de-autenticacion`           | `tenant.read`, `access.permissions.read` y `access.profiles.read` (los de su pantalla) | «Obligatoria» / «Opcional»             | Sí                    | 2fa, mfa, contraseña, seguridad                                              |
| Equipo y seguridad      | Historial de cambios                | `actividad`                                            | `audit.logs.read`; exportar: `audit.logs.export`                                       | —                                      | Sí; exportar en ola 3 | auditoría, registro, actividad                                               |
| Clientes y ventas       | Catálogo comercial                  | `commercial`                                           | `commercial.catalog.read`                                                              | —                                      | Sí                    | precios, planes, servicios                                                   |
| Clientes y ventas       | Etiquetas de suscriptor             | `settings/subscriber-tags`                             | `crm.subscribers.tags.read`                                                            | «N etiquetas»                          | Sí                    | marcas, clasificar, filtrar                                                  |
| Clientes y ventas       | Reemplazos de catálogo              | `settings/rules?tab=compatibility`                     | `commercial.compatibility.read`                                                        | —                                      | Sí                    | sustitución, cambio de plan                                                  |
| Atención                | Tiempos de atención (SLA)           | `settings/service-times`                               | `assurance.sla_policies.read`; cambiar: `…manage`                                      | «N reglas» / «Sin plazos definidos»    | Ola 3                 | sla, pqr, plazo, respuesta, reclamos, quejas                                 |
| Campo                   | Plantillas de órdenes de trabajo    | `settings/work-templates`                              | `operations.execution_order_templates.read`; publicar: `…manage`                       | «N de 5 trabajos con plantilla»        | Ola 3                 | ot, instalación, mantenimiento                                               |
| Campo                   | Causas de visita no realizada       | sin pantalla                                           | por definir                                                                            | —                                      | Propuesta             | visita fallida, cliente ausente                                              |
| Campo                   | Duración de visitas                 | sin pantalla                                           | por definir                                                                            | —                                      | Propuesta             | agenda, programación, franja                                                 |
| Facturación e impuestos | Política de facturación             | `settings/billing`                                     | `billing.invoices.read`                                                                | «Anticipada · N días para pagar»       | Sí                    | mora, corte, suspensión, vencimiento, gracia, iva, prorrateo, prefijo, saldo |
| Facturación e impuestos | Impuestos                           | `settings/rules?tab=tax-catalog`                       | `taxation.read`                                                                        | «N impuestos»                          | Sí                    | iva, tributo, tarifa, retención                                              |
| Facturación e impuestos | Aplicación de impuestos             | `settings/rules?tab=tax-rules-app`                     | `taxation.read`                                                                        | —                                      | Sí                    | iva, estrato, exento, excluido                                               |
| Facturación e impuestos | Simulador                           | `settings/rules?tab=tax-simulator`                     | `taxation.simulate`                                                                    | —                                      | Sí                    | probar, cálculo, iva                                                         |
| Inventario y compras    | Productos, proveedores y bodegas    | `settings/inventory?tab=catalog\|suppliers\|locations` | `inventory.stock.read`; proveedores `inventory.purchasing.read`                        | —                                      | Propuesta (ADR-084)   | stock, equipos, almacén                                                      |
| Inventario y compras    | Aprobación de compras               | sin pantalla                                           | por definir                                                                            | —                                      | Propuesta             | montos, autorizar, órdenes de compra                                         |
| Red                     | Ajustes de red                      | `network/settings`                                     | `network.catalog.read`                                                                 | —                                      | Sí                    | router, ip, aprovisionamiento, monitoreo                                     |
| Comunicaciones          | Avisos y plantillas                 | sin pantalla                                           | por definir                                                                            | —                                      | Propuesta             | correo, sms, mora, recordatorio                                              |
| Comunicaciones          | Remitente e identidad en documentos | sin pantalla                                           | por definir                                                                            | —                                      | Propuesta             | firma, pdf, factura, logo                                                    |
| Datos y cumplimiento    | Importaciones                       | `settings/imports`                                     | cualquiera de `MIGRATION_PAGE_PERMISSIONS` (`migration-labels.ts`)                     | —                                      | Sí                    | migración, cargar, excel, csv                                                |
| Datos y cumplimiento    | Privacidad                          | `privacy`                                              | `privacy.read`                                                                         | —                                      | Sí                    | habeas data, datos personales, consentimiento                                |
| Datos y cumplimiento    | Conservación de datos               | `settings/retention`                                   | `privacy.read` (solo consulta)                                                         | —                                      | Ola 3                 | retención, borrado, archivo                                                  |

Reglas de composición:

- Cada valor sale de un endpoint existente. Sin el permiso de la fila no se llama y la fila no se pinta. Área sin filas, no se pinta.
- Caché de 60 s en el portal; se invalida al guardar esa sección. Cada fila carga y falla por su cuenta.
- Ámbar solo para un valor que falta o para verificación «Opcional»; «Obligatoria» va neutro. El ámbar lleva icono de alerta y «Pendiente:» para lector: no depende del color.
- El valor no lleva PII ni recuentos sin fuente: no hay «personas sin verificar» ni «solicitudes abiertas»; Simulador, Historial y Conservación no tienen valor.
- Tiempos de atención: hoy solo listar y crear; editar y desactivar es propuesta. El plazo de PQR (15 días hábiles, Resolución CRC 5050 de 2016, artículo 2.1.24.3) se muestra como «Fijado por norma».
- Conservación: solo consulta en la ola 3 (§14.4); el servidor solo permite alargar.

## 3. Inicio y estados

Orden: cabecera «Configuración», buscador, «Por resolver», índice. Índice en 2 columnas desde 700 px (1 columna entre 1024 y 1279 por el menú lateral). Bajo 640 px las áreas se pliegan; abre las que tienen pendientes.

**«Por resolver».** Enmienda a la spec 2026-08-15: muestra **todos** los motivos activos, no solo el primero, en el orden de sus reglas. Siguen los cinco motivos del servidor, sin cantidades (§2 de esa spec no cambia) y con su copy de §4. Máximo cuatro a la vez, porque los dos de verificación se excluyen. Un motivo solo se pinta si la sesión ve su sección. Sin pendientes, con `UNKNOWN` o con error del endpoint, el panel no se pinta; con `PARTIAL`, muestra los conocidos. Privacidad no aporta pendientes. Bajo 640 px cada pendiente es título y flecha, con objetivo de 44 px.

| Estado               | Comportamiento                                                                                                                                                                                                                                                                                                       |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Carga                | Las filas se pintan de inmediato; cada valor tiene su esqueleto y texto «Cargando valor» para lector de pantalla. Subpágina: esqueleto con forma de contenido; el marco permanece                                                                                                                                    |
| Fuente caída         | Solo esa fila queda sin valor (muestra su descripción). Subpágina: «No pudimos cargar esta sección» + «Reintentar»                                                                                                                                                                                                   |
| Vacío                | Sin ninguna sección permitida: el menú no pinta «Configuración» y la ruta muestra `StatusPage forbidden` (§3.18)                                                                                                                                                                                                     |
| Sin permiso por URL  | `StatusPage forbidden` dentro del layout, sin `aria-current`                                                                                                                                                                                                                                                         |
| Solo lectura         | Aviso neutro «Solo puedes consultar esta configuración / Tu cuenta no incluye el acceso para cambiarla. Pídelo a una persona administradora.», controles deshabilitados, sin pie de guardado                                                                                                                         |
| Guardado             | Alerta de éxito arriba en región `role="status"` persistente; el foco sigue en «Guardar cambios» (§3.13)                                                                                                                                                                                                             |
| Error al guardar     | «No se pudo guardar <la entidad>»; conserva lo escrito                                                                                                                                                                                                                                                               |
| Conflicto de edición | «Otra persona cambió esta política mientras la editabas. No guardamos nada…» + «Cargar la versión actual», que trae lo vigente y reaplica encima los campos que la persona había cambiado; el resumen compara contra esa versión. El foco va a la alerta. Hoy solo facturación lo detecta (`BILLING_POLICY_CHANGED`) |
| Sin resultados       | «Sin resultados para «…»», chips IVA, mora, logo, festivos, verificación y «Ver toda la configuración»                                                                                                                                                                                                               |

Horarios no tiene solo lectura (sus lecturas exigen `organization.hours.manage`), ni Importaciones: sin la clave, no se pintan. En las demás, sin la clave de cambio de su módulo se aplica solo lectura.

## 4. Buscador

- Busca sobre nombre, área y sinónimos, por inicio de palabra, sin tildes ni mayúsculas. Solo sobre secciones permitidas.
- Placeholder: «Buscar: IVA, mora, logo, festivos…». Coincidencias por nombre primero; por sinónimo muestran «coincide con «…»», salvo `2fa` y `mfa`, que son internos y nunca se escriben en pantalla.
- Teclado: flecha abajo al primer resultado, flechas entre filas, Enter abre el primero, Escape limpia. El conteo se anuncia en `role="status"`.

## 5. Subpáginas, retorno y foco

> §16 (aprobada el 2026-12-28) reemplaza el raíl por un selector de grupo y pestañas; donde esta spec diga «raíl», manda §16.

- `SettingsLayout` de §3.18: «‹ Configuración» en todos los anchos (con «Volver a » para lector), selector de grupo y pestañas (§16), columna de 768 px.
- Al navegar, el foco va al título (`tabIndex -1`, `outline-none`); en la primera carga no se mueve el foco. «‹ Configuración» y el retorno del navegador vuelven al inicio con foco en su título; recomendado: restaurar la búsqueda y la posición.
- Con cambios sin guardar, selector, pestañas, «‹ Configuración», menú principal y cierre de pestaña pasan por `useLeaveGuard` («¿Salir sin guardar?» · «Seguir editando» / «Salir sin guardar»).
- «Último cambio: <fecha larga>» solo si la fuente lo da; la persona, solo si hay fuente verificada.

## 6. «Antes → Después» y frase viva

**Antes → Después** vive en el resumen del pie, sobre «Guardar cambios», y aparece solo con cambios: `<campo>: <antes> → <después>` por cada campo, más una línea de efecto (y la del prefijo, si cambia). Bajo el efecto va el error de validación; con error o sin cambios, «Guardar cambios» queda `aria-disabled`. El pie es fijo solo mientras hay cambios y su resumen se desplaza si pasa del 28 % del alto.

| Formulario y cambio                                                                                           | Efecto                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Facturación: cobro, anticipación, plazo, gracia, corte, prorrateo, primer periodo, aprobación o saldo a favor | Se aplicará a los periodos que se generen desde ahora. Los borradores y las facturas emitidas conservan sus condiciones, y los contratos con condiciones propias mantienen las suyas. |
| Facturación: generación automática u hora                                                                     | Rige el proceso diario desde ahora.                                                                                                                                                   |
| Facturación: prefijo                                                                                          | El prefijo se usará en las próximas facturas que emitas, incluidos los borradores.                                                                                                    |
| Horarios de la empresa o de una sede                                                                          | Se usará al programar visitas desde ahora; las ya programadas no se mueven.                                                                                                           |
| Horario de la empresa, si se abre el sábado (línea aparte)                                                    | Abrir el sábado acorta los plazos de las PQR abiertas.                                                                                                                                |
| Verificación en dos pasos, al exigirla                                                                        | Quien no la tenga deberá configurarla. Las sesiones abiertas sin ella se cerrarán en unos minutos, también la tuya.                                                                   |
| Verificación en dos pasos, al dejar de exigirla                                                               | Quien ya la configuró la seguirá usando; podrá quitarla si su cuenta no la exige.                                                                                                     |
| Marca                                                                                                         | Se verá en el ingreso y en el portal. Facturas, documentos y correos no usan tu logo.                                                                                                 |

Los efectos se comprobaron en el servidor el 2026-12-26 (bloque 2F: `billing-generation.service.ts:462-600`, `billing-generation.processor.ts`, `billing-documents.service.ts:562-575`, `schedule-events.service.ts`, `pqr-deadline-shorten.service.ts:40-52`, `auth.service.ts:755,939`, `pdf-branding.ts:66`). Si cambian campos de varias filas, se muestra una línea por fila. «También la tuya» solo aparece si la persona no la tiene configurada; si ese dato no está en la sesión, se omite. Los textos de la ola 3 (tiempos de atención, duración de visitas y compras) los confirma 3U.

**Ayudas que hoy prometen de más** y se corrigen en 2B y 2C:

- «Habilitar corte programado» y «Monto mínimo impago para corte» se retiran de la pantalla (dueño, 2026-12-27): no cortan ningún servicio. Lo guardado se conserva y se envía sin cambios; vuelven cuando exista el corte automático, que se define en MOD14.
- «Días hábiles para PQR» en Datos de la empresa: solo abrir el sábado acorta plazos abiertos; cambiar sus horas o cerrarlo no los altera.

**Horario heredado:** una sede sin horario propio muestra el de la empresa y se compara contra él; guardar envía la semana completa. Si el horario de la empresa no carga, la sede no se edita. **Imágenes de Marca:** se guardan al subirlas o eliminarlas, sin pasar por el resumen; lo demás que esté sin guardar se conserva.

**Frase viva:** una por panel, encima de sus campos; se reescribe al editar y subraya el valor cambiado (no depende del color). No es región viva: el cambio lo anuncia el mensaje del pie («N cambios sin guardar»).

- **Periodo:** «Cobramos {por anticipado | al final del periodo}. Un primer periodo incompleto se calcula por {días calendario reales | mes comercial de 30 días} y {va en una factura separada | se une al siguiente}.»
- **Vencimiento, corte en día fijo del ciclo:** «El pago vence el día anterior al corte de cada ciclo.» El plazo solo cuenta en cobros tardíos.
- **Vencimiento, corte por plazo:** «El cliente tiene {N días} para pagar; la fecha de corte queda {N días} después.» (mínimo 1 día). Si la empresa tiene guardado el corte programado como inactivo, en los dos modos: «No se guarda fecha de corte.»
- **Emisión:** «Las facturas mensuales {se generan solas N días antes de que empiece {el periodo, si se cobra por anticipado | el siguiente, si se cobra al final}, a las HH:00 | se generan a mano} y {quedan en borrador | se emiten sin revisión, salvo que falten datos del cliente}. El saldo a favor {se aplica solo | no se aplica solo}. Numeración con prefijo {XX}.» Si se generan a mano, añade al final: «La primera factura se crea al activar el contrato.»

Con 0 días dice «el día en que empieza». El criterio es el de `computeGenerationDate` y `computeDueAndCutoff` (`packages/shared/src/calendar/billing-calendar.ts`).

## 7. Anclas rotas

`#sedes` y `#horario-base` son destinos de la spec 2026-08-15 y no existen en el portal. La primera entrega añade `id="sedes"` en la sección de sedes e `id="horario-base"` en el horario de empresa, con foco en su encabezado y margen para la cabecera fija.

## 8. Criterios de aceptación

- **CA-1** Cada fila y área se pinta solo con su permiso de §2 y sin él no hay petición; no queda ningún candado por permiso.
- **CA-2** El fallo de una fuente deja sin valor solo su fila; el resto sigue usable.
- **CA-3** Ninguna fila muestra un valor sin fuente; una segunda visita dentro de 60 s no repite peticiones.
- **CA-4** «Por resolver» muestra todos los motivos activos de sección permitida, con el copy vigente y sin cantidades.
- **CA-5** `iva`, `mora` y `festivos` encuentran sus secciones; `2fa` y `mfa` encuentran la verificación sin que esos términos aparezcan en pantalla.
- **CA-6** «‹ Configuración», selector y pestañas según §16; al navegar el foco va al título y salir con cambios pide confirmación.
- **CA-7** Todo formulario de reglas muestra «Antes → Después» y efecto antes de guardar; la frase viva existe solo en los tres casos de §1.
- **CA-8** En solo lectura no hay control editable ni pie de guardado.
- **CA-9** El conflicto de facturación conserva lo escrito, no guarda y enfoca la alerta.
- **CA-10** `field-operations` redirige a `calendar`; `#sedes` y `#horario-base` llevan a su sección.
- **CA-11** A 390, 768 y 1440 px, en claro y oscuro: sin desplazamiento horizontal, contraste AA, objetivos de 44 px y foco visible.
- **CA-12** La primera entrega no muestra ninguna fila marcada «Propuesta».
- **CA-13** Donde el prototipo difiera, manda esto: la pestaña activa queda a la vista; en solo lectura los interruptores se ven deshabilitados; el contador móvil de cada área muestra solo sus pendientes, con nombre accesible; «Guardar cambios» inhabilitado dice por qué, también tras un conflicto; el aviso de solo lectura dice «Tu cuenta no incluye el acceso para cambiarla».

## 9. Primitives y contratos

| Pieza                    | Primitive de `@iwana/ui`                                         | Contrato nuevo                         |
| ------------------------ | ---------------------------------------------------------------- | -------------------------------------- |
| Rejilla, raíl, índice    | `SettingsLayout` (§3.18, por construir), `PageHeader`, `Panel`   | Área plegable                          |
| Fila con valor           | `ListRow`                                                        | Ranura de valor con su estado de carga |
| Buscador, sin resultados | `ListToolbar`, `EmptyState`                                      | —                                      |
| «Por resolver»           | `Panel`, `ListRow`, `Button`                                     | —                                      |
| Campos                   | `Input`, `Select`, `Switch`, `FormField`                         | —                                      |
| Frase viva               | —                                                                | `LiveSentence`                         |
| Antes → Después          | `FormActionBar` (`summary`)                                      | `ChangeSummary`                        |
| Salida, avisos, acceso   | `useLeaveGuard`, `Alert`, `Badge`, `StatusPage`, `SkeletonBlock` | Valor «Fijado por norma»               |

Contratos de datos (sr-backend):

- `GET /api/v1/configuration/settings-priority` devuelve hoy un solo `item`; CA-4 exige una lista ordenada `items`. Conserva guards, claves, `evaluation` y `unknownSources`.
- Confirmar que los listados existentes dan el total de sedes activas, perfiles, etiquetas e impuestos sin descargar el detalle.

## 10. Enmiendas pedidas

A **ds-owner**, sobre §3.18:

1. Índice también desde `xl` en `/dashboard/settings` (hoy: «desde `xl` no hay índice» y se muestra la primera sección).
2. Áreas: Empresa · Equipo y seguridad · Clientes y ventas · Atención · Campo · Facturación e impuestos · Inventario y compras · Red · Comunicaciones · Datos y cumplimiento (hoy: Empresa · Accesos · Operación · Facturación · Cuenta).
3. Índice en dos columnas y áreas plegables bajo 640 px.
4. Componentes nuevos de §9.
5. La pantalla, el raíl y el retorno se llaman «Configuración», como el menú lateral y el buscador global (hoy: «Ajustes»).

A la spec 2026-08-15: varios motivos a la vez (§3). Su §1 («única recomendación») y §6.2 quedan reemplazados en el inicio de Configuración.

## 11. Fuera de alcance

Inventario y todo lo marcado «Propuesta»; contratos de datos de esas propuestas; cambios de permisos o del menú lateral; rediseño interno de Usuarios, Comercial, Privacidad, Red, Importaciones e impuestos.

## 12. No verificado

- Totales y filtro «activas» de los listados usados como valor de fila.
- Que Marca e Historial respeten hoy, en su pantalla, el permiso de la tabla.
- Persona del «Último cambio» (§3.18, riesgo 36) y detección de conflicto fuera de facturación.
- Pantallas y permisos de las filas «por definir».
- Lector de pantalla y prueba con usuarios sobre el prototipo.

## 13. Veredicto de `ds-owner` y enmienda para el contrato visual

**2026-12-26: aprobado con cambios; no aditiva en §3.18.** Se integra en el contrato en el bloque 1B del plan, con la siguiente versión libre (la 2.67 si nadie la usó). Sin tokens ni valores de marca nuevos. Donde §9 difiera, manda esto.

- **Rótulo:** donde §3.18 dice «Ajustes», se lee «Configuración».
- **Índice:** `/dashboard/settings` lo muestra en todos los anchos, sin raíl ni redirección a la primera sección. Dos columnas (`columns-*`, `break-inside-avoid`, orden del DOM = lectura) desde 700 px; una entre 1024 y 1279.
- **Áreas:** las diez de §2, en ese orden. Sin filas no se pintan.
- **Plegado bajo 640 px:** `Card` con `h2`; dentro, botón `sm:hidden` (`aria-expanded`, `aria-controls`, 44 px) y texto `max-sm:hidden`; cerrado, el cuerpo lleva `max-sm:hidden`. Abierta = elección de la persona o, sin ella, si tiene pendientes. Pieza local, sin `Disclosure`.
- **Primera entrega:** `SettingsLayout` (subpáginas; raíl desde `xl`). `SettingsSection`, `SettingRow`, `PermissionEditor` y comparador no entran. El título de sección es el `h1` (`PageHeader`). Los ítems pueden ir sin icono.

```ts
// @iwana/ui
interface SettingsLayoutProps {
  areas: readonly {
    id: string;
    label: string;
    items: readonly { id: string; label: string; href: string }[];
  }[];
  activeItemId?: string; // sin él, ningún aria-current
  homeHref: string; // «‹ Configuración», bajo xl
  navLabel?: string; // 'Configuración'
  linkComponent?: React.ElementType; // 'a'
  contentWidth?: 'form' | 'wide'; // 'form'
  children: React.ReactNode;
}

interface ChangeSummaryProps {
  items: readonly { id: string; label: string; before: string; after: string }[];
  effect?: string;
  error?: string;
  errorId: string;
}

// FormActionBar, aditivo
summary?: React.ReactNode; // encima de los botones
pinned?: boolean; // por defecto true; false = en flujo

// Locales del portal
interface SettingsIndexRowProps {
  href: string;
  label: string;
  description: string;
  value?:
    | { status: 'loading' }
    | { status: 'ready'; text: string; tone?: 'default' | 'attention' };
}

interface LiveSentenceProps {
  parts: readonly (string | { value: string; changed?: boolean })[];
}
```

- **Ancho (2026-12-26):** `SettingsLayout` admite `contentWidth` (defecto `'form'`, 768 px; `'wide'`, sin tope, en Marca, Horarios, Perfiles de acceso y Reglas) y declara `@container/settings` en la columna. La maqueta de esas pantallas responde a ese contenedor. En Impuestos, Aplicación de impuestos y Reemplazos, bajo 768 px de columna (896 px en Impuestos, que a 864 px desborda), la tabla pasa a tarjetas con sus acciones visibles. En Horarios, los paneles van en una columna bajo 1152 px de contenedor y «Cambios puntuales» usa tarjetas cuando no caben sus acciones: con el raíl, a 1440 px, son una columna y tarjetas.
- **Fila:** `ListRow asChild size="lg"`, `min-h-14`, chevron. Sin `value` o con la fuente caída muestra la descripción. `loading`: `SkeletonBlock` y `sr-only` «Cargando valor». `attention`: `warning-700` / `warning-400`, icono y `sr-only` «Pendiente:».
- **ChangeSummary:** título «Antes → Después»; `dl` con `del`/`ins`, flecha `aria-hidden` y `sr-only` «antes»/«ahora»; `rounded-xl bg-iwana-surface-soft dark:bg-dark-surface-3`. Lista y efecto: `max-h-[28dvh]`, desplazables, `tabIndex={0}`, grupo nombrado. El error va fuera del desplazamiento, en `role="alert"` siempre montado. Sin cambios no se ve.
- **Pie:** `message` anuncia «N cambios sin guardar». `pinned={dirty}` si el formulario es la página (Facturación, Marca, con `FormPage`); `pinned={false}` si es un panel que la comparte con otros (Horarios, Verificación en dos pasos). Con alto menor de 480 px no se fija. Sin cambios o con error: `aria-disabled`, atenuado, `aria-describedby`, y se bloquean clic y envío. Dentro de `SettingsLayout`, desde `xl`: `xl:mx-0 xl:rounded-2xl xl:border xl:px-4`.
- **LiveSentence:** `p` en `surface-soft`, valores en `strong`, el cambiado con subrayado de 2 px.
- **Fijado por norma:** `Badge neutral` con candado `aria-hidden`, texto «Fijado por norma» y la fuente visible junto a él. La primera entrega no la usa.
- **Solo lectura:** campos `readOnly`; `Switch` y `Select` `disabled`; sin pie.
- **Pruebas mínimas:** layout sin activo, con activo a la vista y retorno bajo `xl`; área que abre con pendientes tardíos sin pisar la elección; fila sin valor, en carga, lista y con atención, y nombre largo a 390 px; resumen vacío, con cambios y con error anunciado; barra sin props nuevas sin cambio, Enter que no guarda con error y `--bar-h` que incluye el resumen.

## 14. Ola 3

**Estado:** Aprobado por el dueño el 2026-12-27, con las recomendaciones de §14.8.
**Prototipo:** `docs/prototipo/prototipo_configuracion_ola3.html` (datos ficticios).
**Alcance:** capacidades que el servidor ya tiene. Fuera: causas de visita no realizada, duración de visitas, aprobación de compras, avisos y remitente.

### 14.1 Común a las cuatro pantallas

| Estado       | Comportamiento y texto                                                                                                                                                                                                            |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Carga        | Esqueleto con forma de contenido y «Cargando» para lector; el marco permanece                                                                                                                                                     |
| Error        | «No pudimos cargar {las reglas \| las plantillas \| los plazos \| el historial}» · «Revisa la conexión e intenta de nuevo.» · «Reintentar»                                                                                        |
| Solo lectura | Tiempos y plantillas: «Solo puedes consultar esta configuración» · «Tu cuenta no incluye el acceso para cambiarla. Pídelo a una persona administradora.» Sin botones de cambio. Conservación es de consulta para todos: sin aviso |
| Sin lectura  | La fila no se pinta; por dirección directa, `StatusPage forbidden`                                                                                                                                                                |
| Cambios      | Tiempos y plantillas: `ChangeSummary` («Antes → Después» + efecto) antes de confirmar; guarda de salida si hay cambios                                                                                                            |

Los tres primeros puntos de §5 (retorno, foco y título) se aplican igual. Piezas de `@iwana/ui`: `SettingsLayout`, `PageHeader`, `Panel`, `Table`, `Badge`, `Alert`, `EmptyState`, `StatusPage`, `SkeletonBlock`, `Dialog`, `ConfirmDialog`, `FormActionBar` con `ChangeSummary`, `Input`, `Select`, `Checkbox`, `DatePicker`, `Toast`; `useLeaveGuard` del portal. No falta ninguna.

### 14.2 Tiempos de atención

**Para qué:** fijar en cuánto se responde y se resuelve cada caso. **Quién:** ver, `assurance.sla_policies.read`; cambiar, `assurance.sla_policies.manage` (por defecto, solo administración).

**Flujo:** tabla «Reglas activas» (el listado trae solo las activas), ordenada por precedencia → «Agregar regla» o «Cambiar» → diálogo (tipo, prioridad, primera respuesta, solución en minutos u horas) → «Crear regla» o «Guardar cambios». Desde «Cambiar», «Desactivar regla» con confirmación. Tipo y prioridad no se editan: se desactiva y se crea otra. Tope por plazo: 525.600 minutos (un año).

| Elemento    | Texto literal                                                                                                                                                                                                                                 |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Descripción | Cuánto tarda la empresa en responder y en resolver cada caso de soporte. Se cuentan horas corridas, incluidas noches, domingos y festivos.                                                                                                    |
| Precedencia | Si varias sirven para un caso, gana la primera de la lista: tipo y prioridad, solo tipo, solo prioridad y «Todos los demás casos».                                                                                                            |
| Vacío       | Aún no hay tiempos de atención · Los casos se registran sin plazo de respuesta ni de solución. · Crear la primera regla                                                                                                                       |
| Hueco       | Hay casos sin plazo · Sin regla propia: prioridad {lista}. Agrega una regla para «Todos los demás casos».                                                                                                                                     |
| Errores     | Escribe un número mayor que cero. · El plazo no puede pasar de un año (8.760 horas). · La solución no puede ser menor que la primera respuesta. · Ya hay una regla activa para esos casos. Cambia esa regla.                                  |
| Efecto      | Se aplica a los casos que se registren desde ahora. Un caso abierto conserva sus plazos, salvo que le cambien la prioridad: entonces se recalculan con la regla vigente, desde su registro.                                                   |
| Desactivar  | ¿Desactivar esta regla? · Los casos nuevos usarán la siguiente regla que les sirva; si no hay, quedarán sin plazo. Los casos ya registrados conservan sus plazos.                                                                             |
| PQR (fijo)  | 15 días hábiles para responder. · Resolución CRC 5050 de 2016, artículo 2.1.24.3. Se cuenta desde el día hábil siguiente a la presentación. Las reglas de arriba no se aplican a las PQR: hoy no tienen un plazo propio de primera respuesta. |
| Conflicto   | Otra persona cambió esta regla · No guardamos nada. Revisa la regla vigente.                                                                                                                                                                  |

Verificado: una PQR no toma ningún plazo de las reglas (`tickets.service.ts:345-375`); los casos abiertos guardan sus fechas y solo se recalculan al cambiar la prioridad (`:1040-1056`); los minutos son corridos (`sla.service.ts`, `calculateDeadlines`). El tipo «PQR» no se ofrece.

Descartado: barra de guardado de página (cada regla se guarda sola), horas hábiles, semáforo configurable, borrar reglas.

### 14.3 Plantillas de órdenes de trabajo

**Para qué:** decir qué hay que registrar para cerrar cada tipo de trabajo. **Quién:** ver, `…execution_order_templates.read`; publicar, `…manage` (por defecto, NOC).

**Flujo:** una fila por tipo de trabajo (Instalación, Soporte, Visita técnica, Mantenimiento, Retiro) → «Cambiar» o «Crear» → formulario precargado con la versión en uso → «Publicar cambios» → confirmación. Sin borradores ni número de versión que elegir; el portal crea la versión y la publica.

| Elemento        | Texto literal                                                                                                                                                                                                                                                 |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Descripción     | Qué debe registrar el equipo técnico para poder cerrar cada tipo de trabajo.                                                                                                                                                                                  |
| Fila con y sin  | {nombre} · versión {n} · publicada el {fecha} · {n} requisitos obligatorios / Sin plantilla. Las órdenes que se creen así no se pueden cerrar.                                                                                                                |
| Editor          | Versión {n} en uso. Al publicar se crea una versión nueva; las anteriores no se modifican. / Todavía no hay plantilla para este trabajo.                                                                                                                      |
| Campos          | Nombre · Requisito · Qué se registra · Obligatorio · Quitar · Agregar requisito · Máximo 50 requisitos.                                                                                                                                                       |
| Qué se registra | Actividad: instalación, configuración, prueba, nota de campo o novedad · Foto · Documento · Firma del cliente                                                                                                                                                 |
| Conservado      | Material · Se conserva como está (sin editar ni quitar; lo copia el servidor). Un Dato o una Medición obligatorios heredados pasan a opcionales al publicar; se avisa: «Estos requisitos quedaron opcionales porque hoy impedían cerrar la orden: {nombres}.» |
| Errores         | Escribe el nombre de la plantilla. · Deja al menos un requisito obligatorio. · Escribe el nombre de cada requisito.                                                                                                                                           |
| Efecto          | Se aplica a las órdenes que se creen desde ahora. Las órdenes abiertas conservan la plantilla con la que se crearon.                                                                                                                                          |
| Confirmación    | ¿Publicar la plantilla de {trabajo}? · Publicar                                                                                                                                                                                                               |
| Conflicto       | Otra persona publicó una versión mientras editabas · No publicamos nada. Lo que escribiste sigue aquí; carga la versión en uso para compararla.                                                                                                               |

Verificado: una versión publicada no se edita; la orden congela una copia al crearse (`execution-orders.service.ts:1650-1727`); sin copia, el cierre falla (`:2638-2646`). **Dato y Medición no se ofrecen:** el servidor los evalúa siempre como vacíos (`:945-951`) y uno obligatorio bloquearía el cierre para siempre. Material, aceptación y servicio certificado se muestran y se copian tal cual. La firma usa la clave reservada `CUSTOMER_SIGNATURE`.

Descartado: retirar plantillas (deja órdenes sin poder cerrarse), varias plantillas por trabajo, fecha de vigencia y catálogos de motivos (el servidor no los aplica), reordenar requisitos.

### 14.4 Conservación de datos (solo consulta)

**Para qué:** ver cuánto se conserva cada tipo de dato. **Quién:** `privacy.read`. En esta ola no se cambia nada desde la pantalla. Dato de permisos: `privacy.manage` lo tienen administración y el Oficial de protección de datos; el acceso estándar de auditoría excluye ambas claves de privacidad (`access-control.constants.ts:2239-2250`).

**Flujo:** abrir y leer la tabla («Qué se guarda», «Plazo»). No se muestran citas legales: el servidor no las entrega como dato presentable.

| Código (no visible)                            | Nombre visible                                      | Se cuenta desde                                                               | Plazo sembrado | Referencia interna  |
| ---------------------------------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------- | -------------- | ------------------- |
| `IDENTIFICACION_DIRECCION_CONTRATO_SUSCRIPTOR` | Identificación, dirección y contrato del suscriptor | que termina el último contrato                                                | 5              | ADR-094 D7          |
| `FACTURACION_SOPORTES_CONTABLES`               | Facturas y soportes contables                       | el último asiento o documento                                                 | 10             | ADR-094 D7          |
| `PQR_SOPORTES`                                 | Peticiones, quejas y reclamos (PQR)                 | que se notifica la respuesta o, si no hay constancia, desde la respuesta      | 3              | ADR-104 E1 (`:33`)  |
| `SOLICITUDES_TITULAR`                          | Solicitudes sobre datos personales                  | que se resuelve la solicitud                                                  | 5              | ADR-104 E2          |
| `PROSPECTO_SIN_CONTRATO`                       | Interesados que no firmaron contrato                | que se descarta                                                               | 2              | ADR-094 D7          |
| `AUTORIZACIONES_EVIDENCIA`                     | Autorizaciones de datos y su prueba                 | que se suprime el último dato de la persona                                   | 5              | ADR-094 D7          |
| `SOPORTE_ESTRATO`                              | Soporte del estrato                                 | El mismo plazo de las facturas: se cuenta desde el último documento facturado | 10             | ADR-094 D7 (`:171`) |
| `LOGS_IP_CONEXION`                             | Registros de conexión a internet                    | Plazo pendiente de concepto jurídico                                          | Sin definir    | ADR-094 D7, H13     |

| Elemento    | Texto literal                                                                        |
| ----------- | ------------------------------------------------------------------------------------ |
| Descripción | Cuánto tiempo se conserva cada tipo de dato.                                         |
| Alcance     | Esta lista no cubre el expediente de vinculación ni el historial de actividad.       |
| Sin uso     | Hoy ningún proceso automático usa este plazo. (autorizaciones y estrato)             |
| Vacío       | No hay plazos de conservación · Escribe a soporte: esta lista la prepara el sistema. |

El expediente de vinculación tiene su propia regla (ADR-094 D7, enmienda 1.1).

**Descartado por ahora: alargar un plazo.** Es irreversible, varias categorías esperan concepto jurídico y la política publicada no coincide con el catálogo en interesados sin contrato. Para retomarlo se necesita máximo en el servidor, motivo de lista cerrada, bloqueo de fila con `expectedYears`, auditoría con antes y después y visto de Jurídica.

### 14.5 Exportación del historial

**No es una pantalla nueva:** es la acción «Exportar» en «Historial de actividad» (`/dashboard/actividad`, fuera de las pestañas), para no duplicar el listado. **Quién:** `audit.logs.export` (por defecto, solo administración; auditoría queda fuera a propósito).

**Flujo:** «Exportar» → diálogo con «Desde» y «Hasta» (mes en curso por defecto; si el listado ya tiene filtros, se heredan) → descarga.

| Elemento   | Texto literal                                                                                                                                                                                |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Diálogo    | Exportar el historial · Se descarga un archivo CSV con hasta 5.000 registros, del más reciente al más antiguo.                                                                               |
| Aviso      | El archivo contiene datos personales · Incluye el nombre de quien hizo cada acción y el identificador de cada registro. Guárdalo en un lugar seguro y compártelo solo con quien lo necesite. |
| Errores    | La fecha inicial no puede ser posterior a la final. · No pudimos exportar. Intenta de nuevo.                                                                                                 |
| Completo   | Descargamos el archivo                                                                                                                                                                       |
| Incompleto | El archivo quedó incompleto · Trae solo los 5.000 registros más recientes del periodo. Elige un periodo más corto.                                                                           |

**Decidido (D2):** el archivo de la empresa sale sin dirección IP (la pantalla tampoco la muestra, contrato §3.26); el de plataforma no cambia. Hoy lleva fecha en UTC, códigos de acción y entidad, identificadores, nombre de quien actuó e IP (`audit-export.helper.ts`). Con el portal en el mismo origen, el aviso de archivo incompleto (`X-Export-Truncated`) se puede leer. Piezas: §3.34 del contrato describe `ExportButton` y `ExportDialog`, sin construir; bastan `Dialog` y `DatePicker`.

Descartado: elegir columnas o formato, exportaciones programadas, envío por correo.

### 14.6 Lo que falta en el servidor (bloque 3A)

| Pantalla     | Requisito                                                                                                                                                                                                              | Migración |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| Conservación | El listado falla hoy: `LOGS_IP_CONEXION` se siembra con 0 (`146_privacy_module.ts:653`) y el contrato exige positivo (`schemas/privacy/retention.ts:6`). Aceptar 0 en lectura, con prueba sobre lo sembrado            | No        |
| Conservación | Máximo de años en el `PATCH`, que ya está activo: con miles de años el cálculo de fechas lanza error                                                                                                                   | No        |
| Exportación  | Neutralizar fórmulas, como `apps/portal/src/components/users/users-export.ts:108-111`                                                                                                                                  | No        |
| Exportación  | `@Throttle` de 10 por minuto o menos y `no-store`                                                                                                                                                                      | No        |
| Exportación  | Auditar con `LIST_ACCESS` y `logWithin`, como `users.service.ts:638-662`; si no se audita, no sale el archivo                                                                                                          | No        |
| Exportación  | Límites de fecha en hora de Colombia, sin IP, con BOM, nombres legibles y sin línea de aviso                                                                                                                           | No        |
| Plantillas   | Zod estricto por tipo; al menos un obligatorio, claves únicas y máximo 50; Dato y Medición nunca obligatorios; las mismas reglas en los `POST` actuales                                                                | No        |
| Plantillas   | Publicar en una operación desde `basedOnVersionId` (el servidor copia Material, aceptación y servicio certificado), con bloqueo por empresa y tipo de trabajo y auditoría propia; el listado entrega la versión en uso | No        |
| Tiempos      | `PATCH` con `expectedUpdatedAt`, 404 y 409; enumerados, sin PQR, tope de 525.600 y solución no menor que la respuesta; auditoría con antes y después; listado de reglas activas                                        | No        |
| Tiempos      | Índice `UNIQUE NULLS NOT DISTINCT … WHERE is_active`, con limpieza previa de duplicados y `down` reversible                                                                                                            | Sí        |
| Las cuatro   | Pruebas: 403 sin permiso, 404 con id de otra empresa y carrera donde haya bloqueo                                                                                                                                      | No        |

### 14.7 Criterios de aceptación

14. Sin permiso de lectura, ninguna fila de la ola 3 se pinta ni llama a su endpoint; sin permiso de cambio, no hay botones de cambio.
15. Las cuatro pantallas cumplen la tabla de 14.1 y no desbordan a 390 ni a 1280 px, en claro y oscuro, con objetivos de 44 px.
16. Tiempos: solo se listan reglas activas, por precedencia, y se avisa qué prioridades quedan sin plazo.
17. Tiempos: no se guarda con plazos en cero o mayores de un año, solución menor que la respuesta o regla activa repetida; el servidor rechaza lo mismo.
18. Tiempos: la PQR se muestra «Fijado por norma», sin control de edición, y no aparece como tipo.
19. Plantillas: publicar crea una versión nueva en una sola operación y no altera las órdenes existentes.
20. Plantillas: no se publica sin un requisito obligatorio ni con más de 50; no se ofrecen Dato ni Medición; Material, aceptación y servicio certificado se conservan sin cambios.
21. Plantillas: salir con cambios muestra «¿Salir sin guardar?».
22. Conservación: es de solo consulta; muestra nombres y nunca códigos ni citas legales, y la categoría sin plazo dice «Sin definir».
23. Conservación: el listado carga con lo sembrado (incluido el plazo 0) y se ven las líneas de alcance y de «sin proceso automático».
24. Exportación: la acción solo existe con `audit.logs.export`; con fechas invertidas no descarga; el archivo no lleva IP y la descarga queda auditada.
25. Exportación: si el servidor indica archivo incompleto, se muestra el aviso de 14.5; el texto de datos personales nombra lo que el archivo trae.

### 14.8 Decisiones del dueño (2026-12-27)

| #   | Decisión                             | Resultado                       |
| --- | ------------------------------------ | ------------------------------- |
| D1  | Conservación en esta ola             | Solo consulta                   |
| D2  | Dirección IP en el archivo exportado | Fuera del archivo de la empresa |

**Pendiente de Jurídica:** la política publicada (`docs/legal/POLITICA-TRATAMIENTO-IWANA-v1.md:216`) dice que los datos de interesados sin contrato se guardan hasta atender su solicitud, salvo autorización comercial; el catálogo fija 2 años.

**Orden de construcción (AI-EM-ARCH):** Conservación y Exportación, Tiempos, Plantillas.

**Reglas añadidas durante la construcción (2026-12-27):**

- Un caso registrado con una regla inactiva, ajena o inexistente toma la regla que le corresponda, no queda sin plazos.
- Las rutas anteriores de plantillas siguen, con las mismas garantías: publicar sin un requisito no editable da 400; retirar la única plantilla en uso, 409. Lo no editable ya no se puede cambiar por ninguna ruta.
- El personal de plataforma aparece en el historial de la empresa como «Administrador de plataforma» o «Soporte iWana», sin nombre, IP ni navegador; el detalle queda en el historial de plataforma.
- La migración 252 desactiva reglas repetidas (queda la más reciente) y deja una fila en el historial por cada una.

**Deuda registrada:** la exportación propia de la consola de plataforma no tiene límite de 10 por minuto, `no-store` ni auditoría; el `PATCH` de conservación no bloquea la fila ni guarda el valor anterior; la regla elegida en un caso no se comprueba contra su tipo y prioridad.

**No verificado:** prueba con lector de pantalla y con usuarios; nombres visibles de acciones y entidades del archivo; duplicados ya existentes en las reglas activas; el fallo del listado de conservación contra una base real (se deduce del código).

## 15. Edición simultánea

**Aprobado por el dueño el 2026-12-27.** Los datos de un perfil de acceso se añadieron ese mismo día, también con su aprobación. Al guardar, si otra persona cambió esa misma sección después de que se cargó, el servidor no guarda y responde 409 con el código `SECTION_CHANGED` (constante en `@iwana/shared`; los demás 409 conservan el suyo). Sin migración: `public.tenants` guarda varias secciones en una fila, así que su `updated_at` daría avisos falsos; ahí y en los horarios se compara el contenido que la persona tenía cargado.

| Sección                        | Ruta                                         | Qué envía el cliente                                                                                          |
| ------------------------------ | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Horario de la empresa          | `PUT /organization/business-hours/company`   | `expectedBusinessHours`: la semana cargada (`[]` si no había)                                                 |
| Horario de una sede            | `PUT /organization/sites/:id/business-hours` | `expectedBusinessHours`: la semana que rige en la sede, propia o heredada (`businessHoursResolved`)           |
| Datos de la empresa            | `PATCH /tenants/me/profile`                  | `expected`: el valor cargado de cada campo enviado                                                            |
| Preferencias de operación      | `PATCH /tenants/me/settings`                 | `expected`: igual, salvo `features`                                                                           |
| Datos del operador (contratos) | `PUT /organization/contract-profile`         | `expectedUpdatedAt` (`null` si nunca se guardó)                                                               |
| Datos de una sede              | `PATCH /organization/sites/:id`              | `expectedUpdatedAt`; cambiar solo capacidades también lo renueva                                              |
| Permisos de un perfil          | `PUT` de permisos del perfil de acceso       | `expectedPermissionKeys`: las claves cargadas, sin importar el orden                                          |
| Datos de un perfil             | `PATCH /access-control/profiles/:id`         | `expected`: el valor cargado de cada campo enviado (nombre, descripción, categoría, finalidad, sede y estado) |

- La precondición es obligatoria: sin ella, 400. Se compara con la fila o la sección ya bloqueada, en la misma transacción que escribe; dos primeros guardados a la vez tampoco se pisan.
- Un 409 no escribe, no audita un cambio y no emite eventos. Permisos y validaciones se resuelven antes. La respuesta no trae los datos de la otra persona: el portal los vuelve a leer con su permiso. Los valores esperados no van a logs ni a la auditoría.
- **Aviso:** título «Otra persona cambió {la sección} mientras {lo/la/los} editabas»; texto «No guardamos nada. Al cargar la versión actual conservamos lo que cambiaste, para que lo revises antes de guardar.»; acción «Cargar la versión actual». Mismo patrón, foco y bloqueo de «Guardar cambios» que `BillingPolicySettingsClient`. En los permisos, si la finalidad del perfil ya se guardó en la petición previa, el texto empieza por «Guardamos la finalidad, pero no los accesos.».
- **Al cargar:** lo que la persona no tocó toma el valor vigente; lo que tocó se conserva, por campo, y en los horarios por día. En los permisos del perfil y en los servicios de una sede se conserva cada clave que marcó o quitó; la lista de canales de los datos del operador se conserva entera.
- **Fuera:** marca (solo envía lo tocado), verificación en dos pasos (un solo valor), volver al horario de la empresa, días especiales (se crean o se borran) y consola de plataforma.
- **Escrituras internas:** la precondición es de las rutas. Al cambiar el correo de acceso del administrador principal, el contacto de la empresa se sincroniza sin ella.
- **Corrección asociada:** `PATCH /tenants/me/profile` descartaba `nitDv` y la pantalla decía que quedaba guardado.

## 16. Un solo menú: selector de grupo y pestañas

**Aprobado por el dueño el 2026-12-28.** **Mockup:** `docs/prototipo/prototipo_configuracion_navegacion.html` (datos ficticios; compara «Propuesta» y «Hoy»).

**Problema.** Al abrir una opción, el raíl queda pegado al menú principal. A 1302 px deja 688 px al contenido, mide 1312 px de alto en una caja de 864, y sus rótulos fijos se ven igual que los grupos plegables del menú principal, que sí son botones.

**Decisión.** Se retira el raíl en todos los anchos. Encima del título de cada pantalla quedan «‹ Configuración», un selector de grupo y las pestañas del grupo. La portada (§3 y §4) y el menú principal no cambian.

### 16.1 Grupos y pestañas

Solo cuentan las filas cuya pantalla vive bajo `/dashboard/settings/`. Dos filas de la misma pantalla comparten pestaña.

| Grupo                   | Pestañas                                                                  |
| ----------------------- | ------------------------------------------------------------------------- |
| Empresa                 | Datos y sedes · Horarios y calendario · Marca                             |
| Equipo y seguridad      | Sin pestañas: Perfiles de acceso, que incluye Verificación en dos pasos   |
| Clientes y ventas       | Etiquetas de suscriptor · Reemplazos de catálogo                          |
| Atención                | Sin pestañas: Tiempos de atención                                         |
| Campo                   | Sin pestañas: Plantillas de órdenes de trabajo                            |
| Facturación e impuestos | Política de facturación · Impuestos · Aplicación de impuestos · Simulador |
| Datos y cumplimiento    | Importaciones · Conservación de datos                                     |

- Usuarios, Historial de cambios, Catálogo comercial, Ajustes de red y Privacidad abren su módulo: siguen en la portada y no son pestañas. Por eso Red no aparece en el selector.
- El orden es el de §2. Sin permiso, la pestaña no se pinta; un grupo sin pantallas visibles no sale en el selector.
- La pantalla de reglas (`settings/rules`) pierde su fila propia de pestañas: repetía Impuestos, Aplicación de impuestos, Reemplazos y Simulador, que ya se alcanzan desde el marco con los mismos permisos.
- «Datos y sedes» se usa cuando se ven las dos filas; con una sola, la pestaña lleva el nombre de esa fila.

### 16.2 Comportamiento

| Elemento            | Regla                                                                                                                                                                                                                   |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| «‹ Configuración»   | Visible en todos los anchos; vuelve a la portada como en §5                                                                                                                                                             |
| Selector            | Botón con el nombre del grupo y flecha; nombre accesible «Cambiar de grupo: <grupo>». Abre la lista de grupos, con el actual marcado. Elegir uno abre su primera pantalla visible. Con un solo grupo es texto, no botón |
| Pestañas            | Enlaces con `aria-current="page"` en una región «Secciones de <grupo>». Con una sola pantalla no se pintan                                                                                                              |
| Título              | Sigue siendo el `h1` de cada pantalla, debajo de las pestañas; el nombre del grupo no es un encabezado                                                                                                                  |
| Foco                | Al navegar, al `h1`; con ancla, al encabezado de su sección (§5 y §7). Escape cierra la lista y devuelve el foco al botón                                                                                               |
| Cambios sin guardar | Selector, pestañas y «‹ Configuración» son enlaces reales y pasan por `useLeaveGuard`. Si la persona sigue editando, la lista queda cerrada y nada se pierde                                                            |
| Sin permiso         | La pantalla «Sin permiso» muestra solo «‹ Configuración»                                                                                                                                                                |
| Subpantallas        | El informe de una importación conserva activa «Importaciones»                                                                                                                                                           |
| Ancho               | Los formularios siguen en 768 px; las pantallas anchas ganan los 272 px del raíl y su hueco                                                                                                                             |
| Bajo 640 px         | La lista ocupa el ancho de la columna; si el selector no cabe junto al retorno, baja de línea; las pestañas se desplazan de lado con la activa a la vista                                                               |

### 16.3 Piezas y enmiendas

Sin primitives ni tokens nuevos: `DropdownMenu`, `TabsNav`, `TabsNavLink` y `PageHeader` ya existen. `SettingsLayout` conserva su nombre y cambia por dentro; su único consumidor es `SettingsShell`.

- **`ds-owner`, contrato §3.18:** retirar raíl, título del raíl y corte en `xl`; describir selector y pestañas. Cambio no aditivo.
- **Esta spec:** §3, §5, CA-6, CA-13 y §14 ya lo recogen; §9, §10 y §13 quedan como registro de lo decidido el 2026-12-26.
- **Pruebas:** `SettingsLayout.spec.tsx`, `SettingsShell.spec.tsx`, `settings-active.spec.ts` y los E2E `portal-settings-federated-shell`, `portal-settings-arrival-focus`, `portal-settings-reglas-plantillas` y `portal-settings-calendar`.

### 16.4 Criterios de aceptación

- **CA-26** Ninguna pantalla de Configuración muestra un segundo menú lateral, en ningún ancho.
- **CA-27** Con todos los permisos, grupos y pestañas son los de §16.1; sin un permiso desaparece solo lo suyo.
- **CA-28** Desde cualquier pantalla se llega a otro grupo sin pasar por la portada, con ratón y solo con teclado.
- **CA-29** Las direcciones y anclas actuales abren la misma pantalla, con su grupo y su pestaña marcados.
- **CA-30** Con cambios sin guardar, selector, pestañas y retorno piden confirmación.
- **CA-31** A 320, 390, 768, 1024 y 1440 px, en claro y oscuro: sin desplazamiento horizontal de la página, lista dentro de la ventana, pestaña activa a la vista, objetivos táctiles de 44 px, contraste AA y foco visible.

### 16.5 Fuera de alcance y no verificado

Fuera: portada, menú principal, contenido de las pantallas, permisos y servidor. No verificado: lector de pantalla, prueba con usuarios y el efecto del ancho extra en las tablas de Horarios, Perfiles de acceso e Impuestos.
