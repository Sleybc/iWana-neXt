import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import {
  CatalogItemType,
  CustomerSegment,
  NetworkType,
  VatConcept,
  VatTreatment,
} from '@iwana/shared';

/**
 * Snapshot inmutable del catálogo comercial consumido por CRM.
 * En la versión actual el contrato se centra en planes para mantener
 * compatibilidad con Quotes, Potentials y Prospects mientras el puerto
 * legacy queda como alias de transición.
 */
export interface CommercialItemSnapshot {
  planId: string;
  name: string;
  downloadSpeed: number;
  uploadSpeed: number;
  technology: string;
  /** Precio mensual vigente: el del segmento consultado o, si no tiene, el base (RESIDENTIAL) */
  monthlyPrice: number;
  installationFee: number;
  /** Concepto fiscal leído del catálogo de Commercial, nunca del caller. */
  vatConcept: VatConcept | null;
  /** Red que define la resolución fiscal del plan. */
  networkType: NetworkType;
  snapshotAt: Date;
}

export interface CommercialCatalogItem {
  id: string;
  name: string;
  technology: string;
  downloadSpeedMbps: number;
  uploadSpeedMbps: number;
  basePrice: number;
  installationFee: number;
  vatConcept: VatConcept | null;
  networkType: NetworkType;
  isActive: boolean;
}

/** Referencia de lectura de un producto adicional comercial (MOD06). */
export interface CommercialProductReference {
  id: string;
  name: string;
  isActive: boolean;
  requiresInventory: boolean;
  isLoan: boolean;
}

/**
 * IVA propio de un ítem del catálogo (spec MOD14 2026-11-12 R1/R2), para que CRM lo congele en el
 * contrato. Un tratamiento null significa «sin tratamiento propio»: el cobro aplica STANDARD 19 %.
 */
export interface CommercialItemVatReference {
  itemId: string;
  itemType: CatalogItemType;
  /** Producto o servicio: su IVA. Null en un plan (su internet sigue el estrato). */
  vatTreatment: VatTreatment | null;
  vatLegalBasis: string | null;
  /** Plan: IVA del cargo de instalación. Null en productos y servicios. */
  installationVatTreatment: VatTreatment | null;
  installationVatLegalBasis: string | null;
  /** Nombre del ítem (bloque C: el contrato lo congela para la línea del cobro). */
  name?: string;
  /**
   * Precio base vigente (`catalog_price_history.is_current`) del segmento pedido o, si no tiene
   * uno propio, el base RESIDENTIAL, en texto con dos decimales. Solo cuando la consulta trae
   * `segment`; null sin precio vigente.
   */
  currentBasePrice?: string | null;
}

/**
 * Puerto de lectura del catálogo comercial.
 *
 * Implementado por CommercialCatalogReadAdapter en CommercialModule.
 * Consumido por CrmModule (Quotes, Potentials, Contracts).
 *
 * BOUNDARY: CRM no importa servicios de Commercial directamente —
 * solo consume este puerto registrado como provider.
 */
@Injectable()
export abstract class CommercialCatalogReadPort {
  /**
   * Retorna los planes activos del tenant.
   * Compatibilidad hacia atrás con PlanCatalogReadPort.
   */
  abstract getActivePlans(tenantId: string, schemaName: string): Promise<CommercialCatalogItem[]>;

  /**
   * Crea un snapshot inmutable del ítem para ser guardado en cotizaciones/contratos.
   * `segment` es aditivo; si el caller no lo pasa, el adapter usa RESIDENTIAL.
   *
   * Solo lee (D3): con `ctx` reutiliza la conexión de la transacción del
   * llamante; sin `ctx` abre su propia transacción tenant.
   */
  abstract createSnapshot(
    tenantId: string,
    schemaName: string,
    itemId: string,
    segment?: CustomerSegment,
    ctx?: { manager: EntityManager },
  ): Promise<CommercialItemSnapshot>;

  /** Productos adicionales activos del catálogo comercial. */
  abstract getActiveProducts(
    tenantId: string,
    schemaName: string,
  ): Promise<CommercialProductReference[]>;

  /** Resuelve una referencia comercial por UUID sin acceso cross-module desde MOD12. */
  abstract resolveProductReference(
    tenantId: string,
    schemaName: string,
    productId: string,
  ): Promise<CommercialProductReference | null>;

  /**
   * Plan activo por id (CRM / cotización).
   *
   * Solo lee (D3): con `ctx` reutiliza la conexión de la transacción del
   * llamante; sin `ctx` abre su propia transacción tenant.
   */
  abstract getPlanById(
    tenantId: string,
    schemaName: string,
    planId: string,
    ctx?: { manager: EntityManager },
  ): Promise<CommercialCatalogItem | null>;

  /**
   * Plan de un contrato que ya existe, esté activo, inactivo o borrado: desactivarlo solo impide
   * elegirlo en contratos nuevos. Quien lo usa lee el concepto fiscal y las velocidades del
   * contrato vigente; no sirve para ofrecer ni validar un plan nuevo (para eso, `getPlanById`).
   * Un identificador que no es UUID o de otra empresa devuelve null.
   *
   * Solo lee (D3): con `ctx` reutiliza la conexión de la transacción del llamante.
   */
  abstract getPlanForExistingContract(
    tenantId: string,
    schemaName: string,
    planId: string,
    ctx?: { manager: EntityManager },
  ): Promise<CommercialCatalogItem | null>;

  /**
   * IVA propio de los ítems pedidos, activos o no (el contrato ya los referencia). Los
   * identificadores que no son UUID o no existen en el tenant se omiten del resultado.
   *
   * Solo lee (D3): con `ctx` reutiliza la conexión de la transacción del llamante.
   */
  abstract getItemVatTreatments(
    tenantId: string,
    schemaName: string,
    itemIds: string[],
    ctx?: { manager: EntityManager },
    /** Bloque C: con segmento devuelve también `currentBasePrice` del ítem para ese segmento. */
    segment?: CustomerSegment,
  ): Promise<CommercialItemVatReference[]>;
}
