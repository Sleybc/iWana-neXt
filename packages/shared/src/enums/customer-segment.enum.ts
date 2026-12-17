/**
 * Segmento de negocio del ISP para el suscriptor.
 * Dimensión ortogonal a personType: determina tipo de plan, SLA y provisioning.
 * No fija el IVA (ADR-093: sale del uso y el estrato del contrato); interviene solo para saber si
 * el uso puede ser residencial.
 */
export enum CustomerSegment {
  RESIDENTIAL = 'RESIDENTIAL', // Hogares — B2C, alta sensibilidad al precio
  SOHO = 'SOHO', // Small Office/Home Office — micro-negocios
  PYME = 'PYME', // Pequeñas y medianas empresas — B2B
  CORPORATE = 'CORPORATE', // Enterprise — Dedicado 1:1, redundancia, SLA premium
  GOVERNMENT = 'GOVERNMENT', // Gobierno e instituciones públicas — licitaciones
  WHOLESALE = 'WHOLESALE', // Mayoristas/carriers — tránsito IP, capacidad
}
