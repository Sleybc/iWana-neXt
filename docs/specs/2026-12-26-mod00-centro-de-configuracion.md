# MOD00 — Centro de configuración del portal

**Versión:** 1.0 · **Estado:** Aprobado por el dueño el 2026-12-26 · **Fecha:** 2026-12-26 · **Módulo:** MOD00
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

Entrar al inicio exige `settings.read`; las subpantallas abiertas por enlace directo solo piden el permiso de su fila, como hasta ahora. «Hoy»: **Sí** = hay pantalla; **Propuesta** = no entra en la primera entrega. Rutas bajo `/dashboard`. Sin valor, la fila muestra solo su descripción.

| Área                    | Sección                             | Ruta actual                                            | Permiso de lectura                                                                     | Valor en la fila                       | Hoy                 | Sinónimos del buscador                                                       |
| ----------------------- | ----------------------------------- | ------------------------------------------------------ | -------------------------------------------------------------------------------------- | -------------------------------------- | ------------------- | ---------------------------------------------------------------------------- |
| Empresa                 | Datos de la empresa                 | `settings/organization`                                | `tenant.read`                                                                          | Nombre                                 | Sí                  | nit, razón social, dirección, contacto                                       |
| Empresa                 | Sedes                               | `settings/organization#sedes`                          | `organization.sites.read`                                                              | «N activas»                            | Sí                  | oficina, bodega, sucursal, punto de recaudo                                  |
| Empresa                 | Horarios y calendario               | `settings/calendar`                                    | `organization.hours.manage`                                                            | Días y horas, o «Sin horario definido» | Sí                  | festivos, jornada, cierre, atención, operaciones de campo                    |
| Empresa                 | Marca                               | `settings/branding`                                    | `tenant.read`                                                                          | «Logo cargado» / «Sin logo propio»     | Sí                  | logo, color, imagen, sello                                                   |
| Equipo y seguridad      | Usuarios                            | `users`                                                | `users.read`                                                                           | —                                      | Sí                  | personas, equipo, invitar, cuenta                                            |
| Equipo y seguridad      | Perfiles de acceso                  | `settings/access`                                      | `access.permissions.read` y `access.profiles.read`                                     | «N perfiles»                           | Sí                  | permisos, accesos, roles                                                     |
| Equipo y seguridad      | Verificación en dos pasos           | `settings/access#politicas-de-autenticacion`           | `tenant.read`, `access.permissions.read` y `access.profiles.read` (los de su pantalla) | «Obligatoria» / «Opcional»             | Sí                  | 2fa, mfa, contraseña, seguridad                                              |
| Equipo y seguridad      | Historial de cambios                | `actividad`                                            | `audit.logs.read`                                                                      | —                                      | Sí                  | auditoría, registro, actividad                                               |
| Clientes y ventas       | Catálogo comercial                  | `commercial`                                           | `commercial.catalog.read`                                                              | —                                      | Sí                  | precios, planes, servicios                                                   |
| Clientes y ventas       | Etiquetas de suscriptor             | `settings/subscriber-tags`                             | `crm.subscribers.tags.read`                                                            | «N etiquetas»                          | Sí                  | marcas, clasificar, filtrar                                                  |
| Clientes y ventas       | Reemplazos de catálogo              | `settings/rules?tab=compatibility`                     | `commercial.compatibility.read`                                                        | —                                      | Sí                  | sustitución, cambio de plan                                                  |
| Atención                | Tiempos de atención (SLA)           | sin pantalla                                           | `assurance.sla_policies.read`                                                          | —                                      | Propuesta           | sla, pqr, plazo, respuesta, reclamos, quejas                                 |
| Campo                   | Plantillas de órdenes de trabajo    | sin pantalla                                           | por definir                                                                            | —                                      | Propuesta           | ot, instalación, mantenimiento                                               |
| Campo                   | Causas de visita no realizada       | sin pantalla                                           | por definir                                                                            | —                                      | Propuesta           | visita fallida, cliente ausente                                              |
| Campo                   | Duración de visitas                 | sin pantalla                                           | por definir                                                                            | —                                      | Propuesta           | agenda, programación, franja                                                 |
| Facturación e impuestos | Política de facturación             | `settings/billing`                                     | `billing.invoices.read`                                                                | «Anticipada · N días para pagar»       | Sí                  | mora, corte, suspensión, vencimiento, gracia, iva, prorrateo, prefijo, saldo |
| Facturación e impuestos | Impuestos                           | `settings/rules?tab=tax-catalog`                       | `taxation.read`                                                                        | «N impuestos»                          | Sí                  | iva, tributo, tarifa, retención                                              |
| Facturación e impuestos | Aplicación de impuestos             | `settings/rules?tab=tax-rules-app`                     | `taxation.read`                                                                        | —                                      | Sí                  | iva, estrato, exento, excluido                                               |
| Facturación e impuestos | Simulador                           | `settings/rules?tab=tax-simulator`                     | `taxation.simulate`                                                                    | —                                      | Sí                  | probar, cálculo, iva                                                         |
| Inventario y compras    | Productos, proveedores y bodegas    | `settings/inventory?tab=catalog\|suppliers\|locations` | `inventory.stock.read`; proveedores `inventory.purchasing.read`                        | —                                      | Propuesta (ADR-084) | stock, equipos, almacén                                                      |
| Inventario y compras    | Aprobación de compras               | sin pantalla                                           | por definir                                                                            | —                                      | Propuesta           | montos, autorizar, órdenes de compra                                         |
| Red                     | Ajustes de red                      | `network/settings`                                     | `network.catalog.read`                                                                 | —                                      | Sí                  | router, ip, aprovisionamiento, monitoreo                                     |
| Comunicaciones          | Avisos y plantillas                 | sin pantalla                                           | por definir                                                                            | —                                      | Propuesta           | correo, sms, mora, recordatorio                                              |
| Comunicaciones          | Remitente e identidad en documentos | sin pantalla                                           | por definir                                                                            | —                                      | Propuesta           | firma, pdf, factura, logo                                                    |
| Datos y cumplimiento    | Importaciones                       | `settings/imports`                                     | cualquiera de `MIGRATION_PAGE_PERMISSIONS` (`migration-labels.ts`)                     | —                                      | Sí                  | migración, cargar, excel, csv                                                |
| Datos y cumplimiento    | Privacidad                          | `privacy`                                              | `privacy.read`                                                                         | —                                      | Sí                  | habeas data, datos personales, consentimiento                                |
| Datos y cumplimiento    | Conservación de datos               | sin pantalla propia                                    | `privacy.read`                                                                         | —                                      | Propuesta           | retención, borrado, archivo                                                  |

