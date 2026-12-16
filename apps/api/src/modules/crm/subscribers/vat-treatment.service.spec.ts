import { BadRequestException } from '@nestjs/common';
import { PersonType, CustomerSegment, VatTreatment, DocumentType } from '@iwana/shared';
import { VatTreatmentService } from './vat-treatment.service';
import { Subscriber } from './entities/subscriber.entity';

describe('VatTreatmentService', () => {
  let service: VatTreatmentService;

  beforeEach(() => {
    service = new VatTreatmentService();
  });

  describe('resolve', () => {
    // CA-SUB-01: NATURAL estrato 2 → EXEMPT
    it('NATURAL estrato 2 → EXEMPT (gravado tarifa 0%)', () => {
      const result = service.resolve(PersonType.NATURAL, 2, CustomerSegment.RESIDENTIAL);
      expect(result).toBe(VatTreatment.EXEMPT);
    });

    // CA-SUB-01 adicional: NATURAL estrato 1 → EXEMPT
    it('NATURAL estrato 1 → EXEMPT', () => {
      const result = service.resolve(PersonType.NATURAL, 1, CustomerSegment.RESIDENTIAL);
      expect(result).toBe(VatTreatment.EXEMPT);
    });

    // CA-SUB-02: NATURAL estrato 3 → EXCLUDED
    it('NATURAL estrato 3 → EXCLUDED (fuera del régimen IVA)', () => {
      const result = service.resolve(PersonType.NATURAL, 3, CustomerSegment.RESIDENTIAL);
      expect(result).toBe(VatTreatment.EXCLUDED);
    });

    // CA-SUB-03: NATURAL estrato 5 → STANDARD
    it('NATURAL estrato 5 → STANDARD (IVA 19%)', () => {
      const result = service.resolve(PersonType.NATURAL, 5, CustomerSegment.RESIDENTIAL);
      expect(result).toBe(VatTreatment.STANDARD);
    });

    // CA-SUB-03 adicional: NATURAL estrato 4 → STANDARD
    it('NATURAL estrato 4 → STANDARD', () => {
      const result = service.resolve(PersonType.NATURAL, 4, CustomerSegment.SOHO);
      expect(result).toBe(VatTreatment.STANDARD);
    });

    // CA-SUB-03 adicional: NATURAL estrato 6 → STANDARD
    it('NATURAL estrato 6 → STANDARD', () => {
      const result = service.resolve(PersonType.NATURAL, 6, CustomerSegment.CORPORATE);
      expect(result).toBe(VatTreatment.STANDARD);
    });

    // CA-SUB-04: JURIDICA cualquier estrato → STANDARD
    it('JURIDICA con cualquier estrato → STANDARD', () => {
      expect(service.resolve(PersonType.JURIDICA, 1, CustomerSegment.PYME)).toBe(
        VatTreatment.STANDARD,
      );
      expect(service.resolve(PersonType.JURIDICA, 3, CustomerSegment.CORPORATE)).toBe(
        VatTreatment.STANDARD,
      );
      expect(service.resolve(PersonType.JURIDICA, 6, CustomerSegment.WHOLESALE)).toBe(
        VatTreatment.STANDARD,
      );
    });

    // CA-SUB-04 adicional: JURIDICA sin estrato → STANDARD (estrato no aplica)
    it('JURIDICA sin estrato → STANDARD (estrato no requerido)', () => {
      expect(service.resolve(PersonType.JURIDICA, null, CustomerSegment.PYME)).toBe(
        VatTreatment.STANDARD,
      );
    });

    // CA-SUB-05: JURIDICA GOVERNMENT → STANDARD (no exento)
    it('JURIDICA segmento GOVERNMENT → STANDARD (entidades gubernamentales pagan IVA)', () => {
      expect(service.resolve(PersonType.JURIDICA, null, CustomerSegment.GOVERNMENT)).toBe(
        VatTreatment.STANDARD,
      );
      expect(service.resolve(PersonType.JURIDICA, 3, CustomerSegment.GOVERNMENT)).toBe(
        VatTreatment.STANDARD,
      );
    });

    // CA-SUB-06: NATURAL sin estrato → error 400
    it('NATURAL sin estrato → BadRequestException', () => {
      expect(() => service.resolve(PersonType.NATURAL, null, CustomerSegment.RESIDENTIAL)).toThrow(
        BadRequestException,
      );
      expect(() => service.resolve(PersonType.NATURAL, null, CustomerSegment.RESIDENTIAL)).toThrow(
        'Estrato es obligatorio para persona natural',
      );
    });

    // Estrato fuera de rango
    it('NATURAL estrato 0 → BadRequestException', () => {
      expect(() => service.resolve(PersonType.NATURAL, 0, CustomerSegment.RESIDENTIAL)).toThrow(
        BadRequestException,
      );
    });

    it('NATURAL estrato 7 → BadRequestException', () => {
      expect(() => service.resolve(PersonType.NATURAL, 7, CustomerSegment.RESIDENTIAL)).toThrow(
        BadRequestException,
      );
    });

    // ADR-093 D1-D2: el uso decide el IVA. Cambia la expectativa anterior («el segmento no afecta»):
    // un natural con segmento no residencial paga 19 % aunque tenga estrato 1-3.
    it('natural residencial: el estrato decide (1 EXEMPT, 3 EXCLUDED, 4 STANDARD)', () => {
      const r = CustomerSegment.RESIDENTIAL;
      expect(service.resolve(PersonType.NATURAL, 1, r)).toBe(VatTreatment.EXEMPT);
      expect(service.resolve(PersonType.NATURAL, 3, r)).toBe(VatTreatment.EXCLUDED);
      expect(service.resolve(PersonType.NATURAL, 4, r)).toBe(VatTreatment.STANDARD);
    });

    it('natural con segmento no residencial → STANDARD, con o sin estrato', () => {
      for (const segment of [
        CustomerSegment.SOHO,
        CustomerSegment.PYME,
        CustomerSegment.CORPORATE,
        CustomerSegment.GOVERNMENT,
        CustomerSegment.WHOLESALE,
      ]) {
        expect(service.resolve(PersonType.NATURAL, null, segment)).toBe(VatTreatment.STANDARD);
        expect(service.resolve(PersonType.NATURAL, 2, segment)).toBe(VatTreatment.STANDARD);
      }
    });

    it('natural SOHO con estrato 0 o 7 → 400: el 0 del recibo nunca se guarda', () => {
      for (const stratum of [0, 7]) {
        expect(() => service.resolve(PersonType.NATURAL, stratum, CustomerSegment.SOHO)).toThrow(
          BadRequestException,
        );
      }
    });

    it('natural sin segmento cuenta como residencial: sin estrato rechaza (falla cerrado)', () => {
      expect(() => service.resolve(PersonType.NATURAL, null)).toThrow(BadRequestException);
      expect(service.resolve(PersonType.NATURAL, 2)).toBe(VatTreatment.EXEMPT);
    });
  });

  describe('validateRequiredFields', () => {
    // CA-SUB-07: JURIDICA sin NIT → error
    it('JURIDICA sin NIT → error documentando campo obligatorio', () => {
      const data: Partial<Subscriber> = {
        personType: PersonType.JURIDICA,
        businessName: 'Empresa XYZ',
        emailEncrypted: 'encrypted-email',
        phoneEncrypted: 'encrypted-phone',
        address: 'Calle 1 #2-3',
      };
      const errors = service.validateRequiredFields(PersonType.JURIDICA, data);
      expect(errors).toContain('nit es obligatorio para persona jurídica');
    });

    it('JURIDICA sin businessName → error', () => {
      const data: Partial<Subscriber> = {
        personType: PersonType.JURIDICA,
        nit: '900123456',
        emailEncrypted: 'encrypted-email',
        phoneEncrypted: 'encrypted-phone',
        address: 'Calle 1 #2-3',
      };
      const errors = service.validateRequiredFields(PersonType.JURIDICA, data);
      expect(errors).toContain('businessName es obligatorio para persona jurídica');
    });

    it('NATURAL sin documento → error', () => {
      const data: Partial<Subscriber> = {
        personType: PersonType.NATURAL,
        firstName: 'Juan',
        lastName: 'Pérez',
        stratum: 3,
        emailEncrypted: 'encrypted-email',
        phoneEncrypted: 'encrypted-phone',
        address: 'Calle 1 #2-3',
      };
      const errors = service.validateRequiredFields(PersonType.NATURAL, data);
      expect(errors).toContain('documentType es obligatorio para persona natural');
      expect(errors).toContain('documentNumber es obligatorio');
    });

    it('NATURAL sin estrato → error', () => {
      const data: Partial<Subscriber> = {
        personType: PersonType.NATURAL,
        documentType: DocumentType.CC,
        documentNumberEncrypted: 'encrypted-doc',
        firstName: 'Juan',
        lastName: 'Pérez',
        emailEncrypted: 'encrypted-email',
        phoneEncrypted: 'encrypted-phone',
        address: 'Calle 1 #2-3',
      };
      const errors = service.validateRequiredFields(PersonType.NATURAL, data);
      expect(errors).toContain('stratum es obligatorio para persona natural');
    });

    it('NATURAL SOHO sin estrato → sin error de estrato (comercial)', () => {
      const data: Partial<Subscriber> = {
        personType: PersonType.NATURAL,
        customerSegment: CustomerSegment.SOHO,
        documentType: DocumentType.CC,
        documentNumberEncrypted: 'encrypted-doc',
        firstName: 'Juan',
        lastName: 'Pérez',
        emailEncrypted: 'encrypted-email',
        phoneEncrypted: 'encrypted-phone',
        address: 'Calle 1 #2-3',
      };
      expect(service.validateRequiredFields(PersonType.NATURAL, data)).toEqual([]);
    });

    it('NATURAL residencial sin estrato → error', () => {
      const data: Partial<Subscriber> = {
        personType: PersonType.NATURAL,
        customerSegment: CustomerSegment.RESIDENTIAL,
        documentType: DocumentType.CC,
        documentNumberEncrypted: 'encrypted-doc',
        firstName: 'Juan',
        lastName: 'Pérez',
        emailEncrypted: 'encrypted-email',
        phoneEncrypted: 'encrypted-phone',
        address: 'Calle 1 #2-3',
      };
      expect(service.validateRequiredFields(PersonType.NATURAL, data)).toContain(
        'stratum es obligatorio para persona natural',
      );
    });

    it('NATURAL con estrato fuera de rango → error', () => {
      const data: Partial<Subscriber> = {
        personType: PersonType.NATURAL,
        documentType: DocumentType.CC,
        documentNumberEncrypted: 'encrypted-doc',
        firstName: 'Juan',
        lastName: 'Pérez',
        stratum: 8,
        emailEncrypted: 'encrypted-email',
        phoneEncrypted: 'encrypted-phone',
        address: 'Calle 1 #2-3',
      };
      const errors = service.validateRequiredFields(PersonType.NATURAL, data);
      expect(errors).toContain('stratum debe ser entre 1 y 6');
    });

    it('acepta el teléfono cuando falta el correo', () => {
      const data: Partial<Subscriber> = {
        personType: PersonType.NATURAL,
        documentType: DocumentType.CC,
        documentNumberEncrypted: 'encrypted-doc',
        firstName: 'Juan',
        lastName: 'Pérez',
        stratum: 3,
        phoneEncrypted: 'encrypted-phone',
        address: 'Calle 1 #2-3',
      };
      const errors = service.validateRequiredFields(PersonType.NATURAL, data);
      expect(errors).not.toContain('email o phone es obligatorio');
    });

    it('acepta el correo cuando falta el teléfono', () => {
      const data: Partial<Subscriber> = {
        personType: PersonType.NATURAL,
        documentType: DocumentType.CC,
        documentNumberEncrypted: 'encrypted-doc',
        firstName: 'Juan',
        lastName: 'Pérez',
        stratum: 3,
        emailEncrypted: 'encrypted-email',
        address: 'Calle 1 #2-3',
      };
      const errors = service.validateRequiredFields(PersonType.NATURAL, data);
      expect(errors).not.toContain('email o phone es obligatorio');
    });

    it('campos compartidos obligatorios — sin address → error', () => {
      const data: Partial<Subscriber> = {
        personType: PersonType.NATURAL,
        documentType: DocumentType.CC,
        documentNumberEncrypted: 'encrypted-doc',
        firstName: 'Juan',
        lastName: 'Pérez',
        stratum: 3,
        emailEncrypted: 'encrypted-email',
        phoneEncrypted: 'encrypted-phone',
      };
      const errors = service.validateRequiredFields(PersonType.NATURAL, data);
      expect(errors).toContain('address es obligatorio');
    });

    it('NATURAL con todos los campos → sin errores', () => {
      const data: Partial<Subscriber> = {
        personType: PersonType.NATURAL,
        documentType: DocumentType.CC,
        documentNumberEncrypted: 'encrypted-doc',
        firstName: 'Juan',
        lastName: 'Pérez',
        stratum: 3,
        emailEncrypted: 'encrypted-email',
        phoneEncrypted: 'encrypted-phone',
        address: 'Calle 1 #2-3',
      };
      const errors = service.validateRequiredFields(PersonType.NATURAL, data);
      expect(errors).toHaveLength(0);
    });

    it('JURIDICA con todos los campos → sin errores', () => {
      const data: Partial<Subscriber> = {
        personType: PersonType.JURIDICA,
        nit: '900123456',
        nitVerificationDigit: '7',
        businessName: 'Empresa XYZ S.A.S.',
        emailEncrypted: 'encrypted-email',
        phoneEncrypted: 'encrypted-phone',
        address: 'Calle 1 #2-3',
      };
      const errors = service.validateRequiredFields(PersonType.JURIDICA, data);
      expect(errors).toHaveLength(0);
    });
  });

  describe('applyTaxFields', () => {
    it('NATURAL estrato 2 RESIDENTIAL → EXEMPT', () => {
      const result = service.applyTaxFields(PersonType.NATURAL, 2, CustomerSegment.RESIDENTIAL);
      expect(result.vatTreatment).toBe(VatTreatment.EXEMPT);
    });

    it('JURIDICA GOVERNMENT → STANDARD', () => {
      const result = service.applyTaxFields(PersonType.JURIDICA, null, CustomerSegment.GOVERNMENT);
      expect(result.vatTreatment).toBe(VatTreatment.STANDARD);
    });

    it('NATURAL estrato 4 CORPORATE → STANDARD', () => {
      const result = service.applyTaxFields(PersonType.NATURAL, 4, CustomerSegment.CORPORATE);
      expect(result.vatTreatment).toBe(VatTreatment.STANDARD);
    });
  });
});
