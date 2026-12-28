# Evaluar una propuesta antes de implementarla

Para una propuesta, un diseño o una integración transversal que todavía no es código. Se mide contra
`AGENTS.md` → Architecture Rules, `docs/prds/Stack_Tecnologico.md` y los ADR vigentes, no contra
preferencias generales: microservicios, otro ORM u otra cola no son una mejora por defecto, son un ADR.

## Lista

**Boundaries**

- El cambio pertenece a ese módulo y no lee tablas ni repositorios de otro.
- La comunicación entre módulos va por un puerto tipado o un evento, sin imports circulares.
- La lógica común sale a un paquete delimitado; no se copia.

**Datos y tenancy**

- Está dicho dónde se resuelve el tenant, también en jobs y eventos.
- Ningún schema o tenant fijo. Las migraciones son versionadas y reversibles.

**API y contratos**

- Impacto en OpenAPI y validación de entrada identificados.
- Si rompe compatibilidad, hay versionado o ADR.

**Seguridad y operación**

- Autorización, datos personales, auditoría y exposición en logs resueltos en el diseño.
- Riesgo regulatorio identificado si toca CRM, facturación, PQR, reportes o datos personales.
- Estrategia de pruebas proporcional y una forma de volver atrás.

## Veredicto

- **Aprobar:** cumple la lista y no abre deuda estructural.
- **Pedir ajustes:** la dirección es correcta y lo que falta es recuperable (acoplamiento, pruebas, OpenAPI, resolución de tenant sin aclarar).
- **Bloquear y escalar al CTO:** rompe un boundary, no garantiza el aislamiento entre tenants, introduce una tecnología fuera del stack, debilita un control de seguridad o tiene impacto regulatorio sin validar.

## Salida

1. Veredicto.
2. Hallazgos por severidad, cada uno con el artefacto o el código que lo sustenta.
3. Riesgos que quedan.
4. Documento que hace falta: ADR, HLD, PRD, informe o ninguno.