Reglas de composición:

- Cada valor sale de un endpoint existente. Sin el permiso de la fila no se llama y la fila no se pinta. Área sin filas, no se pinta.
- Caché de 60 s en el portal; se invalida al guardar esa sección. Cada fila carga y falla por su cuenta.
- Ámbar solo para un valor que falta o para verificación «Opcional»; «Obligatoria» va neutro. El ámbar lleva icono de alerta y «Pendiente:» para lector: no depende del color.
- El valor no lleva PII ni recuentos sin fuente: no hay «personas sin verificar» ni «solicitudes abiertas»; Simulador, Historial y Conservación no tienen valor.
- Tiempos de atención: hoy solo listar y crear; editar y desactivar es propuesta. El plazo de PQR (15 días hábiles, Resolución CRC 5050 de 2016, numeral 2.1.24.3) se muestra como «Fijado por norma».
- Conservación: los plazos solo se pueden alargar.

## 3. Inicio y estados

Orden: cabecera «Configuración», buscador, «Por resolver», índice. Índice en 2 columnas desde 700 px (1 columna entre 1024 y 1279 por el menú lateral). Bajo 640 px las áreas se pliegan; abre las que tienen pendientes.

**«Por resolver».** Enmienda a la spec 2026-08-15: muestra **todos** los motivos activos, no solo el primero, en el orden de sus reglas. Siguen los cinco motivos del servidor, sin cantidades (§2 de esa spec no cambia) y con su copy de §4. Máximo cuatro a la vez, porque los dos de verificación se excluyen. Un motivo solo se pinta si la sesión ve su sección. Sin pendientes, con `UNKNOWN` o con error del endpoint, el panel no se pinta; con `PARTIAL`, muestra los conocidos. Privacidad no aporta pendientes. Bajo 640 px cada pendiente es título y flecha, con objetivo de 44 px.

| Estado               | Comportamiento                                                                                                                                                                                                                                                                                                       |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Carga                | Las filas se pintan de inmediato; cada valor tiene su esqueleto y texto «Cargando valor» para lector de pantalla. Subpágina: esqueleto con forma de contenido; el raíl permanece                                                                                                                                     |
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

- `SettingsLayout` de §3.18: raíl desde `xl`, «‹ Configuración» debajo (con «Volver a » para lector), raíl con nombre accesible «Configuración», columna de 768 px. Sin selector desplegable.
- Al navegar, el foco va al título (`tabIndex -1`, `outline-none`); en la primera carga no se mueve el foco. «‹ Configuración» y el retorno del navegador vuelven al inicio con foco en su título; recomendado: restaurar la búsqueda y la posición.
- Con cambios sin guardar, raíl, «‹ Configuración», menú principal y cierre de pestaña pasan por `useLeaveGuard` («¿Salir sin guardar?» · «Seguir editando» / «Salir sin guardar»).
- «Último cambio: <fecha larga>» solo si la fuente lo da; la persona, solo si hay fuente verificada.

## 6. «Antes → Después» y frase viva

**Antes → Después** vive en el resumen del pie, sobre «Guardar cambios», y aparece solo con cambios: `<campo>: <antes> → <después>` por cada campo, más una línea de efecto (y la del prefijo, si cambia). Bajo el efecto va el error de validación; con error o sin cambios, «Guardar cambios» queda `aria-disabled`. El pie es fijo solo mientras hay cambios y su resumen se desplaza si pasa del 28 % del alto.

