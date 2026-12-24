import { NotFoundException } from '@nestjs/common';
import type { QueryRunner } from 'typeorm';
import { titularAnonymizedConflict } from '../subscribers/guards/titular-anonymized-conflict';
import { ExpedienteRecord } from './entities/expediente-record.entity';

/**
 * Bloquea la fila del expediente hasta el fin de la transacción y rechaza un titular anonimizado.
 * Toda escritura sobre un expediente pasa por aquí antes de leer lo que va a cambiar.
 */
export async function lockExpedienteForMutation(
  qr: QueryRunner,
  expedienteId: string,
  tenantId: string,
): Promise<ExpedienteRecord> {
  const expediente = await qr.manager.findOne(ExpedienteRecord, {
    where: { id: expedienteId, tenantId },
    lock: { mode: 'pessimistic_write' },
  });
  if (!expediente) throw new NotFoundException(`Expediente ${expedienteId} no encontrado`);
  if (expediente.anonymizedAt != null) throw titularAnonymizedConflict();
  return expediente;
}
