---
name: frontend-dev-guidelines
description: Código de pantalla de apps/web y apps/portal en iWana neXt. Cubre Next.js App Router, Server/Client Components, carga de datos, formularios, estados de UI y estructura por dominio. Usar cuando se escribe o cambia código de una página, layout, componente o flujo frontend. No usar para el aspecto visual (→ iwana-identity-ui-review), tokens o primitives (→ core-components) ni para backend.
---

# Frontend Development Guidelines

## Proposito

Este skill define como debe implementarse el frontend de iWana neXt dentro de un stack basado en Next.js App Router, React Server Components, TypeScript estricto, accesibilidad y modularidad consistente con el repo.

## Usar este skill cuando

- se creen paginas, layouts o componentes en apps web del repo
- se implemente una feature de frontend en Next.js App Router
- se revisen patrones de datos, estados de UI o arquitectura de componentes
- se quiera validar alineacion con accesibilidad, i18n y sistema visual

## No usar este skill cuando

- la tarea sea exclusivamente backend
- la solucion pertenezca a React Native o a otra plataforma no web
- la decision principal sea de infraestructura, monorepo o seguridad backend

## Principios no negociables

1. Server Components por defecto.
2. Client Components solo cuando haya interaccion, estado local del navegador o APIs del cliente.
3. Next.js App Router es la referencia de routing y composicion.
4. TypeScript estricto, sin any salvo excepcion justificada.
5. Accesibilidad e i18n se consideran requisitos base, no extras.
6. Reutilizar componentes y tokens del sistema antes de introducir UI ad hoc.

## Doctrina de arquitectura

### 1. App Router primero

- las rutas viven bajo `app/`
- `page.tsx`, `layout.tsx`, `loading.tsx`, `error.tsx` y `not-found.tsx` son primitives del framework
- no introducir routers alternos si el problema ya lo resuelve App Router

### 2. Datos cerca del servidor

- si los datos se pueden resolver en servidor, hacerlo en el arbol server-first
- usar Client Components para interacciones enriquecidas o estados efimeros, no por costumbre
- evitar trasladar fetches al cliente sin una razon clara de UX o reactividad
- hoy los datos que dependen de la sesion se cargan en cliente con `src/lib/api-client.ts`: ninguna de las dos apps lee la cookie de sesion en el servidor (ver «Autenticación frontend»)

### 3. Boundaries explicitos

Las dos apps comparten la misma forma bajo `src/` (alias `@/` → `src/`). No existen `features/` ni `components/ui/`.

- `src/app/` solo para rutas del App Router. Las protegidas van bajo `src/app/(protected)/` en la consola de plataforma (`apps/web`) y bajo `src/app/dashboard/` en el portal (`apps/portal`); las de sesion, bajo `src/app/auth/` en ambas
- `src/components/<dominio>/` para la UI de cada dominio (por ejemplo `tenants` en web; `billing` o `crm` en portal)
- `src/components/shared/` para lo que comparten varios dominios de la misma app (en el portal, por ejemplo, `SearchablePicker` y `use-portal-confirmation`) y `src/components/layout/` para el shell. Ninguna app tiene primitives visuales propias
- lo que sirve a las dos apps vive en `@iwana/ui` (→ `core-components`) y no se copia de una a otra. `ui-reuse.arch.spec.ts` falla si una app escribe `<button>`, `<input>`, `<select>`, `<textarea>` o `<table>` nativos (reglas en `tailwind-patterns`)
- `src/lib/` para el cliente API (`api-client.ts`) y utilidades transversales; `src/architecture/` para los gates de arquitectura (`*.arch.spec.ts`)
- evitar imports cruzados arbitrarios entre dominios

### 4. Sistema visual consistente

- priorizar `core-components` y `tailwind-patterns` o el sistema visual vigente del repo
- usar tokens semanticos y variables del sistema
- evitar hardcodes de color, spacing y typography

## Checklist de implementacion

