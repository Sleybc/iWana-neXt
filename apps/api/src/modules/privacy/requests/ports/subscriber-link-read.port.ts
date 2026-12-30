import type { EntityManager } from 'typeorm';

/** Puerto de Privacy para enlazar la ficha de un titular con su suscriptor en CRM. */
export abstract class ISubscriberLinkReadPort {
  /** Un suscriptor por ficha, en una sola lectura; las fichas sin suscriptor no aparecen. */
  abstract findSubscriberIds(
    partyIds: string[],
    ctx: { manager: EntityManager },
  ): Promise<Map<string, string>>;
}
