# MOD10 — CUN de la PQR (D-6) y fecha de presentación con plazo visible (D-2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `executing-plans` (subagent mode recommended) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cada PQR recibe su CUN de 16 dígitos (Circular SIC 5 de 2022, 3.1.1) y su plazo legal de 15 días hábiles se cuenta desde la fecha de presentación y se ve en la bandeja.

**Architecture:** Dos partes que salen por separado, cada una con su migración tenant: A (D-6, migración 223) y B (D-2, migración 224). El consecutivo del CUN se reserva en la transacción que crea la PQR con un contador por `(tenant_id, año)`. El CUN se compone cuando la empresa tiene su IO. El IO vive en `tenants.settings` (portal → Configuración) y llega a assurance por un puerto de lectura, como `WfmTenantSettingsReadPort`. El plazo PQR se copia a `support_tickets.sla_resolve_by_at`, así que la bandeja, el estado «en riesgo / vencido» y los avisos funcionan sin otro cambio.

**Tech Stack:** NestJS + TypeORM (PostgreSQL por schema), Zod, Jest, Next.js App Router (portal), Playwright.

**Fuente:** [spec 2026-11-29 §3.1 y §3.2](../specs/2026-11-29-mod10-pqr-resolucion-registro.md). El plan no reinterpreta la norma: cita la spec.

---

## 0. G0 — bloqueos y decisiones antes de ejecutar

**No se ejecuta ninguna tarea de código hasta cerrar esta sección** (spec §3.1 «Requisitos antes del G0» y §3.2 «Antes del G0»; AGENTS.md → Regulatory Reference Map).

| # | Qué | Bloquea | Quién |
| --- | --- | --- | --- |
| G0-1 | J-1: alcance de la «suspensión temporal» de 2.1.24.2 (Res. CRC 7811 de 2025 y 8171 de 2026) | A y B | Abogado |
| G0-2 | Leer en texto literal el anexo técnico de la SIC sobre «fecha y hora de radicación» | B | Quien redacta el G0; si confirma algo distinto de §3.2, se enmienda la spec antes |
| G0-3 | **Quién es «supervisor»** para corregir la fecha de presentación (spec §3.2.2). No existe ese rol en `UserRole`. Propuesta: `UserRole.ADMIN`. | B, Tarea B5 | CTO |
| G0-4 | **CUN de las PQR existentes.** La spec no lo dice. Propuesta: la migración 223 les reserva año y consecutivo por orden de `created_at`, porque toda PQR presentada debe tener CUN (2.1.24.2). Alternativa: dejarlas sin CUN, rotuladas «anterior al CUN». | A, Tarea A1 | CTO |
| G0-5 | **Desviación de diseño en el CUN pendiente** (spec §3.1.5). El consecutivo se reserva **al crear la PQR**, aunque falte el IO; al configurarlo solo se compone `IO + AA + CR`. Así el orden ascendente de SIC 3.1.1 sigue el orden de radicación, no el de asignación tardía. La spec dice «se asigna al configurar el IO», con el mismo resultado visible. | A | CTO (aprobar o volver a la letra de la spec) |
| G0-6 | Sin `CHECK` de formato en `pqr_cun`: la validación queda en código. Con un `CHECK`, la migración pasaría a excepción síncrona de ADR-107 D3. | A | CTO, solo si quiere el `CHECK` |

**Aprobado por el CTO el 2026-11-30:** G0-3 (`UserRole.ADMIN`), G0-4 (backfill de CUN a las PQR existentes), G0-5 (consecutivo reservado al crear) y G0-6 (sin `CHECK`). G0-2 cerrado el 2026-11-30: el anexo técnico no contradice la spec §3.2 (ver la tabla de la spec). Sigue abierto G0-1 (J-1); J-8 (reinicio del consecutivo) no bloquea: el plan usa el 1 de enero y cambiarlo es una línea en `PqrCunService.reserve`.

Línea base de pruebas al iniciar la ola (skill `iwana-test-evidence`): `@iwana/api`, `@iwana/db`, `@iwana/shared` y `@iwana/portal`, sin caché. Las corridas van en serie y con pocos workers: el equipo se satura.

---

## Mapa de archivos

**Parte A — CUN (D-6)**

| Archivo | Responsabilidad |
| --- | --- |
| Crear `packages/database/src/migrations/tenant/223_pqr_cun.ts` (+ `.spec.ts`) | Columnas `pqr_cun`, `pqr_cun_year` y `pqr_cun_seq` en `support_tickets`, índices únicos parciales, tabla `pqr_cun_counters` y backfill según G0-4 |
| Modificar `packages/database/src/migrations/tenant/runner.ts` | Registrar la 223 |
| Modificar `packages/database/src/entities/support-ticket.entity.ts` | Tres columnas nuevas |
| Crear `packages/shared/src/assurance/pqr-cun.ts` (+ `.spec.ts`) | `composePqrCun`, `isValidPqrOperatorCode` y `bogotaYear` (funciones puras) |
| Crear `apps/api/src/modules/assurance/services/pqr-cun.service.ts` (+ `.spec.ts`) | Reservar consecutivo y componer pendientes |
| Crear `apps/api/src/modules/assurance/ports/assurance-tenant-settings-read.port.ts` y `.adapter.ts` | Leer el IO de la empresa |
| Crear `apps/api/src/modules/assurance/listeners/pqr-operator-code.listener.ts` | Escuchar el cambio de IO y componer los pendientes |
| Modificar `apps/api/src/modules/tenant/dto/tenant-self-update.dto.ts`, `dto/tenant-self.dto.ts`, `tenant.service.ts` | `pqrOperatorCode` en la configuración de la empresa, con auditoría y evento |
| Crear `apps/api/src/modules/tenant/events/tenant-settings.events.ts` | Evento `tenant.pqr-operator-code.set` |
| Modificar `apps/api/src/modules/assurance/services/tickets.service.ts`, `assurance.module.ts`, `ticket-detail.openapi.ts`, `ticket-list.openapi.ts` | Reservar al crear y exponer `pqrCun` |
| Modificar `apps/portal/src/components/settings/OperationalSettingsForm.tsx`, `assurance/TicketListItem.tsx`, `assurance/AssuranceTicketDetail.tsx`, `assurance/assurance-ticket-model.ts`, `lib/api-client.ts` | Campo IO, CUN visible y aviso de CUN pendiente |
| Test `apps/api/src/modules/assurance/tests/pqr-cun.postgres.integration.spec.ts` | Concurrencia, reversión, aislamiento y pendientes |

**Parte B — fecha de presentación (D-2)**

| Archivo | Responsabilidad |
| --- | --- |
| Crear `packages/database/src/migrations/tenant/224_pqr_received_at.ts` (+ `.spec.ts`) | `support_tickets.pqr_received_at`; backfill con `created_at` y copia de `deadline_at` a `sla_resolve_by_at` |
| Modificar `apps/api/src/modules/assurance/services/sla.service.ts` (+ spec) | `calculatePqrDeadline` en America/Bogota, al final del día hábil 15; inicio de ventana desde `pqr_received_at` |
| Modificar `apps/api/src/modules/assurance/services/ticket-list-sql.ts` | Espejo SQL del inicio de ventana |
| Modificar `apps/api/src/modules/assurance/dto/index.ts` | `pqrReceivedAt` y `pqrReceivedAtReason` al crear; esquema de la corrección |
| Modificar `apps/api/src/modules/assurance/services/tickets.service.ts`, `pqr.service.ts`, `assurance.controller.ts` | Fijar la fecha y el plazo al crear; corrección `PATCH /tickets/:id/pqr-received-at` |
| Modificar `apps/portal/src/components/assurance/AssuranceCreateTicketForm.tsx`, `AssuranceTicketDetail.tsx` | Campo «Fecha de presentación», justificación y acción de corregir |
| Test `apps/api/src/modules/assurance/tests/pqr-received-at.postgres.integration.spec.ts` | Plazo, corrección, bandeja e historial |

---

## Parte A — CUN (D-6)

### Task A1: funciones puras del CUN

**Files:**
- Create: `packages/shared/src/assurance/pqr-cun.ts`
- Test: `packages/shared/src/assurance/pqr-cun.spec.ts`
- Modify: `packages/shared/src/index.ts` (export)

- [ ] **Step 1: Write the failing test**

