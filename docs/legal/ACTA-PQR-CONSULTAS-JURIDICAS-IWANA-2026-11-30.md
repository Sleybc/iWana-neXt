# Acta — Respuestas jurídicas sobre el régimen de PQR (MOD10)

**Versión:** 1.0 (borrador)
**Estado:** Borrador pendiente de validación y firma del abogado
**Fecha de registro:** 2026-11-30

El responsable del proyecto transcribió en la sesión del 2026-11-30 las respuestas del abogado a las consultas jurídicas de la [spec de la PQR](../specs/2026-11-29-mod10-pqr-resolucion-registro.md) §3. Esta acta resume esas respuestas como referencia interna y no contiene datos personales. Mientras el abogado no la valide y firme, sus puntos son opinión registrada, no un dictamen. El original firmado se custodiará fuera del repositorio.

El agente no verificó las sentencias ni los conceptos que citó el abogado. Los textos normativos que sí se leyeron en texto literal están en la spec, con su fuente.

## Respuestas

| Consulta | Respuesta del abogado | Dónde se aplica |
| --- | --- | --- |
| J-1: «suspensión temporal» que el normograma marca en 2.1.24.2, 2.1.24.5 y 2.1.24.7 | Es una nota editorial histórica de las medidas transitorias de 2020, sin efecto vigente. No hay suspensión sobre el CUN ni sobre el cómputo de términos. La Res. CRC 7811 de 2025 ajustó 2.1.24.2 y 2.1.24.7; la Res. CRC 8171 de 2026 ajustó 2.1.24.5 y 2.1.24.6. | Spec §3 (J-1) |
| J-8: reinicio del consecutivo del CUN | El 1 de enero a las 00:00, hora de Bogotá, y no el primer día hábil. Lo que se audita es un CUN único, con el año calendario de entrada y un consecutivo estricto dentro del año. | Spec §3.1 |
| Fecha desde la que corre el plazo | Desde la presentación real, aunque sea anterior al registro en el sistema. Se conservan por separado la fecha de presentación y la de registro. Si la presentación cae en día no hábil, el conteo empieza el primer día hábil siguiente. | Spec §3.2 |
| J-3: días hábiles | Domingos y festivos nacionales nunca son hábiles (Ley 4 de 1913, art. 62; Ley 51 de 1983). El sábado es hábil si el prestador lo tiene como jornada ordinaria de atención al usuario, y debe coincidir con el horario publicado. | Spec §3.7 |
| J-9: sábado abierto solo para recaudo | Jurídicamente no es hábil, pero contarlo como hábil es la postura defensiva correcta: si en ventanilla se recibe una solicitud o el horario publicado no aclara que es solo caja, la SIC lo cuenta. | Spec §3.7 |
| Entrega del CUN | El CUN se muestra al usuario al terminar la radicación. La constancia formal por correo o SMS puede salir por otro flujo, siempre que el plazo no se cuente desde el envío del mensaje. | Spec §3.1, punto 7 |
| Exenciones de CUN | Asignar CUN a toda PQR es correcto para salir a producción: omitirlo cuando es obligatorio se sanciona y asignarlo de más no. | Spec §3.1 |

## Para validar con el abogado

1. **Lista de exenciones.** El abogado enumeró solicitudes comerciales, trámites sin inconformidad, oficios de terceros y sugerencias. La Circular Única de la SIC (Título III, Capítulo Tercero, 3.2.1), leída en texto literal, trae otra lista: reconocimiento del silencio positivo, respuesta inmediata y favorable, IVR, centrales de riesgo y datos personales, y garantías de equipos. Hay que conciliarlas.
2. **Reporte periódico.** El abogado mencionó un reporte periódico de CUN a la SIC. La Circular Única solo exige mantener el registro a disposición de la SIC (1.5.1 a) y avisos por evento (3.10, 3.11).
3. **Citas sin verificar.** Consejo de Estado, sentencias del 14-09-2017 (exp. 2011-00635) y del 30-08-2016 (exp. 2011-22028), y conceptos SSPD 279 de 2024 y 329 de 2025. Los de la SSPD son de servicios públicos domiciliarios y se aplican por analogía.
4. **Vigencia de la Ley 2578 de 2026.** El responsable del proyecto decidió el 2026-11-30 aplicar el festivo del 9 de julio desde 2026. Confirmar la fecha de entrada en vigencia.
