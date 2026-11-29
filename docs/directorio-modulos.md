# Directorio de Módulos — iWana neXt

> Mapeo de módulos del backend a su nombre visible en el frontend.
> Actualizado: 2026-11-29
> Cambios 2026-11-29: barra lateral del portal alineada con `apps/portal/src/components/layout/Sidebar.tsx` (Oportunidades, Privacidad, grupo Facturación, Comercial en Administración); subsecciones de Configuración nuevas; módulos `privacy` y `migration`; conteos recalculados.

---

## Consola Platform (Web) — `apps/web`

### Barra lateral

| Nombre en UI | Ruta | Módulo Backend | Descripción |
|---|---|---|---|
| Centro de control | `/dashboard` | — (agregado dashboard) | Panel principal de métricas |
| Empresas | `/tenants` | `tenant` | Gestión de inquilinos multi-tenant |
| Usuarios internos | `/users` | `platform-users` | Usuarios de la plataforma |
| Auditoría | `/audit-logs` | `audit` | Visor de logs de auditoría |
| Plataforma | `/settings` | `configuration`, `platform-branding` | Configuración global y marca |

### Menú de usuario

| Nombre en UI | Ruta | Módulo Backend |
|---|---|---|
| Editar perfil | `/profile` | `auth` |
| Configuración | `/settings` | `configuration` |

### Auth

| Nombre en UI | Ruta | Módulo Backend |
|---|---|---|
| Iniciar sesión | `/auth/login` | `auth` |
| Verificar MFA | `/auth/mfa` | `auth` |
| Recuperar contraseña | `/auth/forgot-password` | `auth` |
| Cambiar contraseña | `/auth/change-password` | `auth` |

---

## Consola Portal (Tenant) — `apps/portal`

### Barra lateral — Menú principal

| Nombre en UI | Ruta | Módulo Backend | Descripción |
|---|---|---|---|
| Inicio | `/dashboard` | — (agregado dashboard) | Panel de inicio del tenant; su historial completo está en `/dashboard/actividad` |
| Oportunidades | `/dashboard/crm/expedientes` | `crm` (12 submódulos) | Clientes, oportunidades, contratos |
| Suscriptores | `/dashboard/crm/subscribers` | `crm/subscribers` | Gestión de suscriptores |
| Privacidad | `/dashboard/privacy` | `privacy` | Solicitudes de titulares, autorizaciones, incidentes y retención |
| Programación | `/dashboard/scheduling` | `wfm` | Workforce management — agenda y visitas |
| Mesa de ayuda | `/dashboard/assurance` | `assurance` | PQRS y mesa de ayuda |
| Operaciones | `/dashboard/operations` | `tasks` | Tareas y operaciones de campo |
| Inventario | `/dashboard/inventory` | `inventory` | Gestión de inventario y categorías |

### Barra lateral — Red

| Nombre en UI | Ruta | Módulo Backend | Descripción |
|---|---|---|---|
| Routers | `/dashboard/network/routers` | `network` | Catálogo de routers y métodos de control |
| Redes IPv4 | `/dashboard/network/ipv4-networks` | `network` | Bloques IPv4, rangos asignables y ocupación |
| Aprovisionamiento | `/dashboard/network/provisioning` | `network` | Seguimiento y regularización de servicios técnicos |
| Ajustes de red | `/dashboard/network/settings` | `network` | Perfiles por plan y requisito de certificación para cierre |

### Barra lateral — Facturación

| Nombre en UI | Ruta | Módulo Backend | Descripción |
|---|---|---|---|
| Facturas | `/dashboard/billing/documents` | `billing` | Documentos de cobro |
| Pagos | `/dashboard/billing/payments` | `billing` | Pagos recibidos |

Fuente del módulo: [ADR-103](adrs/ADR-103-Modulo-Facturacion-MOD14.md) y [PRD Fase 01](prds/PRD-MOD14-FACTURACION-FASE-01-v1.0.md).

### Barra lateral — Administración

| Nombre en UI | Ruta | Módulo Backend | Descripción |
|---|---|---|---|
| Configuración | `/dashboard/settings` | `configuration`, `organization` | Ajustes del tenant |
| Usuarios | `/dashboard/users` | `users` | Usuarios del tenant |
| Comercial | `/dashboard/commercial` | `commercial`, `taxation` | Gestión comercial y tributaria |
| Reportes | _(futuro)_ | — | Reportes (no implementado) |