| Formulario y cambio                                                                                           | Efecto                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Facturación: cobro, anticipación, plazo, gracia, corte, prorrateo, primer periodo, aprobación o saldo a favor | Se aplicará a los periodos que se generen desde ahora. Los borradores y las facturas emitidas conservan sus condiciones, y los contratos con condiciones propias mantienen las suyas. |
| Facturación: generación automática u hora                                                                     | Rige el proceso diario desde ahora.                                                                                                                                                   |
| Facturación: prefijo                                                                                          | El prefijo se usará en las próximas facturas que emitas, incluidos los borradores.                                                                                                    |
| Facturación: solo «Monto mínimo impago para corte»                                                            | Todavía no se usa: el sistema solo guarda el valor.                                                                                                                                   |
| Horarios de la empresa o de una sede                                                                          | Se usará al programar visitas desde ahora; las ya programadas no se mueven.                                                                                                           |
| Horario de la empresa, si se abre el sábado (línea aparte)                                                    | Abrir el sábado acorta los plazos de las PQR abiertas.                                                                                                                                |
| Verificación en dos pasos, al exigirla                                                                        | Quien no la tenga deberá configurarla. Las sesiones abiertas sin ella se cerrarán en unos minutos, también la tuya.                                                                   |
| Verificación en dos pasos, al dejar de exigirla                                                               | Quien ya la configuró la seguirá usando; podrá quitarla si su cuenta no la exige.                                                                                                     |
| Marca                                                                                                         | Se verá en el ingreso y en el portal. Facturas, documentos y correos no usan tu logo.                                                                                                 |

Los efectos se comprobaron en el servidor el 2026-12-26 (bloque 2F: `billing-generation.service.ts:462-600`, `billing-generation.processor.ts`, `billing-documents.service.ts:562-575`, `schedule-events.service.ts`, `pqr-deadline-shorten.service.ts:40-52`, `auth.service.ts:755,939`, `pdf-branding.ts:66`). Si cambian campos de varias filas, se muestra una línea por fila. «También la tuya» solo aparece si la persona no la tiene configurada; si ese dato no está en la sesión, se omite. Los textos de la ola 3 (tiempos de atención, duración de visitas y compras) los confirma 3U.

**Ayudas que hoy prometen de más** y se corrigen en 2B y 2C:

- «Habilitar corte programado»: «Guarda en cada factura una fecha de corte informativa. La agenda de corte sigue el día del ciclo de cada contrato y no suspende el servicio.»
- «Monto mínimo impago para corte»: «Todavía no se usa.»
- «Días hábiles para PQR» en Datos de la empresa: solo abrir el sábado acorta plazos abiertos; cambiar sus horas o cerrarlo no los altera.

**Horario heredado:** una sede sin horario propio muestra el de la empresa y se compara contra él; guardar envía la semana completa. Si el horario de la empresa no carga, la sede no se edita. **Imágenes de Marca:** se guardan al subirlas o eliminarlas, sin pasar por el resumen; lo demás que esté sin guardar se conserva.

**Frase viva:** una por panel, encima de sus campos; se reescribe al editar y subraya el valor cambiado (no depende del color). No es región viva: el cambio lo anuncia el mensaje del pie («N cambios sin guardar»).

- **Periodo:** «Cobramos {por anticipado | al final del periodo}. Un primer periodo incompleto se calcula por {días calendario reales | mes comercial de 30 días} y {va en una factura separada | se une al siguiente}.»
- **Vencimiento, corte en día fijo del ciclo:** «El pago vence el día anterior al corte de cada ciclo.» El plazo solo cuenta en cobros tardíos.
- **Vencimiento, corte por plazo:** «El cliente tiene {N días} para pagar; la fecha de corte queda {N días} después.» (mínimo 1 día). Sin corte programado, en los dos modos: «No se guarda fecha de corte.»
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
- **CA-6** En `xl` hay raíl; debajo, «‹ Configuración»; al navegar el foco va al título y salir con cambios pide confirmación.
- **CA-7** Todo formulario de reglas muestra «Antes → Después» y efecto antes de guardar; la frase viva existe solo en los tres casos de §1.
- **CA-8** En solo lectura no hay control editable ni pie de guardado.
- **CA-9** El conflicto de facturación conserva lo escrito, no guarda y enfoca la alerta.
- **CA-10** `field-operations` redirige a `calendar`; `#sedes` y `#horario-base` llevan a su sección.
- **CA-11** A 390, 768 y 1440 px, en claro y oscuro: sin desplazamiento horizontal, contraste AA, objetivos de 44 px y foco visible.
- **CA-12** La primera entrega no muestra ninguna fila marcada «Propuesta».
- **CA-13** Donde el prototipo difiera, manda esto: el ítem activo queda a la vista dentro del raíl; en solo lectura los interruptores se ven deshabilitados; el contador móvil de cada área muestra solo sus pendientes, con nombre accesible; «Guardar cambios» inhabilitado dice por qué, también tras un conflicto; el aviso de solo lectura dice «Tu cuenta no incluye el acceso para cambiarla».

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
