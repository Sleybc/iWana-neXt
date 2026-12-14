import {
  TECHNOLOGY_OPTIONS_STORAGE_KEY,
  loadPersistedTechnologies,
  persistTechnologies,
} from './plan-catalog-helpers';

const TENANT_SLUG_KEY = 'iwana.portal.tenant-slug';

function selectTenant(slug: string) {
  window.localStorage.setItem(TENANT_SLUG_KEY, slug);
}

describe('tecnologías del catálogo por empresa (B-2)', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('las etiquetas de una empresa no se sugieren a otra', () => {
    selectTenant('empresa-a');
    persistTechnologies(['Radio Enlace A']);

    selectTenant('empresa-b');
    expect(loadPersistedTechnologies()).not.toContain('Radio Enlace A');

    selectTenant('empresa-a');
    expect(loadPersistedTechnologies()).toContain('Radio Enlace A');
  });

  it('la clave anterior, sin empresa, se descarta: ninguna empresa hereda sus etiquetas', () => {
    window.localStorage.setItem(TECHNOLOGY_OPTIONS_STORAGE_KEY, JSON.stringify(['Sin dueño']));

    selectTenant('empresa-a');
    expect(loadPersistedTechnologies()).not.toContain('Sin dueño');
    expect(window.localStorage.getItem(TECHNOLOGY_OPTIONS_STORAGE_KEY)).toBeNull();

    selectTenant('empresa-b');
    expect(loadPersistedTechnologies()).not.toContain('Sin dueño');
  });

  it('descartar la clave anterior no toca lo que la empresa ya tenía guardado', () => {
    selectTenant('empresa-a');
    persistTechnologies(['Propia']);
    window.localStorage.setItem(TECHNOLOGY_OPTIONS_STORAGE_KEY, JSON.stringify(['Ajena']));

    const options = loadPersistedTechnologies();
    expect(options).toContain('Propia');
    expect(options).not.toContain('Ajena');
    expect(window.localStorage.getItem(TECHNOLOGY_OPTIONS_STORAGE_KEY)).toBeNull();
  });

  it('sin empresa no guarda nada y ofrece las sugerencias', () => {
    persistTechnologies(['Sin empresa']);
    expect(window.localStorage.length).toBe(0);
    expect(loadPersistedTechnologies()).not.toContain('Sin empresa');
  });
});