```ts
import { bogotaYear, composePqrCun, isValidPqrOperatorCode } from './pqr-cun';

describe('CUN de la PQR (Circular SIC 5 de 2022, 3.1.1)', () => {
  it('compone IO (4) + AA (2) + CR (10) = 16 dígitos', () => {
    expect(composePqrCun('1234', 2026, 7)).toBe('1234260000000007');
  });

  it('rechaza un IO que no tenga 4 dígitos', () => {
    expect(isValidPqrOperatorCode('123')).toBe(false);
    expect(isValidPqrOperatorCode('12a4')).toBe(false);
    expect(isValidPqrOperatorCode('0042')).toBe(true);
    expect(() => composePqrCun('12', 2026, 1)).toThrow(/IO/u);
  });

  it('rechaza un consecutivo fuera de 1..9999999999', () => {
    expect(() => composePqrCun('1234', 2026, 0)).toThrow(/consecutivo/u);
    expect(() => composePqrCun('1234', 2026, 10_000_000_000)).toThrow(/consecutivo/u);
  });

  it('toma el año en America/Bogota, no en UTC', () => {
    // 2027-01-01T03:00Z es todavía 31 de diciembre de 2026 en Bogotá (UTC-5).
    expect(bogotaYear(new Date('2027-01-01T03:00:00Z'))).toBe(2026);
    expect(bogotaYear(new Date('2027-01-01T05:00:00Z'))).toBe(2027);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @iwana/shared exec jest src/assurance/pqr-cun.spec.ts`
Expected: FAIL with "Cannot find module './pqr-cun'"

- [ ] **Step 3: Write minimal implementation**

```ts
/** Offset fijo de Colombia: sin horario de verano desde 1993. */
// atajo: offset fijo UTC-5; revisar si Colombia adopta horario de verano.
const BOGOTA_OFFSET_MS = -5 * 60 * 60 * 1000;
const MAX_SEQ = 9_999_999_999;

export function bogotaYear(at: Date): number {
  return new Date(at.getTime() + BOGOTA_OFFSET_MS).getUTCFullYear();
}

export function isValidPqrOperatorCode(code: string): boolean {
  return /^\d{4}$/u.test(code);
}

/** CUN = IO (4, lo asigna la SIC) + AA (2, año de radicación) + CR (10, consecutivo anual). */
export function composePqrCun(operatorCode: string, year: number, seq: number): string {
  if (!isValidPqrOperatorCode(operatorCode)) throw new Error('IO del CUN inválido: 4 dígitos.');
  if (!Number.isInteger(seq) || seq < 1 || seq > MAX_SEQ)
    throw new Error('Consecutivo del CUN fuera de rango.');
  return `${operatorCode}${String(year % 100).padStart(2, '0')}${String(seq).padStart(10, '0')}`;
}
```

Add to `packages/shared/src/index.ts`: `export * from './assurance/pqr-cun';`

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @iwana/shared exec jest src/assurance/pqr-cun.spec.ts`
Expected: PASS (4 tests)

### Task A2: migración tenant 223

Usar la skill `iwana-tenant-migration`.

**Files:**
- Create: `packages/database/src/migrations/tenant/223_pqr_cun.ts`
- Test: `packages/database/src/migrations/tenant/223_pqr_cun.spec.ts`
- Modify: `packages/database/src/migrations/tenant/runner.ts` (import + lista, después de `WorkOrderImportColumns2220000000222`)
- Modify: `packages/database/src/entities/support-ticket.entity.ts`

- [ ] **Step 1: Write the failing test** (mismo patrón que `222_work_order_import_columns.spec.ts`: espía de `queryRunner.query`)

```ts
import { PqrCun2230000000223 } from './223_pqr_cun';

function capture() {
  const sql: string[] = [];
  const queryRunner = { query: jest.fn(async (q: string) => { sql.push(q); return []; }) };
  return { sql, queryRunner };
}

