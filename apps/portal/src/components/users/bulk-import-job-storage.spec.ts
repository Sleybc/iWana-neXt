import {
  readActiveBulkJobId,
  setBulkJobOwner,
  writeActiveBulkJobId,
} from './bulk-import-job-storage';

const STORAGE_KEY = 'iwana.portal.users-bulk-job';

describe('bulk-import-job-storage · el job es de quien lo lanzó', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    setBulkJobOwner('t-a:u-a');
  });

  it('quien lo lanzó lo retoma', () => {
    writeActiveBulkJobId('job-1');
    expect(readActiveBulkJobId()).toBe('job-1');
  });

  it.each([
    ['otra persona de la misma empresa', 't-a:u-b'],
    ['otra empresa', 't-b:u-a'],
  ])('%s no lo retoma y queda descartado', (_, other) => {
    writeActiveBulkJobId('job-1');

    setBulkJobOwner(other);
    expect(readActiveBulkJobId()).toBeNull();
    expect(window.sessionStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it('descarta el formato anterior, sin dueño', () => {
    window.sessionStorage.setItem(STORAGE_KEY, 'job-sin-duenio');
    expect(readActiveBulkJobId()).toBeNull();
    expect(window.sessionStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it('sin sesión conocida no guarda ni devuelve nada', () => {
    setBulkJobOwner(null);
    writeActiveBulkJobId('job-1');
    expect(window.sessionStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(readActiveBulkJobId()).toBeNull();
  });
});
