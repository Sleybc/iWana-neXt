import {
  COMMENT_AUTHOR_TONES,
  buildCommentAuthorTones,
  commentAuthorToneKey,
} from './comment-author-tone';

describe('buildCommentAuthorTones', () => {
  it('da un tono distinto a cada persona, en orden de aparición', () => {
    const tones = buildCommentAuthorTones(['ana', 'luis', 'ana', 'marta']);

    expect(tones.get('ana')).toBe(0);
    expect(tones.get('luis')).toBe(1);
    expect(tones.get('marta')).toBe(2);
  });

  it('la misma persona conserva su tono en todo el hilo', () => {
    const tones = buildCommentAuthorTones(['ana', 'luis', 'ana', 'luis', 'ana']);

    expect(tones.size).toBe(2);
    expect(tones.get('ana')).toBe(0);
  });

  it('no usa colores crudos ni los tonos de plazo (advertencia y error)', () => {
    for (const tone of COMMENT_AUTHOR_TONES) {
      expect(`${tone.mark} ${tone.border}`).not.toMatch(
        /\b(sky|amber|emerald|rose|red|green)-\d|warning|error/,
      );
    }
  });

  it('con más personas que tonos vuelve a empezar, sin fallar', () => {
    const ids = Array.from({ length: COMMENT_AUTHOR_TONES.length + 2 }, (_, i) => `u${i}`);
    const tones = buildCommentAuthorTones(ids);

    expect(tones.get(`u${COMMENT_AUTHOR_TONES.length}`)).toBe(0);
    expect(tones.get(`u${COMMENT_AUTHOR_TONES.length + 1}`)).toBe(1);
  });

  it('cada tono trae clases para el círculo y para el borde, en claro y oscuro', () => {
    for (const tone of COMMENT_AUTHOR_TONES) {
      // El círculo sale de los pares de primitive (superficie y texto del tono, ambos temas).
      expect(tone.mark).toMatch(/\bbg-/);
      expect(tone.mark).toMatch(/\btext-/);
      expect(tone.mark).toMatch(/dark:bg-/);
      expect(tone.mark).toMatch(/dark:text-/);
      expect(tone.border).toMatch(/border-l-.+ dark:border-l-.+/);
    }
  });
});

describe('commentAuthorToneKey', () => {
  it('agrupa al cliente en una sola clave y al personal por usuario', () => {
    expect(commentAuthorToneKey({ authorKind: 'CUSTOMER', authorUserId: null })).toBe('customer');
    expect(commentAuthorToneKey({ authorKind: 'STAFF', authorUserId: 'u1' })).toBe('u1');
    expect(commentAuthorToneKey({ authorKind: 'STAFF', authorUserId: null })).toBe('');
  });
});