describe('Migración 223 — CUN de la PQR', () => {
  it('up crea columnas, índices únicos parciales y el contador por año', async () => {
    const { sql, queryRunner } = capture();
    await new PqrCun2230000000223().up(queryRunner as never);
    const all = sql.join('\n');
    expect(all).toMatch(/ADD COLUMN IF NOT EXISTS pqr_cun varchar\(16\) NULL/u);
    expect(all).toMatch(/uq_support_tickets_tenant_pqr_cun[\s\S]*WHERE pqr_cun IS NOT NULL/u);
    expect(all).toMatch(/uq_support_tickets_tenant_pqr_cun_seq[\s\S]*\(tenant_id, pqr_cun_year, pqr_cun_seq\)/u);
    expect(all).toMatch(/CREATE TABLE IF NOT EXISTS pqr_cun_counters/u);
    expect(all).toMatch(/PRIMARY KEY \(tenant_id, year\)/u);
  });

  it('down retira todo lo que creó up', async () => {
    const { sql, queryRunner } = capture();
    await new PqrCun2230000000223().down(queryRunner as never);
    const all = sql.join('\n');
    expect(all).toMatch(/DROP TABLE IF EXISTS pqr_cun_counters/u);
    expect(all).toMatch(/DROP COLUMN IF EXISTS pqr_cun_seq/u);
    expect(all).toMatch(/DROP COLUMN IF EXISTS pqr_cun_year/u);
    expect(all).toMatch(/DROP COLUMN IF EXISTS pqr_cun\b/u);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @iwana/db exec jest src/migrations/tenant/223_pqr_cun.spec.ts`
Expected: FAIL with "Cannot find module './223_pqr_cun'"

- [ ] **Step 3: Write minimal implementation**

```ts
import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migración 223 — CUN de la PQR (spec 2026-11-29 §3.1, D-6; Circular SIC 5 de 2022, 3.1.1).
 *
 * Schema tenant. Cambios:
 * - `support_tickets.pqr_cun varchar(16) NULL`: CUN compuesto; nulo fuera de PQR o con el IO
 *   pendiente. Índice único parcial por `(tenant_id, pqr_cun)`.
 * - `support_tickets.pqr_cun_year smallint NULL` y `pqr_cun_seq bigint NULL`: año (Bogotá) y
 *   consecutivo reservados al crear la PQR, aunque falte el IO (G0-5). Índice único parcial por
 *   `(tenant_id, pqr_cun_year, pqr_cun_seq)`.
 * - `pqr_cun_counters (tenant_id, year, last_seq)`: contador sin huecos; se incrementa con
 *   `INSERT … ON CONFLICT DO UPDATE` en la transacción que crea la PQR.
 * - Backfill (G0-4): reserva año y consecutivo a las PQR existentes por orden de `created_at`.
 *
 * Sin NOT NULL, CHECK ni FK: no es excepción síncrona de ADR-107 D3.
 * Reversibilidad: `down()` retira tabla, índices y columnas. Los CUN emitidos se pierden; antes
 * de revertir con CUN ya comunicados a usuarios, restaurar desde backup.
 */
export class PqrCun2230000000223 implements MigrationInterface {
  name = 'PqrCun2230000000223';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE support_tickets
        ADD COLUMN IF NOT EXISTS pqr_cun varchar(16) NULL,
        ADD COLUMN IF NOT EXISTS pqr_cun_year smallint NULL,
        ADD COLUMN IF NOT EXISTS pqr_cun_seq bigint NULL
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_support_tickets_tenant_pqr_cun
        ON support_tickets (tenant_id, pqr_cun) WHERE pqr_cun IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_support_tickets_tenant_pqr_cun_seq
        ON support_tickets (tenant_id, pqr_cun_year, pqr_cun_seq) WHERE pqr_cun_seq IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS pqr_cun_counters (
        tenant_id uuid NOT NULL,
        year smallint NOT NULL,
        last_seq bigint NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (tenant_id, year)
      )
    `);
    // G0-4: PQR existentes, en orden de radicación, con el año de Bogotá.
    await queryRunner.query(`
      WITH numbered AS (
        SELECT id, tenant_id,
               EXTRACT(YEAR FROM created_at AT TIME ZONE 'America/Bogota')::smallint AS y,
               ROW_NUMBER() OVER (
                 PARTITION BY tenant_id, EXTRACT(YEAR FROM created_at AT TIME ZONE 'America/Bogota')
                 ORDER BY created_at, id
               ) AS seq
          FROM support_tickets
         WHERE type::text = 'PQR' AND pqr_cun_seq IS NULL
      )
      UPDATE support_tickets st
         SET pqr_cun_year = n.y, pqr_cun_seq = n.seq
        FROM numbered n
       WHERE st.id = n.id
    `);
    await queryRunner.query(`
      INSERT INTO pqr_cun_counters (tenant_id, year, last_seq)
      SELECT tenant_id, pqr_cun_year, MAX(pqr_cun_seq)
        FROM support_tickets
       WHERE pqr_cun_seq IS NOT NULL
       GROUP BY tenant_id, pqr_cun_year
      ON CONFLICT (tenant_id, year) DO NOTHING
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS pqr_cun_counters`);
    await queryRunner.query(`DROP INDEX IF EXISTS uq_support_tickets_tenant_pqr_cun_seq`);
    await queryRunner.query(`DROP INDEX IF EXISTS uq_support_tickets_tenant_pqr_cun`);
    await queryRunner.query(`
      ALTER TABLE support_tickets
        DROP COLUMN IF EXISTS pqr_cun_seq,
        DROP COLUMN IF EXISTS pqr_cun_year,
        DROP COLUMN IF EXISTS pqr_cun
    `);
  }
}
```

Si el CTO elige «sin CUN» en G0-4, borrar los dos bloques de backfill y su prueba.

In `support-ticket.entity.ts`, after `slaResolveByAt`:

```ts
  /** CUN de la PQR (16 dígitos); nulo fuera de PQR o mientras falte el IO de la empresa. */
  @Column({ name: 'pqr_cun', type: 'varchar', length: 16, nullable: true })
  pqrCun: string | null;

  /** Año de radicación (Bogotá) reservado para el CUN. */
  @Column({ name: 'pqr_cun_year', type: 'smallint', nullable: true })
  pqrCunYear: number | null;

  /** Consecutivo anual reservado para el CUN. */
  @Column({ name: 'pqr_cun_seq', type: 'bigint', nullable: true, transformer: { to: (v: number | null) => v, from: (v: string | null) => (v === null ? null : Number(v)) } })
  pqrCunSeq: number | null;
```

Registrar en `runner.ts`: `import { PqrCun2230000000223 } from './223_pqr_cun';` y añadirla a la lista después de `WorkOrderImportColumns2220000000222`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @iwana/db exec jest src/migrations/tenant/223_pqr_cun.spec.ts src/migrations/tenant/migration-order.spec.ts`
Expected: PASS

### Task A3: IO en la configuración de la empresa

**Files:**
- Modify: `apps/api/src/modules/tenant/dto/tenant-self-update.dto.ts:317-350`
- Modify: `apps/api/src/modules/tenant/dto/tenant-self.dto.ts:127-157`
- Modify: `apps/api/src/modules/tenant/tenant.service.ts` (`updateTenantSelfSettings`, `toSelfSettingsDto`)
- Create: `apps/api/src/modules/tenant/events/tenant-settings.events.ts`
- Test: `apps/api/src/modules/tenant/tenant-settings.spec.ts` (añadir casos)

- [ ] **Step 1: Write the failing test** (añadir a `tenant-settings.spec.ts`, usando el `service`, `tenantRepo`, `auditService` y `eventEmitter` simulados que ya arma ese archivo)

```ts
describe('IO del CUN (spec 2026-11-29 §3.1.4)', () => {
  it('guarda el IO, lo audita y emite el evento para componer los CUN pendientes', async () => {
    const result = await service.updateTenantSelfSettings(tenantId, { pqrOperatorCode: '0042' }, actorId);

    expect(result.pqrOperatorCode).toBe('0042');
    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({ entityType: 'TenantSettings', userId: actorId }),
    );
    expect(eventEmitter.emitAsync).toHaveBeenCalledWith('tenant.pqr-operator-code.set', {
      tenantId,
      schemaName: expect.any(String),
    });
  });

  it('devuelve null si la empresa no ha configurado el IO', async () => {
    expect((await service.getTenantSelfSettings(tenantId)).pqrOperatorCode).toBeNull();
  });
});
```

Y en el spec del DTO (`class-validator`): `pqrOperatorCode: '123'` debe dar error con el mensaje `El código de operador del CUN son 4 dígitos.`

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @iwana/api exec jest src/modules/tenant/tenant-settings.spec.ts`
Expected: FAIL (`pqrOperatorCode` undefined)

- [ ] **Step 3: Write minimal implementation**

`events/tenant-settings.events.ts`:

```ts
/** La empresa fijó o cambió el IO del CUN; assurance compone los CUN pendientes. */
export const TENANT_PQR_OPERATOR_CODE_SET_EVENT = 'tenant.pqr-operator-code.set';
```

`UpdateTenantSelfSettingsDto`:

```ts
  @IsOptional()
  @Transform(trimString)
  @Matches(/^\d{4}$/, { message: 'El código de operador del CUN son 4 dígitos.' })
  pqrOperatorCode?: string;
```

`TenantSelfSettingsResponseDto`:

```ts
  @ApiProperty({ nullable: true, example: '0042', description: 'IO del CUN asignado por la SIC.' })
  pqrOperatorCode: string | null;
```

`toSelfSettingsDto`: `dto.pqrOperatorCode = typeof settings['pqrOperatorCode'] === 'string' ? settings['pqrOperatorCode'] : null;`

`updateTenantSelfSettings`, en el objeto `tenant.settings`:

```ts
      ...(dto.pqrOperatorCode !== undefined ? { pqrOperatorCode: dto.pqrOperatorCode } : {}),
```

Después de `auditService.log(...)`:

```ts
    if (dto.pqrOperatorCode !== undefined) {
      await this.eventEmitter?.emitAsync(TENANT_PQR_OPERATOR_CODE_SET_EVENT, {
        tenantId: saved.id,
        schemaName: saved.schemaName,
      });
    }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @iwana/api exec jest src/modules/tenant/tenant-settings.spec.ts`
Expected: PASS

### Task A4: puerto de lectura del IO en assurance

**Files:**
- Create: `apps/api/src/modules/assurance/ports/assurance-tenant-settings-read.port.ts`
- Create: `apps/api/src/modules/assurance/ports/assurance-tenant-settings-read.adapter.ts`
- Modify: `apps/api/src/modules/assurance/assurance.module.ts` (provider `{ provide: AssuranceTenantSettingsReadPort, useClass: AssuranceTenantSettingsReadAdapter }` e import de `TenantModule` si aún no está, como en `wfm.module.ts`)

- [ ] **Step 1: Write the port and adapter** (sin lógica: no lleva prueba propia; la cubre A5)

```ts
/** Lectura de la configuración de la empresa que necesita assurance (ADR Modulith: sin leer `tenants`). */
export abstract class AssuranceTenantSettingsReadPort {
  /** IO del CUN asignado por la SIC, o null si la empresa no lo ha configurado. */
  abstract getPqrOperatorCode(tenantId: string): Promise<string | null>;
}
```

```ts
import { Injectable } from '@nestjs/common';
import { TenantService } from '../../tenant/tenant.service';
import { AssuranceTenantSettingsReadPort } from './assurance-tenant-settings-read.port';

@Injectable()
export class AssuranceTenantSettingsReadAdapter extends AssuranceTenantSettingsReadPort {
  constructor(private readonly tenantService: TenantService) {
    super();
  }

  async getPqrOperatorCode(tenantId: string): Promise<string | null> {
    return (await this.tenantService.getTenantSelfSettings(tenantId)).pqrOperatorCode;
  }
}
```

- [ ] **Step 2: Typecheck**

Run: `pnpm --filter @iwana/api exec tsc --noEmit -p tsconfig.json`
Expected: sin errores

### Task A5: `PqrCunService` — reservar y componer

**Files:**
- Create: `apps/api/src/modules/assurance/services/pqr-cun.service.ts`
- Test: `apps/api/src/modules/assurance/services/pqr-cun.service.spec.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { PqrCunService } from './pqr-cun.service';

const tenantId = '11111111-1111-4111-8111-111111111111';
const ticketId = '22222222-2222-4222-8222-222222222222';

function managerReturning(lastSeq: string) {
  return { query: jest.fn().mockResolvedValueOnce([{ last_seq: lastSeq }]).mockResolvedValue([]) };
}

describe('PqrCunService.reserve', () => {
  it('reserva el siguiente consecutivo del año de Bogotá y compone el CUN si hay IO', async () => {
    const settings = { getPqrOperatorCode: jest.fn().mockResolvedValue('0042') };
    const manager = managerReturning('7');
    const result = await new PqrCunService(settings as never).reserve(
      manager as never, tenantId, ticketId, new Date('2026-11-30T15:00:00Z'),
    );

    expect(result).toEqual({ year: 2026, seq: 7, cun: '0042260000000007' });
    expect(manager.query.mock.calls[0][0]).toMatch(/ON CONFLICT \(tenant_id, year\) DO UPDATE/u);
    expect(manager.query.mock.calls[1][1]).toEqual([2026, 7, '0042260000000007', ticketId, tenantId]);
  });

  it('sin IO reserva el consecutivo y deja el CUN pendiente (no bloquea la PQR)', async () => {
    const settings = { getPqrOperatorCode: jest.fn().mockResolvedValue(null) };
    const result = await new PqrCunService(settings as never).reserve(
      managerReturning('1') as never, tenantId, ticketId, new Date('2026-11-30T15:00:00Z'),
    );
    expect(result).toEqual({ year: 2026, seq: 1, cun: null });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @iwana/api exec jest src/modules/assurance/services/pqr-cun.service.spec.ts`
Expected: FAIL with "Cannot find module './pqr-cun.service'"

- [ ] **Step 3: Write minimal implementation**

```ts
import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { bogotaYear, composePqrCun } from '@iwana/shared';
import { AssuranceTenantSettingsReadPort } from '../ports/assurance-tenant-settings-read.port';

/** CUN de la PQR (spec 2026-11-29 §3.1). Corre siempre con el manager de la transacción tenant. */
@Injectable()
export class PqrCunService {
  constructor(private readonly tenantSettings: AssuranceTenantSettingsReadPort) {}

  /**
   * Reserva el consecutivo del año en la misma transacción que crea la PQR: si la creación se
   * revierte, el contador también (sin huecos que parezcan CUN anulados). El bloqueo de la fila
   * del contador serializa las creaciones simultáneas.
   */
  async reserve(
    manager: EntityManager,
    tenantId: string,
    ticketId: string,
    radicadaAt: Date,
  ): Promise<{ year: number; seq: number; cun: string | null }> {
    const year = bogotaYear(radicadaAt);
    const rows = (await manager.query(
      `INSERT INTO pqr_cun_counters (tenant_id, year, last_seq) VALUES ($1, $2, 1)
       ON CONFLICT (tenant_id, year) DO UPDATE
         SET last_seq = pqr_cun_counters.last_seq + 1, updated_at = now()
       RETURNING last_seq`,
      [tenantId, year],
    )) as Array<{ last_seq: string }>;
    const seq = Number(rows[0]!.last_seq);
    const operatorCode = await this.tenantSettings.getPqrOperatorCode(tenantId);
    const cun = operatorCode ? composePqrCun(operatorCode, year, seq) : null;
    await manager.query(
      `UPDATE support_tickets SET pqr_cun_year = $1, pqr_cun_seq = $2, pqr_cun = $3
        WHERE id = $4 AND tenant_id = $5`,
      [year, seq, cun, ticketId, tenantId],
    );
    return { year, seq, cun };
  }

  /** Compone los CUN pendientes con el IO actual. Los ya emitidos no cambian (§3.1.4 y §3.1.6). */
  async composePending(manager: EntityManager, tenantId: string): Promise<number> {
    const operatorCode = await this.tenantSettings.getPqrOperatorCode(tenantId);
    if (!operatorCode) return 0;
    const pending = (await manager.query(
      `SELECT id, pqr_cun_year, pqr_cun_seq FROM support_tickets
        WHERE tenant_id = $1 AND pqr_cun IS NULL AND pqr_cun_seq IS NOT NULL
        FOR UPDATE`,
      [tenantId],
    )) as Array<{ id: string; pqr_cun_year: number; pqr_cun_seq: string }>;
    for (const row of pending) {
      await manager.query(
        `UPDATE support_tickets SET pqr_cun = $1 WHERE id = $2 AND tenant_id = $3`,
        [composePqrCun(operatorCode, row.pqr_cun_year, Number(row.pqr_cun_seq)), row.id, tenantId],
      );
    }
    return pending.length;
  }
}
```

Registrar `PqrCunService` en `providers` de `assurance.module.ts`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @iwana/api exec jest src/modules/assurance/services/pqr-cun.service.spec.ts`
Expected: PASS (2 tests)

### Task A6: reservar el CUN al crear la PQR y componer al fijar el IO

**Files:**
- Modify: `apps/api/src/modules/assurance/services/tickets.service.ts:379-387` (bloque `if (isPqr)` de `create`) y el constructor
- Create: `apps/api/src/modules/assurance/listeners/pqr-operator-code.listener.ts`
- Modify: `apps/api/src/modules/assurance/tests/tickets.service.spec.ts` (doble de `PqrCunService` en el `beforeEach`, junto al de `pqrService`)

- [ ] **Step 1: Write the failing test** (en `tickets.service.spec.ts`)

```ts
  it('reserva el CUN en la transacción que crea la PQR', async () => {
    await service.create(
      { type: TicketType.PQR, subject: 'PQR', requesterType: TicketRequesterType.INTERNAL_USER },
      actor,
    );
    expect(pqrCunService.reserve).toHaveBeenCalledWith(
      expect.anything(), tenantId, expect.any(String), expect.any(Date),
    );
  });

  it('no reserva CUN para un ticket que no es PQR', async () => {
    await service.create(
      { type: TicketType.CUSTOMER_INCIDENT, subject: 'Falla', requesterType: TicketRequesterType.INTERNAL_USER },
      actor,
    );
    expect(pqrCunService.reserve).not.toHaveBeenCalled();
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @iwana/api exec jest src/modules/assurance/tests/tickets.service.spec.ts -t "CUN"`
Expected: FAIL (`reserve` not called)

- [ ] **Step 3: Write minimal implementation**

Constructor de `TicketsService`: añadir `private readonly pqrCunService: PqrCunService` después de `pqrService`. Actualizar cada `new TicketsService(...)` de los specs (buscar con `grep -rn "new TicketsService(" apps/api/src`).

En `create`, dentro de `if (isPqr)`, después de `createInitialPqrRecord`:

```ts
        const cun = await this.pqrCunService.reserve(qr.manager, tenantId, saved.id, createdAt);
        saved.pqrCun = cun.cun;
        saved.pqrCunYear = cun.year;
        saved.pqrCunSeq = cun.seq;
```

`listeners/pqr-operator-code.listener.ts`:

```ts
import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { OnEvent } from '@nestjs/event-emitter';
import { DataSource } from 'typeorm';
import { runInTenantSchema } from '@iwana/db';
import { TENANT_PQR_OPERATOR_CODE_SET_EVENT } from '../../tenant/events/tenant-settings.events';
import { PqrCunService } from '../services/pqr-cun.service';

@Injectable()
export class PqrOperatorCodeListener {
  private readonly logger = new Logger(PqrOperatorCodeListener.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly pqrCunService: PqrCunService,
  ) {}

  @OnEvent(TENANT_PQR_OPERATOR_CODE_SET_EVENT, { async: true })
  async onOperatorCodeSet(event: { tenantId: string; schemaName: string }): Promise<void> {
    const composed = await runInTenantSchema(this.dataSource, event.schemaName, (qr) =>
      this.pqrCunService.composePending(qr.manager, event.tenantId),
    );
    this.logger.log(`[assurance] CUN pendientes compuestos=${composed} tenant=${event.tenantId}`);
  }
}
```

Registrar el listener en `providers` de `assurance.module.ts`. El log lleva solo el conteo y el `tenantId`, sin PII.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @iwana/api exec jest src/modules/assurance`
Expected: PASS, sin bajar de la línea base

### Task A7: prueba de integración del CUN contra Postgres

**Files:**
- Create: `apps/api/src/modules/assurance/tests/pqr-cun.postgres.integration.spec.ts` (copiar el armado de `pqr-resolution.postgres.integration.spec.ts`: base `test`/`iwana_it_*`, schema efímero, `applyTenantMigrationsInOrder`, CRM y cola como dobles; añadir un doble de `AssuranceTenantSettingsReadPort` con `getPqrOperatorCode: jest.fn()`)

- [ ] **Step 1: Write the tests**

```ts
  it('diez PQR simultáneas reciben consecutivos 1..10 sin huecos ni repetidos', async () => {
    settings.getPqrOperatorCode.mockResolvedValue('0042');
    const ids = await Promise.all(Array.from({ length: 10 }, () => createPqr()));
    const rows = (await dataSource.query(
      `SELECT pqr_cun_seq::int AS seq, pqr_cun FROM ${q}.support_tickets WHERE id = ANY($1)`,
      [ids],
    )) as Array<{ seq: number; pqr_cun: string }>;
    expect(rows.map((r) => r.seq).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(rows.every((r) => /^0042\d{2}\d{10}$/u.test(r.pqr_cun))).toBe(true);
  });

  it('si la creación se revierte, el consecutivo también', async () => {
    settings.getPqrOperatorCode.mockResolvedValue('0042');
    crm.assertWritableReferences.mockRejectedValueOnce(new Error('titular no escribible'));
    await expect(createPqr()).rejects.toThrow();
    const id = await createPqr();
    const [row] = await dataSource.query(
      `SELECT pqr_cun_seq::int AS seq FROM ${q}.support_tickets WHERE id = $1`, [id],
    );
    expect(row.seq).toBe(11);
  });

  it('sin IO la PQR se crea con el CUN pendiente y se compone al fijar el IO', async () => {
    settings.getPqrOperatorCode.mockResolvedValue(null);
    const id = await createPqr();
    expect((await cunOf(id)).pqr_cun).toBeNull();

    settings.getPqrOperatorCode.mockResolvedValue('0042');
    await listener.onOperatorCodeSet({ tenantId, schemaName });
    expect((await cunOf(id)).pqr_cun).toMatch(/^004226\d{10}$/u);
  });

  it('cambiar el IO no recalcula los CUN emitidos', async () => {
    settings.getPqrOperatorCode.mockResolvedValue('0042');
    const id = await createPqr();
    const before = (await cunOf(id)).pqr_cun;
    settings.getPqrOperatorCode.mockResolvedValue('0099');
    await listener.onOperatorCodeSet({ tenantId, schemaName });
    expect((await cunOf(id)).pqr_cun).toBe(before);
  });

  it('cancelar el ticket conserva el CUN', async () => {
    settings.getPqrOperatorCode.mockResolvedValue('0042');
    const id = await createPqr();
    const before = (await cunOf(id)).pqr_cun;
    await inTenant(() => service.transitionStatus(id, { status: TicketStatus.CANCELLED, notes: 'Duplicada' }, actor));
    expect((await cunOf(id)).pqr_cun).toBe(before);
  });
```

`cunOf(id)` = `SELECT pqr_cun FROM ${q}.support_tickets WHERE id = $1`. La prueba de reversión depende del orden de las pruebas (el contador quedó en 10): dejarla justo después de la de concurrencia. Si `CANCELLED` exige otra forma en `TransitionTicketSchema`, ajustar el payload a ese esquema.

- [ ] **Step 2: Run against a test database**

Run: `cd apps/api && IWANA_DB_INTEGRATION_AVAILABLE=true DB_NAME=test pnpm exec jest -c jest.integration.config.js src/modules/assurance/tests/pqr-cun`
Expected: PASS (5 tests). Si no hay base de pruebas local, la ejecuta el CI («Integration (PostgreSQL + Redis)»); no declarar verde sin esa corrida.

### Task A8: exponer el CUN en la API

**Files:**
- Modify: `apps/api/src/modules/assurance/ticket-detail.openapi.ts`, `ticket-list.openapi.ts`
- Modify: la proyección del detalle y del listado en `tickets.service.ts` (añadir `st.pqr_cun AS "pqrCun"` al `SELECT` del listado; el detalle devuelve la entidad)
- Test: `ticket-detail.openapi.spec.ts`, `ticket-list.openapi.spec.ts`, `tests/ticket-list.postgres.integration.spec.ts`

- [ ] **Step 1: Write the failing test** (en los dos `*.openapi.spec.ts`)

```ts
  it('expone pqrCun como string de 16 dígitos o null', () => {
    const schema = getSchemaPath(/* DTO del detalle o de la fila del listado */);
    expect(properties.pqrCun).toEqual(
      expect.objectContaining({ type: 'string', nullable: true, pattern: '^\\d{16}$' }),
    );
  });
```

- [ ] **Step 2: Run, verify FAIL; implement**

```ts
  @ApiProperty({ type: 'string', nullable: true, pattern: '^\\d{16}$', description: 'CUN de la PQR; null si no es PQR o el IO está pendiente.' })
  pqrCun: string | null;
```

- [ ] **Step 3: Run tests to verify they pass**

Run: `pnpm --filter @iwana/api exec jest src/modules/assurance/ticket-detail.openapi.spec.ts src/modules/assurance/ticket-list.openapi.spec.ts`
Expected: PASS

### Task A9: portal — IO en Configuración, CUN visible y aviso de pendiente

Skills: `frontend-dev-guidelines`, `system-vocabulary-review`.

**Files:**
- Modify: `apps/portal/src/components/settings/OperationalSettingsForm.tsx` (+ `.spec.tsx`)
- Modify: `apps/portal/src/lib/api-client.ts` (tipo de `me/settings` y de ticket: `pqrOperatorCode`, `pqrCun`)
- Modify: `apps/portal/src/components/assurance/assurance-ticket-model.ts`, `TicketListItem.tsx`, `AssuranceTicketDetail.tsx` (+ specs)

- [ ] **Step 1: Write the failing tests**

`OperationalSettingsForm.spec.tsx`:

```tsx
it('guarda el código de operador del CUN y rechaza uno que no tenga 4 dígitos', async () => {
  render(<OperationalSettingsForm settings={{ ...baseSettings, pqrOperatorCode: null }} onSave={onSave} />);
  const field = screen.getByLabelText('Código de operador (CUN)');
  await user.type(field, '42');
  await user.click(screen.getByRole('button', { name: 'Guardar' }));
  expect(await screen.findByText('Son 4 dígitos, tal como los asignó la SIC.')).toBeVisible();
  await user.clear(field);
  await user.type(field, '0042');
  await user.click(screen.getByRole('button', { name: 'Guardar' }));
  expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ pqrOperatorCode: '0042' }));
});
```

`TicketListItem.spec.tsx` / `AssuranceTicketDetail.p2b.spec.tsx`:

```tsx
it('muestra el CUN de la PQR', () => {
  render(<TicketListItem ticket={{ ...pqrTicket, pqrCun: '0042260000000007' }} />);
  expect(screen.getByText('CUN 0042260000000007')).toBeVisible();
});

it('avisa al administrador cuando el CUN está pendiente', () => {
  renderDetail({ ticket: { ...pqrTicket, pqrCun: null }, role: 'ADMIN' });
  expect(screen.getByText('CUN pendiente: configura el código de operador en Configuración.')).toBeVisible();
});
```

- [ ] **Step 2: Run, verify FAIL**

Run: `pnpm --filter @iwana/portal exec jest src/components/settings/OperationalSettingsForm.spec.tsx src/components/assurance/TicketListItem.spec.tsx src/components/assurance/AssuranceTicketDetail.p2b.spec.tsx`

- [ ] **Step 3: Implement**, siguiendo el campo vecino de cada componente (primitives de `@iwana/ui`, sin estilos nuevos):
  - Formulario: `Input` con etiqueta «Código de operador (CUN)», `inputMode="numeric"`, `maxLength={4}`, ayuda «Lo asigna la SIC. Cambiarlo solo afecta a los CUN nuevos.» y validación `/^\d{4}$/`.
  - `TicketListItem`: junto a `ticket.ticketNumber`, si `pqrCun` existe, `<span>CUN {pqrCun}</span>` con el mismo estilo secundario del número.
  - Detalle: fila «CUN» con el valor, o «Pendiente»; si el CUN es nulo y el rol es `ADMIN`, el aviso con un enlace a la ruta de Configuración.

- [ ] **Step 4: Run tests to verify they pass** (mismo comando del Step 2) — Expected: PASS

---

## Parte B — Fecha de presentación y plazo visible (D-2)

### Task B1: plazo PQR en Bogotá, al final del día hábil 15

**Files:**
- Modify: `apps/api/src/modules/assurance/services/sla.service.ts` (`calculatePqrDeadline`)
- Test: `apps/api/src/modules/assurance/services/sla.service.spec.ts`

- [ ] **Step 1: Write the failing test**

```ts
describe('calculatePqrDeadline (spec §3.2.3)', () => {
  const sla = new SlaService({} as never);

  it('cuenta desde el día hábil siguiente y vence al final del día hábil 15, en Bogotá', () => {
    // Lunes 2026-11-30 10:00 Bogotá → día hábil 1 = martes 1-dic; día 15 = lunes 21-dic.
    const deadline = sla.calculatePqrDeadline(new Date('2026-11-30T15:00:00Z'));
    expect(deadline.toISOString()).toBe('2026-12-22T04:59:59.999Z'); // 21-dic 23:59:59.999 Bogotá
  });

  it('una PQR presentada el viernes a las 23:30 de Bogotá cuenta desde el lunes', () => {
    // Viernes 2026-11-27 23:30 Bogotá = sábado 04:30Z. Día 1 = lunes 30-nov; día 15 = viernes 18-dic.
    const deadline = sla.calculatePqrDeadline(new Date('2026-11-28T04:30:00Z'));
    expect(deadline.toISOString()).toBe('2026-12-19T04:59:59.999Z');
  });
});
```

Revisar las pruebas existentes de `calculatePqrDeadline` en ese spec: esperan la misma hora del día. Se ajustan a la regla nueva de §3.2.3 (cambio de regla explícito; pasar `test-change-reviewer`).

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @iwana/api exec jest src/modules/assurance/services/sla.service.spec.ts -t "calculatePqrDeadline"`
Expected: FAIL (vence a la hora de presentación, en la zona del servidor)

- [ ] **Step 3: Write minimal implementation**

```ts
  /**
   * Plazo de 15 días hábiles «siguientes a su presentación» (2.1.24.3). Cuenta en America/Bogota
   * desde el día hábil siguiente y vence al final del día hábil 15. Lunes a viernes, sin
   * festivos hasta D-5 (spec §3.7).
   */
  // atajo: sin festivos (D-5); el plazo vence igual o antes que el legal.
  calculatePqrDeadline(receivedAt: Date): Date {
    const offsetMs = 5 * 60 * 60 * 1000; // Bogotá = UTC-5, sin horario de verano
    const local = new Date(receivedAt.getTime() - offsetMs);
    const day = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()));
    let remaining = 15;
    while (remaining > 0) {
      day.setUTCDate(day.getUTCDate() + 1);
      const dow = day.getUTCDay();
      if (dow !== 0 && dow !== 6) remaining -= 1;
    }
    // Fin del día en Bogotá = 23:59:59.999 locales = día siguiente 04:59:59.999Z.
    return new Date(day.getTime() + 24 * 60 * 60 * 1000 - 1 + offsetMs);
  }
```

- [ ] **Step 4: Run test to verify it passes** (mismo comando) — Expected: PASS

### Task B2: migración tenant 224

Usar la skill `iwana-tenant-migration`.

**Files:**
- Create: `packages/database/src/migrations/tenant/224_pqr_received_at.ts` (+ `.spec.ts`)
- Modify: `runner.ts` (después de la 223)
- Modify: `support-ticket.entity.ts`

- [ ] **Step 1: Write the failing test** (patrón de A2)

```ts
it('up añade pqr_received_at y rellena las PQR existentes', async () => {
  const { sql, queryRunner } = capture();
  await new PqrReceivedAt2240000000224().up(queryRunner as never);
  const all = sql.join('\n');
  expect(all).toMatch(/ADD COLUMN IF NOT EXISTS pqr_received_at timestamptz NULL/u);
  expect(all).toMatch(/SET pqr_received_at = created_at[\s\S]*type::text = 'PQR'/u);
  expect(all).toMatch(/SET sla_resolve_by_at = p\.deadline_at[\s\S]*INITIAL_RESPONSE/u);
});

it('down devuelve las PQR a sla_resolve_by_at nulo y retira la columna', async () => {
  const { sql, queryRunner } = capture();
  await new PqrReceivedAt2240000000224().down(queryRunner as never);
  const all = sql.join('\n');
  expect(all).toMatch(/SET sla_resolve_by_at = NULL[\s\S]*type::text = 'PQR'/u);
  expect(all).toMatch(/DROP COLUMN IF EXISTS pqr_received_at/u);
});
```

- [ ] **Step 2: Run, verify FAIL**

Run: `pnpm --filter @iwana/db exec jest src/migrations/tenant/224_pqr_received_at.spec.ts`

- [ ] **Step 3: Implement**

```ts
import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migración 224 — fecha de presentación de la PQR (spec 2026-11-29 §3.2, D-2).
 *
 * Schema tenant. Cambios:
 * - `support_tickets.pqr_received_at timestamptz NULL`: fecha de presentación; solo PQR.
 * - Backfill (§3.2.5): PQR existentes con `pqr_received_at = created_at` y
 *   `sla_resolve_by_at` = `deadline_at` de su registro `INITIAL_RESPONSE`. Así la bandeja ve
 *   el plazo legal que hoy queda solo en `ticket_pqr_records`.
 *
 * Sin NOT NULL, CHECK ni FK.
 * Reversibilidad: `down()` deja `sla_resolve_by_at` nulo en las PQR (estado anterior: el plazo
 * vivía solo en `ticket_pqr_records`) y retira la columna.
 */
export class PqrReceivedAt2240000000224 implements MigrationInterface {
  name = 'PqrReceivedAt2240000000224';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS pqr_received_at timestamptz NULL
    `);
    await queryRunner.query(`
      UPDATE support_tickets SET pqr_received_at = created_at
       WHERE type::text = 'PQR' AND pqr_received_at IS NULL
    `);
    await queryRunner.query(`
      UPDATE support_tickets st SET sla_resolve_by_at = p.deadline_at
        FROM ticket_pqr_records p
       WHERE p.ticket_id = st.id AND p.tenant_id = st.tenant_id
         AND p.deadline_type::text = 'INITIAL_RESPONSE'
         AND st.type::text = 'PQR'
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE support_tickets SET sla_resolve_by_at = NULL WHERE type::text = 'PQR'
    `);
    await queryRunner.query(`ALTER TABLE support_tickets DROP COLUMN IF EXISTS pqr_received_at`);
  }
}
```

Entidad:

```ts
  /** Fecha de presentación de la PQR (2.1.24.3); el plazo legal corre desde aquí. Nulo fuera de PQR. */
  @Column({ name: 'pqr_received_at', type: 'timestamptz', nullable: true })
  pqrReceivedAt: Date | null;
```

- [ ] **Step 4: Run tests** — `pnpm --filter @iwana/db exec jest src/migrations/tenant/224_pqr_received_at.spec.ts src/migrations/tenant/migration-order.spec.ts` — Expected: PASS

### Task B3: la ventana del plazo empieza en la presentación

El aviso de riesgo salta al 80 % del plazo (§3.2.4). Hoy la ventana empieza en `created_at`; con una presentación anterior, el 80 % se calcularía mal.

**Files:**
- Modify: `apps/api/src/modules/assurance/services/sla.service.ts` (`deriveBreachStatus`)
- Modify: `apps/api/src/modules/assurance/services/ticket-list-sql.ts` (`SLA_BREACH_CASE_SQL`, rama de `sla_resolve_by_at`)
- Test: `sla.service.spec.ts`, `tests/ticket-list.postgres.integration.spec.ts`

- [ ] **Step 1: Write the failing test**

```ts
it('mide el riesgo de la PQR desde la fecha de presentación', () => {
  jest.useFakeTimers().setSystemTime(new Date('2026-12-10T12:00:00Z'));
  const status = sla.deriveBreachStatus({
    createdAt: new Date('2026-12-09T12:00:00Z'),          // registrada ayer
    pqrReceivedAt: new Date('2026-11-20T12:00:00Z'),      // presentada antes
    slaResolveByAt: new Date('2026-12-12T04:59:59.999Z'),
    slaFirstResponseAt: null, firstRespondedAt: null, resolvedAt: null,
    status: TicketStatus.IN_PROGRESS,
  } as never);
  expect(status).toBe(SlaBreachStatus.AT_RISK);
  jest.useRealTimers();
});
```

- [ ] **Step 2: Run, verify FAIL** (con `created_at` la ventana es de 2,7 días y queda `AT_RISK` solo al final)

- [ ] **Step 3: Implement**
  - `deriveBreachStatus`: añadir `'pqrReceivedAt'` al `Pick` y, en la rama de `slaResolveByAt`, pasar `ticket.pqrReceivedAt ?? ticket.createdAt` como inicio de ventana.
  - `SLA_BREACH_CASE_SQL`: en la rama `WHEN st.resolved_at IS NULL AND st.sla_resolve_by_at IS NOT NULL`, reemplazar `st.created_at` por `COALESCE(st.pqr_received_at, st.created_at)` en las dos apariciones. Es el espejo de `deriveBreachStatus`.

- [ ] **Step 4: Run tests** — `pnpm --filter @iwana/api exec jest src/modules/assurance/services/sla.service.spec.ts` — Expected: PASS

### Task B4: fecha de presentación al crear la PQR

**Files:**
- Modify: `apps/api/src/modules/assurance/dto/index.ts:27-44` (`CreateTicketSchema`)
- Modify: `apps/api/src/modules/assurance/services/tickets.service.ts` (`create`)
- Test: `apps/api/src/modules/assurance/tests/tickets.service.spec.ts`

- [ ] **Step 1: Write the failing tests**

```ts
  it('la PQR sin fecha de presentación la toma de la creación y fija el plazo en el ticket', async () => {
    const t = await service.create(pqrInput(), actor);
    expect(t.pqrReceivedAt).toEqual(t.createdAt);
    expect(t.slaResolveByAt).toEqual(slaService.calculatePqrDeadline(t.createdAt));
  });

  it('acepta una fecha de presentación anterior con justificación y la deja en el historial', async () => {
    const receivedAt = new Date(Date.now() - 3 * 86_400_000).toISOString();
    const t = await service.create(
      pqrInput({ pqrReceivedAt: receivedAt, pqrReceivedAtReason: 'Llegó por oficina el viernes' }),
      actor,
    );
    expect(t.pqrReceivedAt?.toISOString()).toBe(receivedAt);
    expect(timelineService.recordWithManager).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        eventType: TicketTimelineEventType.PQR_DEADLINE_SET,
        payload: expect.objectContaining({ receivedAt, reason: 'Llegó por oficina el viernes' }),
      }),
    );
  });

  it('rechaza una fecha futura y una fecha anterior sin justificación', async () => {
    const future = new Date(Date.now() + 3_600_000).toISOString();
    await expect(service.create(pqrInput({ pqrReceivedAt: future, pqrReceivedAtReason: 'x' }), actor))
      .rejects.toThrow(/futura/u);
    const past = new Date(Date.now() - 86_400_000).toISOString();
    await expect(service.create(pqrInput({ pqrReceivedAt: past }), actor)).rejects.toThrow(/justific/u);
  });
```

`pqrInput(extra = {})` = `{ type: TicketType.PQR, subject: 'PQR', requesterType: TicketRequesterType.INTERNAL_USER, ...extra }`.

- [ ] **Step 2: Run, verify FAIL**

Run: `pnpm --filter @iwana/api exec jest src/modules/assurance/tests/tickets.service.spec.ts -t "presentación"`

- [ ] **Step 3: Implement**

`CreateTicketSchema`, campos nuevos y refinamientos:

```ts
  pqrReceivedAt: z.string().datetime({ offset: true }).optional(),
  pqrReceivedAtReason: z.string().trim().min(5).max(500).optional(),
})
  .refine((v) => !v.pqrReceivedAt || v.type === TicketType.PQR, {
    message: 'La fecha de presentación solo aplica a una PQR.', path: ['pqrReceivedAt'],
  })
  .refine((v) => !v.pqrReceivedAt || new Date(v.pqrReceivedAt).getTime() <= Date.now(), {
    message: 'La fecha de presentación no puede ser futura.', path: ['pqrReceivedAt'],
  })
  .refine((v) => !v.pqrReceivedAt || Boolean(v.pqrReceivedAtReason), {
    message: 'Si cambias la fecha de presentación, escribe la justificación.', path: ['pqrReceivedAtReason'],
  });
```

Si `.refine` rompe un `.extend`/`.pick` de `CreateTicketSchema` en otro archivo, hacer las tres validaciones en `create` con `BadRequestException` y los mismos mensajes (buscar antes con `grep -rn "CreateTicketSchema\." apps/api/src`).

En `create`:

```ts
      const pqrReceivedAt = isPqr
        ? validated.pqrReceivedAt ? new Date(validated.pqrReceivedAt) : createdAt
        : null;
      const deadlines = isPqr
        ? { slaFirstResponseAt: null, slaResolveByAt: this.slaService.calculatePqrDeadline(pqrReceivedAt!) }
        : this.slaService.calculateDeadlines(appliedPolicy, createdAt);
```

Añadir `pqrReceivedAt` al `qr.manager.create(SupportTicket, {...})`. En el bloque `if (isPqr)`, pasar `deadlines.slaResolveByAt!` a `createInitialPqrRecord` (en vez de recalcular) y registrar:

```ts
        await this.timelineService.recordWithManager(qr.manager, {
          ticketId: saved.id,
          tenantId,
          eventType: TicketTimelineEventType.PQR_DEADLINE_SET,
          payload: {
            receivedAt: pqrReceivedAt!.toISOString(),
            deadlineAt: deadlines.slaResolveByAt!.toISOString(),
            ...(validated.pqrReceivedAtReason ? { reason: validated.pqrReceivedAtReason } : {}),
          },
          actorUserId: actor.sub,
        });
```

- [ ] **Step 4: Run tests** — `pnpm --filter @iwana/api exec jest src/modules/assurance` — Expected: PASS, sin bajar de la línea base

### Task B5: corrección posterior de la fecha de presentación

Depende de G0-3. El plan asume `UserRole.ADMIN`.

**Files:**
- Modify: `apps/api/src/modules/assurance/dto/index.ts` (`CorrectPqrReceivedAtSchema`)
- Modify: `apps/api/src/modules/assurance/assurance.controller.ts` (`PATCH tickets/:id/pqr-received-at`)
- Modify: `apps/api/src/modules/assurance/services/tickets.service.ts` (`correctPqrReceivedAt`)
- Modify: `apps/api/src/modules/assurance/services/pqr.service.ts` (`moveInitialDeadline`)
- Test: `tests/assurance.controller.http.spec.ts`, `tests/tickets.service.spec.ts`

- [ ] **Step 1: Write the failing tests**

```ts
  it('el administrador corrige la fecha, se recalcula el plazo y queda en el historial', async () => {
    const t = await createPqrForTest();
    const receivedAt = new Date(Date.now() - 5 * 86_400_000).toISOString();
    const updated = await service.correctPqrReceivedAt(t.id, { receivedAt, reason: 'Fecha del radicado físico' }, adminActor);

    expect(updated.pqrReceivedAt?.toISOString()).toBe(receivedAt);
    expect(updated.slaResolveByAt).toEqual(slaService.calculatePqrDeadline(new Date(receivedAt)));
    expect(pqrService.moveInitialDeadline).toHaveBeenCalledWith(expect.anything(), t.id, tenantId, updated.slaResolveByAt);
    expect(timelineService.recordWithManager).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        eventType: TicketTimelineEventType.PQR_DEADLINE_SET,
        payload: expect.objectContaining({ previousReceivedAt: expect.any(String), receivedAt, reason: 'Fecha del radicado físico' }),
      }),
    );
  });

  it('no corrige una PQR cerrada ni un ticket que no es PQR', async () => {
    await expect(service.correctPqrReceivedAt(closedPqr.id, validBody, adminActor)).rejects.toThrow(/cerrada/u);
    await expect(service.correctPqrReceivedAt(incident.id, validBody, adminActor)).rejects.toThrow(/PQR/u);
  });
```

HTTP (`assurance.controller.http.spec.ts`): `SUPPORT` → 403; `ADMIN` sin `reason` → 400.

- [ ] **Step 2: Run, verify FAIL**

- [ ] **Step 3: Implement**

```ts
export const CorrectPqrReceivedAtSchema = z.object({
  receivedAt: z.string().datetime({ offset: true })
    .refine((v) => new Date(v).getTime() <= Date.now(), 'La fecha de presentación no puede ser futura.'),
  reason: z.string().trim().min(5).max(500),
});
export type CorrectPqrReceivedAtInput = z.input<typeof CorrectPqrReceivedAtSchema>;
```

Controlador, con el mismo patrón de los `@Patch` vecinos (`ZodValidationPipe`, `@CurrentUser()`, decoradores Swagger):

```ts
  @Patch('tickets/:id/pqr-received-at')
  @Roles(UserRole.ADMIN)
  async correctPqrReceivedAt(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(CorrectPqrReceivedAtSchema)) body: CorrectPqrReceivedAtInput,
    @CurrentUser() user: JwtPayload,
  ) {
    return { data: await this.ticketsService.correctPqrReceivedAt(id, body, user) };
  }
```

`PqrService.moveInitialDeadline`:

```ts
  /** Mueve el plazo del registro `INITIAL_RESPONSE` abierto al corregir la fecha de presentación. */
  async moveInitialDeadline(manager: EntityManager, ticketId: string, tenantId: string, deadlineAt: Date): Promise<void> {
    await manager.createQueryBuilder().update(TicketPqrRecord).set({ deadlineAt })
      .where('ticket_id = :ticketId', { ticketId }).andWhere('tenant_id = :tenantId', { tenantId })
      .andWhere('deadline_type = :t', { t: PqrDeadlineType.INITIAL_RESPONSE })
      .andWhere('resolved_at IS NULL').execute();
  }
```

`TicketsService.correctPqrReceivedAt`: en `runInTenantSchema`, cargar el ticket con `{ id, tenantId }` (si no existe, `NotFoundException('Ticket no encontrado')`); `BadRequestException('Solo una PQR tiene fecha de presentación.')` si no es PQR; `BadRequestException('No se corrige la fecha de una PQR cerrada.')` si `status` es `CLOSED`. Luego: calcular el plazo nuevo, `update` de `pqrReceivedAt`, `slaResolveByAt` y `slaBreachStatus` (con `deriveBreachStatus`), `moveInitialDeadline` y el evento `PQR_DEADLINE_SET` con `previousReceivedAt`, `receivedAt`, `deadlineAt` y `reason`. Devolver el ticket actualizado.

Actualizar el contrato OpenAPI del endpoint nuevo (skill `openapi-spec-generation`) y `assurance.swagger.spec.ts`.

- [ ] **Step 4: Run tests** — `pnpm --filter @iwana/api exec jest src/modules/assurance` — Expected: PASS

### Task B6: prueba de integración de D-2 contra Postgres

**Files:**
- Create: `apps/api/src/modules/assurance/tests/pqr-received-at.postgres.integration.spec.ts` (armado de A7)

- [ ] **Step 1: Write the tests**

```ts
  it('la bandeja marca vencida una PQR presentada hace 16 días hábiles aunque se registre hoy', async () => {
    const receivedAt = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const id = await createPqr({ pqrReceivedAt: receivedAt, pqrReceivedAtReason: 'Radicado físico tardío' });
    const page = await inTenant(() => service.list({ slaBreachStatus: SlaBreachStatus.RESOLUTION_BREACHED }, actor));
    expect(page.data.map((t) => t.id)).toContain(id);
  });

  it('la corrección mueve el plazo del ticket y del registro PQR en la misma transacción', async () => {
    const id = await createPqr();
    const receivedAt = new Date(Date.now() - 2 * 86_400_000).toISOString();
    await inTenant(() => service.correctPqrReceivedAt(id, { receivedAt, reason: 'Fecha del radicado físico' }, admin));
    const [row] = await dataSource.query(
      `SELECT st.sla_resolve_by_at, p.deadline_at FROM ${q}.support_tickets st
         JOIN ${q}.ticket_pqr_records p ON p.ticket_id = st.id AND p.deadline_type::text = 'INITIAL_RESPONSE'
        WHERE st.id = $1`, [id],
    );
    expect(row.sla_resolve_by_at).toEqual(row.deadline_at);
  });

  it('otro tenant no corrige la fecha', async () => {
    const id = await createPqr();
    await expect(
      TenantContext.run({ tenantId: randomUUID(), schemaName, tenantSlug: 'otro' }, () =>
        service.correctPqrReceivedAt(id, { receivedAt: new Date().toISOString(), reason: 'Intento ajeno' }, admin)),
    ).rejects.toThrow(/no encontrado/u);
  });
```

`createPqr(extra = {})` acepta los campos de B4.

- [ ] **Step 2: Run** — `cd apps/api && IWANA_DB_INTEGRATION_AVAILABLE=true DB_NAME=test pnpm exec jest -c jest.integration.config.js src/modules/assurance/tests/pqr-received-at` — Expected: PASS (3 tests); sin base local, la ejecuta el CI.

### Task B7: portal — fecha de presentación al crear y corrección en el detalle

Skills: `frontend-dev-guidelines`, `system-vocabulary-review`.

**Files:**
- Modify: `apps/portal/src/components/assurance/AssuranceCreateTicketForm.tsx` (+ `.spec.tsx`)
- Modify: `apps/portal/src/components/assurance/AssuranceTicketDetail.tsx` (+ `AssuranceTicketDetail.p2b.spec.tsx`)
- Modify: `apps/portal/src/lib/api-client.ts` (`pqrReceivedAt`, `pqrReceivedAtReason`, `correctPqrReceivedAt`)

- [ ] **Step 1: Write the failing tests**

```tsx
it('en una PQR pide la fecha de presentación y exige justificación si la cambias', async () => {
  renderForm();
  await chooseType('PQR');
  const date = screen.getByLabelText('Fecha de presentación');
  expect(date).toHaveValue(nowLocalInputValue());
  await user.clear(date);
  await user.type(date, '2026-11-27T16:00');
  await user.click(screen.getByRole('button', { name: 'Crear ticket' }));
  expect(await screen.findByText('Si cambias la fecha de presentación, escribe la justificación.')).toBeVisible();
});

it('no muestra la fecha de presentación si el ticket no es PQR', () => {
  renderForm();
  expect(screen.queryByLabelText('Fecha de presentación')).toBeNull();
});
```

Detalle: con rol `ADMIN` y PQR abierta, el botón «Corregir fecha de presentación» abre un diálogo con fecha y justificación, y llama `correctPqrReceivedAt`; con `SUPPORT` el botón no aparece; con la PQR cerrada tampoco. El detalle muestra «Presentada el …» y «Vence el …» en `es-CO`, zona `America/Bogota`.

- [ ] **Step 2: Run, verify FAIL**

Run: `pnpm --filter @iwana/portal exec jest src/components/assurance/AssuranceCreateTicketForm.spec.tsx src/components/assurance/AssuranceTicketDetail.p2b.spec.tsx`

- [ ] **Step 3: Implement** con los campos y el diálogo que ya usa el detalle (primitives de `@iwana/ui`, sin patrones visuales nuevos). Ayuda del campo: «Cuándo llegó la PQR, por cualquier canal. El plazo de 15 días hábiles corre desde aquí.» La justificación solo aparece si la fecha difiere de la precargada. Se envía en ISO con offset (`-05:00`).

- [ ] **Step 4: Run tests** (mismo comando) — Expected: PASS

---

## Cierre de la ola

- [ ] Gates locales en serie, sin caché de Turbo: `pnpm --filter @iwana/shared test`, `pnpm --filter @iwana/db test`, `pnpm --filter @iwana/api test`, `pnpm --filter @iwana/portal test`; después `pnpm lint` y `pnpm typecheck`. Conteo real contra la línea base (skill `iwana-test-evidence`).
- [ ] Revisores: `boundary-reviewer` (puerto tenant → assurance y listener), `contract-drift-reviewer` (`pqrCun`, `pqrReceivedAt`, `pqrOperatorCode` y el endpoint nuevo), `test-change-reviewer` (pruebas de `calculatePqrDeadline` ajustadas en B1) y `sec-eng` (endpoint con rol y justificación en el historial).
- [ ] Documentos vivos: spec §3.1 y §3.2 en «implementada» con el SHA; INFORME de la fase MOD10 §10 (incluye el G6.5 pendiente del commit `7f0e31a2`, corrida 46416588828); HLD-MOD10 si cambia el modelo de datos.
- [ ] E2E de la bandeja: una PQR presentada en una fecha anterior aparece con su plazo y su CUN (`e2e-testing-patterns`).

**Omitido:** canal de presentación y fecha automática por canal (§3.2, fuera de alcance), anulación del CUN y su reporte a la SIC (§3.1), y festivos (D-5). **No verificado:** el anexo técnico de la SIC (G0-2) ni J-1. **Riesgo:** sin festivos, el plazo vence igual o antes que el legal; eso es conservador, pero una PQR puede mostrarse «vencida» un día antes de tiempo.
