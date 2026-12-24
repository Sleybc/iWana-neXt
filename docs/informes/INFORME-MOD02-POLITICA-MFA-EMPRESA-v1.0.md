# INFORME — MOD02 Política MFA de la empresa y contacto principal

**Versión:** 1.0 · **Fecha:** 2026-12-24 · **Estado:** Publicado en `main` con G6.5 GO; sin desplegar en el estable · **Emitido por:** AI-EM-ARCH
**Definición:** DA-MOD02-03 y DA-MOD02-04 en [HLD-MOD02](../hlds/HLD-MOD02-ARQUITECTURA-v1.0.md) · regla de caché en [HLD-MOD01](../hlds/HLD-MOD01-ARQUITECTURA-v1.0.md) · [ADR-020](../adrs/ADR-020-Seed-Inicial-Credenciales-Temporales.md), enmienda 2026-12-23

## 1. Entregado

| Commit     | Alcance                                                                                                                     |
| ---------- | --------------------------------------------------------------------------------------------------------------------------- |
| `971eda9b` | Ingreso, renovación y desactivación exigen MFA si lo pide la cuenta o la empresa                                            |
| `2dee5c1f` | Editar una empresa ya no apaga la política; inscribir MFA desde una sesión abierta pide la contraseña y cierra las sesiones |
| `fe668037` | Documentos y textos: el MFA depende de la cuenta o la empresa, no del rol                                                   |
| `abe22394` | Interbloqueo al cambiar el correo del administrador principal y copia activa obsoleta de una empresa suspendida             |
| `09ccdd1a` | «Mi perfil» avisa si el contacto de la empresa no se actualizó                                                              |

Sin migraciones.

## 2. Evidencia

**G6.5: GO** el 2026-12-23 sobre `09ccdd1a`, CI [51347240345](https://github.com/Sleybc/iWana-neXt/actions/runs/51347240345), en su segundo intento. El primero falló en R4.1 parte 2/2 por una prueba inestable de reagendar visitas, ajena a estos commits, y 8 pruebas sin ejecutar por tiempo.

| Job                                  | Resultado                                                                                                 |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| Unitarias API / portal               | 11848 pasan y 11 omitidas / 7309 pasan y 1 omitida                                                        |
| Integración API (PostgreSQL y Redis) | 1674 pasan, 21 omitidas; incluye `auth-mfa-tenant-policy`, `auth-credential-races` y `tenant-write-races` |
| E2E portal                           | 865 pasan, 68 omitidas                                                                                    |
| R4.1 (API real)                      | 931 pasan, 2 omitidas                                                                                     |

`abe22394` tuvo apto de seguridad y de boundaries, según su sesión. La prueba inestable se corrigió en `faf3b5dd`.

## 3. Riesgos y sin verificar

- **Riesgo aceptado (ADR-020):** si la empresa no activa la política, el administrador inicial puede entrar sin MFA tras restablecer su contraseña.
- **Previo:** si Redis cae justo al suspender una empresa, la petición da error y la empresa puede seguir activa hasta 5 minutos. Se corrige repitiendo la suspensión.
- El aviso de «Mi perfil» no se ha visto en navegador, y `09ccdd1a`, que agrega un contrato compartido, no tuvo revisión independiente.
