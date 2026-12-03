// otplib@13 trae ESM (@scure/base) que el runner CJS de Jest no carga.
jest.mock('otplib', () => ({
  TOTP: jest.fn(),
  NobleCryptoPlugin: jest.fn(),
  ScureBase32Plugin: jest.fn(),
}));

import 'reflect-metadata';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AccessPermissionKey, UserRole } from '@iwana/shared';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { ContractsController } from '../../crm/contracts/contracts.controller';
import { AttributionsController } from '../../crm/attributions/attributions.controller';
import {
  ContractDocumentsController,
  ExecutionOrderContractController,
} from '../../crm/contracts/documents/contract-documents.controller';
import { ContractSignatureController } from '../../crm/contracts/documents/contract-signature.controller';
import { ExpedientesController } from '../../crm/expedientes/expedientes.controller';
import { ResponsibilitiesController } from '../../crm/responsibilities/responsibilities.controller';
import { PermissionsGuard } from '../guards/permissions.guard';
import { categoryKeys } from './category-keys';

/**
 * ADR-120 ola 5, B3: con `@Roles` retirado, pasa quien tiene la clave. Se ejercen los guards
 * reales sobre los handlers reales y las claves de cada plantilla estándar, o las de un rol de
 * empresa que las recibe sin categoría.
 */
async function passes(
  controller: object,
  method: string,
  role: UserRole,
  keys: ReadonlySet<AccessPermissionKey> = categoryKeys(role),
): Promise<boolean> {
  const reflector = new Reflector();
  const handler = (controller as Record<string, () => unknown>)[method]!;
  const context = {
    getHandler: () => handler,
    getClass: () => (controller as { constructor: () => unknown }).constructor,
    switchToHttp: () => ({
      getRequest: () => ({
        user: { sub: `usr-${role}`, role, type: 'tenant' },
        params: {},
        query: {},
        body: {},
      }),
    }),
  } as unknown as ExecutionContext;
  try {
    const roleOk = new RolesGuard(reflector).canActivate(context);
    const permissionOk = await new PermissionsGuard(reflector, {
      getEffectivePermissionsForUser: async () => [...keys],
    } as never).canActivate(context);
    return roleOk && permissionOk;
  } catch {
    return false;
  }
}

const K = AccessPermissionKey;
const expedientes = ExpedientesController.prototype;

describe('Ola 5: acceso por permiso en las rutas retiradas del techo de roles', () => {
  describe('SR5-01: seis lecturas de subrecursos del expediente (diferencia admitida 3)', () => {
    it.each([
      'getTimeline',
      'getDocumentSupports',
      'getDocumentSupportFile',
      'listContactAttempts',
      'listConsents',
      'listCoverageChecks',
    ])(
      '%s: TECHNICIAN y ACCOUNTANT reciben 403 (plantilla sin la clave); ADMIN y SALES pasan',
      async (method) => {
        expect(await passes(expedientes, method, UserRole.TECHNICIAN)).toBe(false);
        expect(await passes(expedientes, method, UserRole.ACCOUNTANT)).toBe(false);
        expect(await passes(expedientes, method, UserRole.ADMIN)).toBe(true);
        expect(await passes(expedientes, method, UserRole.SALES)).toBe(true);
      },
    );

    it('un rol de empresa con la clave de lectura sí pasa', async () => {
      expect(
        await passes(
          expedientes,
          'getTimeline',
          UserRole.TECHNICIAN,
          new Set([K.CRM_EXPEDIENTES_READ]),
        ),
      ).toBe(true);
    });
  });

  describe('H3 y H1: excepciones decididas', () => {
    it('H3: TECHNICIAN con crm.blocked-data.read pasa el guard de las seis lecturas', async () => {
      for (const method of [
        'getTimeline',
        'getDocumentSupports',
        'getDocumentSupportFile',
        'listContactAttempts',
        'listConsents',
        'listCoverageChecks',
      ]) {
        expect(
          await passes(
            expedientes,
            method,
            UserRole.TECHNICIAN,
            new Set([K.CRM_BLOCKED_DATA_READ]),
          ),
        ).toBe(true);
      }
    });

    it('H1: un perfil de SALES con retry_conversion pasa el guard (la asignación posterior es del administrador)', async () => {
      expect(
        await passes(
          expedientes,
          'retryConversion',
          UserRole.SALES,
          new Set([K.CRM_EXPEDIENTES_RETRY_CONVERSION]),
        ),
      ).toBe(true);
    });
  });

  describe('SR5-07: el soporte de estrato exige también la dirección del titular', () => {
    it('contracts.read sin address.read recibe 403', async () => {
      expect(
        await passes(
          new ContractsController({} as never),
          'getStratumEvidenceSignedUrl',
          UserRole.SALES,
          new Set([K.CRM_CONTRACTS_READ]),
        ),
      ).toBe(false);
    });

    it('contracts.read con address.read pasa', async () => {
      expect(
        await passes(
          new ContractsController({} as never),
          'getStratumEvidenceSignedUrl',
          UserRole.SALES,
          new Set([K.CRM_CONTRACTS_READ, K.CRM_SUBSCRIBERS_ADDRESS_READ]),
        ),
      ).toBe(true);
    });
  });

  describe('P5-5: atribución y responsabilidad ya no se abren a PARTNER (diferencia admitida 5)', () => {
    it.each([
      [AttributionsController.prototype, 'create'],
      [AttributionsController.prototype, 'getCurrent'],
      [AttributionsController.prototype, 'getHistory'],
      [AttributionsController.prototype, 'revoke'],
      [ResponsibilitiesController.prototype, 'getResponsibility'],
      [ResponsibilitiesController.prototype, 'updateResponsibility'],
      [ResponsibilitiesController.prototype, 'getResponsibilityHistory'],
    ])('%#: PARTNER recibe 403 y ADMIN pasa', async (controller, method) => {
      expect(await passes(controller, method, UserRole.PARTNER)).toBe(false);
      expect(await passes(controller, method, UserRole.ADMIN)).toBe(true);
    });
  });

  describe('firma del contrato en la orden: solo `crm.contracts.sign`, no `execute`', () => {
    const signRoutes: Array<[object, string]> = [
      [ContractSignatureController.prototype, 'sign'],
      [ContractSignatureController.prototype, 'view'],
      [ContractDocumentsController.prototype, 'request'],
      [ContractDocumentsController.prototype, 'latest'],
      [ExecutionOrderContractController.prototype, 'get'],
    ];

    it.each(signRoutes)(
      '%#: CONTRACTOR con solo `execute` recibe 403',
      async (controller, method) => {
        expect(
          await passes(
            controller,
            method,
            UserRole.CONTRACTOR,
            new Set([K.OPERATIONS_EXECUTION_ORDERS_EXECUTE]),
          ),
        ).toBe(false);
      },
    );

    it.each(signRoutes)('%#: TECHNICIAN con `sign` pasa', async (controller, method) => {
      expect(
        await passes(controller, method, UserRole.TECHNICIAN, new Set([K.CRM_CONTRACTS_SIGN])),
      ).toBe(true);
    });
  });
});