### Nueva pagina

- [ ] ubicada en `app/`
- [ ] decide correctamente si es Server o Client Component
- [ ] maneja `loading.tsx` o skeletons cuando aplique
- [ ] maneja `error.tsx` o errores de forma consistente
- [ ] considera SEO, metadata y accesibilidad
- [ ] evita fetches duplicados en cliente y servidor

### Nuevo componente

- [ ] props tipadas y minimas
- [ ] sin estado local innecesario
- [ ] sin strings hardcodeados si son visibles al usuario
- [ ] usa roles, labels y semantica HTML correctos
- [ ] usa componentes compartidos antes de crear variantes duplicadas

### Nueva feature

- [ ] UI en `src/components/<dominio>/` y ruta en `src/app/`, como los dominios vecinos
- [ ] contratos de datos tipados
- [ ] formularios con validacion consistente
- [ ] feedback de error y exito claro
- [ ] lista para pruebas unitarias y E2E

## Patrones recomendados

### Server Component por defecto

La pagina es un Server Component delgado que monta el componente de su dominio. Los datos que dependen de la sesion los carga ese componente en cliente.

```tsx
// apps/portal/src/app/dashboard/actividad/page.tsx
import { DashboardActivityHistory } from '@/components/dashboard/DashboardActivityHistory';

export default function DashboardActivityPage() {
  return <DashboardActivityHistory />;
}
```

### Client Component solo cuando se justifica

```tsx
"use client";

import { useState } from "react";
import { Input } from "@iwana/ui";

interface SearchBoxProps {
  initialValue?: string;
}

export function SearchBox({ initialValue = "" }: SearchBoxProps) {
  const [value, setValue] = useState(initialValue);

  return (
    <Input
      aria-label="Buscar clientes"
      value={value}
      onChange={(event) => setValue(event.target.value)}
    />
  );
}
```

### Estructura real

```text
apps/<web|portal>/src/
  app/
    layout.tsx               # monta AuthProvider
    auth/<paso>/page.tsx
    (protected)/<ruta>/      # web: rutas protegidas
    dashboard/<modulo>/      # portal: rutas protegidas
  components/
    <dominio>/               # UI del dominio
    auth/                    # AuthProvider, AuthReadyGate, formularios de sesion
    layout/                  # shell
    shared/                  # compartidos de la app
  lib/                       # api-client.ts y utilidades
  architecture/              # gates *.arch.spec.ts
```

## Accesibilidad

- usar HTML semantico antes que divs sin rol
- estructura con `nav`, `main`, `section` y encabezados en orden; controles y tablas, con las primitives de `@iwana/ui`
- todo control interactivo debe tener nombre accesible
- validar contraste, foco visible y navegacion por teclado
- auditar con `wcag-audit-patterns`; textos y formatos de dinero, fecha y numero con `system-vocabulary-review`

## Rendimiento

- lazy load solo para bloques pesados o realmente diferibles
- no usar `useMemo` o `useCallback` por reflejo; solo si hay evidencia o costo real
- evitar componentes client innecesarios que rompan el server-first
- minimizar hydration cost y JS entregado al navegador
- tratar CLS, LCP y errores de streaming como bugs de producto

## Anti-patrones

- usar TanStack Router u otro router paralelo a App Router
- introducir MUI como supuesto por defecto del skill
- trasladar toda la data al cliente por comodidad
- duplicar dentro de un dominio un componente que ya esta en `shared/` o en `@iwana/ui`
- usar cualquier estilo hardcodeado si ya existe token equivalente
- mezclar logica de datos, presentacion y side effects sin boundaries claros
- depender de patrones mobile o React Native en el frontend web del repo
- construir navegacion sin considerar permisos o contexto de tenant

## Integracion con el resto del stack

- la UI debe convivir con OpenAPI, autenticacion, tenancy y accesibilidad
- no traslades al cliente decisiones que pertenecen al backend
- si un flujo depende del tenant o permisos, el diseño debe contemplarlo desde la carga de datos y el rendering

