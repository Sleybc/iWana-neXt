import { tenantCreateSchema } from './TenantCreateForm';

describe('mensajes del alta de empresa', () => {
  it('ningún campo responde en inglés', () => {
    const result = tenantCreateSchema.safeParse({
      name: 'x'.repeat(256),
      slug: '',
      contactEmail: 'no',
      adminEmail: '',
      legalName: 'x'.repeat(301),
      postalCode: 'x'.repeat(11),
      maxSubscribers: -1,
    });
    const messages = Object.fromEntries(
      (result.error?.issues ?? []).map((issue) => [issue.path.join('.'), issue.message]),
    );

    expect(messages).toMatchObject({
      slug: 'Solo letras minúsculas, números y guiones',
      legalName: 'Máximo 300 caracteres',
      postalCode: 'Máximo 10 caracteres',
      name: 'Máximo 255 caracteres',
    });
    for (const issue of result.error?.issues ?? []) {
      expect(issue.message).not.toMatch(/Too |Invalid|expected/);
    }
    expect(result.error?.issues.find((issue) => issue.path[0] === 'slug')?.message).toBe(
      'Campo obligatorio',
    );
  });
});
