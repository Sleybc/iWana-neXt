import { BadRequestException, Injectable } from '@nestjs/common';
import {
  PersonType,
  VatTreatment,
  CustomerSegment,
  ServiceUsage,
  deriveSubscriberServiceUsage,
  isStratumRequired,
} from '@iwana/shared';
import { Subscriber } from './entities/subscriber.entity';
import { hasRealContact } from './subscriber-contact.util';

/**
 * Motor IVA informativo del suscriptor (`subscribers.vat_treatment`); la factura usa
 * `contract.vatSnapshot`.
 *
 * Regla (Ley 1819/2016, Estatuto Tributario Arts. 476-477, ADR-093 D1-D2). El uso lo decide
 * `deriveSubscriberServiceUsage`: residencial solo con persona NATURAL y segmento RESIDENTIAL.
 * - Uso no residencial (jurídica, o natural con otro segmento, tenga o no estrato) → STANDARD (19%)
 * - Uso residencial, estrato 1-2 → EXEMPT (gravado tarifa 0%, se declara)
 * - Uso residencial, estrato 3   → EXCLUDED (fuera del régimen, no se declara)
 * - Uso residencial, estrato 4-6 → STANDARD (IVA 19%)
 *
 * El estrato solo es obligatorio con uso residencial; «Comercial» = estrato null.
 * Las entidades gubernamentales (GOVERNMENT) pagan IVA al 19%.
 */
@Injectable()
export class VatTreatmentService {
  /**
   * Calcula el tratamiento IVA según el uso derivado y el estrato. Un segmento ausente en
   * persona natural cuenta como residencial.
   */
  resolve(
    personType: PersonType,
    stratum: number | null,
    segment?: CustomerSegment | null,
  ): VatTreatment {
    if (stratum !== null && stratum !== undefined && (stratum < 1 || stratum > 6)) {
      throw new BadRequestException({
        code: 'SUBSCRIBER_STRATUM_INVALID',
        message: `Estrato debe ser entre 1 y 6. Recibido: ${stratum}`,
      });
    }

    if (deriveSubscriberServiceUsage(personType, segment) === ServiceUsage.NON_RESIDENTIAL) {
      return VatTreatment.STANDARD;
    }

    if (stratum === null || stratum === undefined) {
      throw new BadRequestException({
        code: 'SUBSCRIBER_STRATUM_INVALID',
        message:
          'Estrato es obligatorio para persona natural residencial. Indica el estrato (1 a 6) o cambia el segmento a uno no residencial.',
      });
    }

    if (stratum <= 2) return VatTreatment.EXEMPT;
    if (stratum === 3) return VatTreatment.EXCLUDED;
    return VatTreatment.STANDARD;
  }

  /**
   * Valida que los campos obligatorios según tipo de persona estén presentes.
   * Retorna un array de errores. Vacío = válido.
   */
  validateRequiredFields(personType: PersonType, data: Partial<Subscriber>): string[] {
    const errors: string[] = [];

    if (personType === PersonType.NATURAL) {
      if (!data.documentType) errors.push('documentType es obligatorio para persona natural');
      if (!data.documentNumberEncrypted) errors.push('documentNumber es obligatorio');
      if (!data.firstName) errors.push('firstName es obligatorio para persona natural');
      if (!data.lastName) errors.push('lastName es obligatorio para persona natural');
      if (
        (data.stratum === null || data.stratum === undefined) &&
        isStratumRequired(personType, data.customerSegment)
      ) {
        errors.push('stratum es obligatorio para persona natural');
      }
      if (
        data.stratum !== null &&
        data.stratum !== undefined &&
        (data.stratum < 1 || data.stratum > 6)
      ) {
        errors.push('stratum debe ser entre 1 y 6');
      }
    }

    if (personType === PersonType.JURIDICA) {
      if (!data.nit) errors.push('nit es obligatorio para persona jurídica');
      if (!data.businessName) errors.push('businessName es obligatorio para persona jurídica');
    }

    // Basta con un canal de contacto; no se inventan valores sustitutos.
    if (!hasRealContact(data)) errors.push('email o phone es obligatorio');
    if (!data.address) errors.push('address es obligatorio');

    return errors;
  }

  /**
   * Aplica el tratamiento IVA y régimen tributario a un subscriber parcial.
   * Útil para calcular automáticamente al crear o actualizar.
   */
  applyTaxFields(
    personType: PersonType,
    stratum: number | null,
    segment: CustomerSegment | null,
  ): { vatTreatment: VatTreatment } {
    return { vatTreatment: this.resolve(personType, stratum, segment) };
  }
}
