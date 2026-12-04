import { parseUserProfileDataBody } from './user-profile-data';

describe('parseUserProfileDataBody avatarUrl (SEC7-02)', () => {
  it.each(['javascript:alert(1)', 'data:text/html;base64,AAAA', 'ftp://host.test/a.png'])(
    'rechaza %s',
    (avatarUrl) => {
      expect(() => parseUserProfileDataBody({ avatarUrl })).toThrow();
    },
  );

  it.each(['https://cdn.test/a.png', 'http://cdn.test/a.png'])('acepta %s', (avatarUrl) => {
    expect(parseUserProfileDataBody({ avatarUrl })).toEqual({ avatarUrl });
  });

  it('acepta null para borrar el avatar', () => {
    expect(parseUserProfileDataBody({ avatarUrl: null })).toEqual({ avatarUrl: null });
  });
});
