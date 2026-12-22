import {
  CRM_INSTALLATION_VISIT_EVENT_TYPES,
  CrmInstallationVisitEventSchema,
  SignedCrmInstallationVisitEventSchema,
  canonicalizeCrmInstallationVisitEvent,
} from './installation-visit-event.contract';

describe('Mensaje firmado de la visita de instalación para CRM (spec MOD05 2026-12-21, R6)', () => {
  const tenantId = '10000000-0000-4000-8000-000000000001';
  const event = {
    eventId: '20000000-0000-4000-8000-000000000002',
    eventType: 'VisitScheduledV1' as const,
    executionOrderId: '30000000-0000-4000-8000-000000000003',
    expedienteId: '40000000-0000-4000-8000-000000000004',
    aggregateVersion: 1,
    occurredAt: '2026-12-21T15:00:00.000Z',
  };

  it.each(CRM_INSTALLATION_VISIT_EVENT_TYPES)('admite %s', (eventType) => {
    expect(CrmInstallationVisitEventSchema.safeParse({ ...event, eventType }).success).toBe(true);
  });

  it.each([
    ['un motivo o texto libre', { reason: 'texto' }],
    ['un tipo de evento ajeno', { eventType: 'ExecutionOrderStartedV1' }],
    ['una versión no positiva', { aggregateVersion: 0 }],
    ['un expediente que no es uuid', { expedienteId: 'EXP-1' }],
    ['una fecha sin hora', { occurredAt: '2026-12-21' }],
  ])('rechaza %s', (_label, change) => {
    expect(CrmInstallationVisitEventSchema.safeParse({ ...event, ...change }).success).toBe(false);
  });

  it('el sobre exige tenant uuid, firma hex de 64 caracteres y nada más', () => {
    const signed = { tenantId, envelope: event, signature: 'a'.repeat(64) };
    expect(SignedCrmInstallationVisitEventSchema.safeParse(signed).success).toBe(true);
    for (const change of [{ signature: 'A'.repeat(64) }, { tenantId: 'tenant' }, { extra: 1 }]) {
      expect(
        SignedCrmInstallationVisitEventSchema.safeParse({ ...signed, ...change }).success,
      ).toBe(false);
    }
    expect(
      SignedCrmInstallationVisitEventSchema.safeParse({ tenantId, envelope: event }).success,
    ).toBe(false);
  });

  it('el JSON canónico no depende del orden de entrada y cambia con cada campo firmado', () => {
    const canonical = canonicalizeCrmInstallationVisitEvent(tenantId, event);
    const reversed = Object.fromEntries(Object.entries(event).reverse()) as typeof event;
    expect(canonicalizeCrmInstallationVisitEvent(tenantId, reversed)).toBe(canonical);
    expect(JSON.parse(canonical)).toEqual({
      audience: 'crm-installation-visit',
      envelope: event,
      tenantId,
    });

    const variants = [
      canonicalizeCrmInstallationVisitEvent(event.eventId, event),
      ...[
        { eventId: tenantId },
        { eventType: 'ExecutionOrderClosedV1' as const },
        { executionOrderId: tenantId },
        { expedienteId: tenantId },
        { aggregateVersion: 2 },
        { occurredAt: '2026-12-21T15:00:01.000Z' },
      ].map((change) => canonicalizeCrmInstallationVisitEvent(tenantId, { ...event, ...change })),
    ];
    expect(new Set([canonical, ...variants]).size).toBe(variants.length + 1);
  });
});
