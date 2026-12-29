import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { PrivacyMark } from '@iwana/shared';
import { DataSource, EntityManager, In } from 'typeorm';
import { PartyPrivacyMarkEntity } from '../entities/party-privacy-mark.entity';
import { IPrivacyMarksReadPort } from '../ports/privacy-marks-read.port';
import { withPrivacyTenant } from '../ports/privacy-tenant-query';

@Injectable()
export class PrivacyMarksAdapter implements IPrivacyMarksReadPort {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async activeMarks(
    partyIds: string[],
    ctx?: { manager: EntityManager },
  ): Promise<Record<string, PrivacyMark[]>> {
    if (partyIds.length === 0) return {};

    // Con contexto se reutiliza la transacción del llamante; sin él la lectura
    // abre su propia transacción tenant, como antes.
    const rows = ctx
      ? await this.loadMarkRows(partyIds, ctx.manager)
      : await withPrivacyTenant(this.dataSource, (manager) => this.loadMarkRows(partyIds, manager));

    const latest = new Map<string, PartyPrivacyMarkEntity>();
    for (const row of rows) {
      if (!latest.has(`${row.partyId}:${row.mark}`)) {
        latest.set(`${row.partyId}:${row.mark}`, row);
      }
    }
    // Los identificadores se comparan normalizados; la respuesta usa la clave pedida.
    const active = new Map<string, PrivacyMark[]>(partyIds.map((id) => [id.toLowerCase(), []]));
    for (const row of latest.values()) {
      if (row.event !== 'OPEN') continue;
      const marks = active.get(row.partyId.toLowerCase());
      if (!marks)
        throw new Error('Hay una marca de privacidad que no corresponde a lo consultado.');
      marks.push(row.mark as PrivacyMark);
    }
    return Object.fromEntries(partyIds.map((id) => [id, active.get(id.toLowerCase()) ?? []]));
  }

  async partyIdsWithActiveMark(
    mark: PrivacyMark,
    ctx?: { manager: EntityManager },
  ): Promise<string[]> {
    const rows = ctx
      ? await this.loadMarkRowsByMark(mark, ctx.manager)
      : await withPrivacyTenant(this.dataSource, (manager) =>
          this.loadMarkRowsByMark(mark, manager),
        );
    const latest = new Map<string, PartyPrivacyMarkEntity>();
    for (const row of rows) {
      if (!latest.has(`${row.partyId}:${row.mark}`)) {
        latest.set(`${row.partyId}:${row.mark}`, row);
      }
    }
    const blocked: string[] = [];
    for (const row of latest.values()) {
      if (row.event === 'OPEN') {
        blocked.push(row.partyId);
      }
    }
    return blocked;
  }

  /** Lectura de marcas sobre el manager recibido (propio o de la transacción). */
  private loadMarkRows(
    partyIds: string[],
    manager: EntityManager,
  ): Promise<PartyPrivacyMarkEntity[]> {
    return manager.getRepository(PartyPrivacyMarkEntity).find({
      where: { partyId: In(partyIds) },
      order: { occurredAt: 'DESC', id: 'DESC' },
    });
  }

  private loadMarkRowsByMark(
    mark: PrivacyMark,
    manager: EntityManager,
  ): Promise<PartyPrivacyMarkEntity[]> {
    return manager.getRepository(PartyPrivacyMarkEntity).find({
      where: { mark },
      order: { occurredAt: 'DESC', id: 'DESC' },
    });
  }
}