## Revision de App Router

Checklist de revision y heuristica de senales de App Router: [`references/app-router.md`](references/app-router.md).

## Integracion con otras skills

- `core-components` para primitives y para la guia de uso de los tokens (los valores viven en `packages/ui/src/styles/globals.css`)
- `tailwind-patterns` para clases y variantes; cita los tokens, no los define
- `testing-patterns` para pruebas unitarias y de integracion; `e2e-testing-patterns` para E2E con Playwright
- `wcag-audit-patterns` para validacion de accesibilidad
- `system-vocabulary-review` para el texto visible y los formatos

## Formularios — Estándar del repo

El stack canónico de formularios es `react-hook-form` + `zod` + `@hookform/resolvers`. No usar alternativas ad hoc.

```typescript
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';

const loginSchema = z.object({
  email: z.string().email('Correo inválido'),
  password: z.string().min(8, 'Mínimo 8 caracteres'),
});

type LoginForm = z.infer<typeof loginSchema>;

export function LoginForm() {
  const { register, handleSubmit, formState: { errors } } = useForm<LoginForm>({
    resolver: zodResolver(loginSchema),
  });

  const onSubmit = (data: LoginForm) => { /* llamar api-client */ };

  return (
    <form onSubmit={handleSubmit(onSubmit)}>
      <input {...register('email')} />
      {errors.email && <span>{errors.email.message}</span>}
    </form>
  );
}
```

## Autenticación frontend

La sesión vive en cookies httpOnly que emite la API. Ninguna de las dos apps guarda tokens en `localStorage` ni `sessionStorage`: lo impide el gate `src/architecture/c3-no-token-storage.arch.spec.ts` de cada app (ADR-081).

- **Cliente API:** `src/lib/api-client.ts` envía las cookies con `credentials: 'include'` y encapsula el refresh (`/auth/refresh`).
- **Contexto:** `AuthProvider` (`src/components/auth/AuthProvider.tsx`) se monta en `src/app/layout.tsx` y expone `useAuth()` con `user`, `isLoading`, `login`, `logout` y `refreshProfile`.
- **Protección de rutas:** no hay `middleware.ts` ni `proxy.ts`, y nada lee la cookie en el servidor. El layout protegido declara `instant = false` y delega en su `layout-client.tsx`, que envuelve el contenido en `AuthReadyGate`: no lo renderiza hasta que `AuthProvider` valida la sesión en el navegador y redirige a `/auth/login` si no hay usuario. Por eso los datos autenticados se cargan en cliente.

Diferencias entre las dos apps:

| | `apps/web` (plataforma) | `apps/portal` (tenant) |
| --- | --- | --- |
| Layout protegido | `src/app/(protected)/layout.tsx` | `src/app/dashboard/layout.tsx` |
| Redirección sin sesión | `/auth/login?next=<ruta>` | `/auth/login` |
| Tenant | `X-Tenant-Slug` solo en las llamadas que operan sobre un tenant concreto | `X-Tenant-Slug` en cada petición; el slug sale de `src/lib/tenant-resolution.ts` (clave `iwana.portal.tenant-slug`, que no es un token) |
| `useAuth()` | `login(email, password)` | `login`, `logout` y `refreshProfile` aceptan `tenantSlug`; existe además `useOptionalAuth()` |

Cada app sirve en su propio origen y no comparte cookies con la otra (`AGENTS.md` → Critical Gotchas, 14).

```typescript
// Usar useAuth() en Client Components para acceder al usuario actual
'use client';
import { useAuth } from '@/components/auth/AuthProvider';

export function UserMenu() {
  const { user, logout } = useAuth();
  if (!user) return null;
  return <button onClick={logout}>{user.email}</button>;
}
```

No reimplementar lógica de sesión fuera del `AuthProvider`: el envío de cookies y el refresh están encapsulados en `src/lib/api-client.ts`.