Rutas históricas que solo redirigen: `/dashboard/leads` → `/dashboard/crm/expedientes` y `/dashboard/subscribers` → `/dashboard/crm/subscribers`.

### Configuración — Subsecciones

| Nombre en UI | Ruta | Módulo Backend |
|---|---|---|
| Identidad visual | `/dashboard/settings/branding` | `platform-branding` |
| Control de acceso | `/dashboard/settings/access` | `access-control` |
| Calendario | `/dashboard/settings/calendar` | `configuration` |
| Operaciones de campo | `/dashboard/settings/field-operations` | `wfm` |
| Organización | `/dashboard/settings/organization` | `organization` |
| Seguridad | `/dashboard/settings/security` | `access-control` |
| Facturación | `/dashboard/settings/billing` | `billing` |
| Inventario — Maestros | `/dashboard/settings/inventory` | `inventory` |
| Reglas (impuestos, aplicación, reemplazos, simulador) | `/dashboard/settings/rules` | `taxation` |
| Etiquetas de suscriptor | `/dashboard/settings/subscriber-tags` | `crm/subscribers` |
| Importaciones | `/dashboard/settings/imports` | `migration` |

### Menú de usuario

| Nombre en UI | Ruta | Módulo Backend |
|---|---|---|
| Mi perfil | `/dashboard/profile` | `auth` |
| Configuración | `/dashboard/settings` | `configuration` |

### Auth

| Nombre en UI | Ruta | Módulo Backend |
|---|---|---|
| Iniciar sesión | `/auth/login` | `auth` |
| Verificar MFA | `/auth/mfa` | `auth` |
| Recuperar contraseña | `/auth/forgot-password` | `auth` |
| Cambiar contraseña | `/auth/change-password` | `auth` |
| Restablecer contraseña | `/auth/reset-password` | `auth` |
| Verificar correo | `/auth/verify-email` | `auth` |

---

## Módulos Backend sin UI directa

| Módulo Backend | Propósito |
|---|---|
| `health` | Health checks de la API |
| `mailer` | Envío de correos transaccionales |
| `media` | Gestión de archivos e imágenes |
| `parties` | Partes y terceros (personas/empresas) |
| `redis` | Conexión Redis / BullMQ |
| `search` | Búsqueda global y su cola de indexación (`search-queue` vive dentro de `search/`) |

---

## CRM — Submódulos

| Submódulo | Ruta en Portal | Descripción |
|---|---|---|
| `attributions` | — (backend) | Atribuciones comerciales |
| `contacts` | — (backend) | Contactos de clientes |
| `contracts` | — (backend) | Contratos comerciales |
| `expedientes` | `/dashboard/crm/expedientes` | Expedientes de clientes |
| `habeas-data` | — (backend) | Autorizaciones de datos |
| `opportunities` | — (backend) | Oportunidades de venta |
| `potentials` | — (backend) | Clientes potenciales |
| `prospects` | — (backend) | Prospectos comerciales |
| `quotes` | — (backend) | Cotizaciones |
| `responsibilities` | — (backend) | Responsabilidades asignadas |
| `reviews` | — (backend) | Revisiones / calificaciones |
| `subscribers` | `/dashboard/crm/subscribers` | Suscriptores del servicio |

---

### Referencias comparativas

| Referencia | Uso |
|---|---|
| [UISP CRM para MOD05](referencias/REFERENCIA-UISP-CRM-MOD05-v1.1.md) | Insumo no normativo para futuras definiciones de servicio, facturación (MOD14), pagos, suspensión e integración con red. |

## Resumen

| Consola | Módulos en UI | Rutas totales |
|---|---|---|
| Platform (Web) | 5 módulos + auth | ~12 rutas |
| Portal (Tenant) | 8 en Menú + 4 en Red + 2 en Facturación + 3 en Administración + auth | ~36 rutas |
| Backend sin UI | 6 módulos | — |
| CRM submódulos | 12 (2 con UI propia) | — |
| **Total módulos backend** | **26 carpetas en `apps/api/src/modules/`** | **77 archivos `*.module.ts`** (incluye submódulos y adaptadores) |
